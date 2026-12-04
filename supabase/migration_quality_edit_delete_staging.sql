-- Trạng thái: đã chạy staging (đồng đội) + prod 04/12/2026 (T441, sau khi review). Tên file giữ nguyên để khớp lịch sử.
begin;

-- Keep the existing read scope and restrictive chemical LOT policies.
do $policies$
declare t text;
begin
  foreach t in array array['iqc_lots','iqc_defects','iqc_appearance_defects'] loop
    execute format('alter policy %I on public.%I using (public.has_role(''admin'',''qc_manager'',''giam_doc_sx''))',
                   'qc delete ' || t, t);
    execute format('alter policy %I on public.%I with check (public.has_role(''admin'',''qc_manager'',''giam_doc_sx'',''iqc'',''ipqc''))',
                   'qc insert ' || t, t);
    execute format('alter policy %I on public.%I using (public.has_role(''admin'',''qc_manager'',''giam_doc_sx'',''iqc'',''ipqc'')) with check (public.has_role(''admin'',''qc_manager'',''giam_doc_sx'',''iqc'',''ipqc''))',
                   'qc update ' || t, t);
  end loop;
end
$policies$;

alter policy iqc_file_them on storage.objects with check (
  bucket_id='iqc-phan-tich' and public.has_role('admin','qc_manager','giam_doc_sx','iqc')
  and (storage.foldername(name))[1]=auth.uid()::text
  and name ~ '^[0-9a-f-]{36}/[0-9a-f-]{36}/[0-9a-f-]{36}[.](pdf|xlsx|xls|jpg|png)$'
);
alter policy ipqc_gc_ket_qua_them on storage.objects with check (
  bucket_id='ipqc-gia-cong-ket-qua' and (storage.foldername(name))[1]=auth.uid()::text
  and public.has_role('admin','qc_manager','giam_doc_sx','ipqc')
);

create or replace function public.oqc_quyen_bao_cao() returns jsonb
language sql stable security definer set search_path=public as $$
  select jsonb_build_object(
    'version',177,'user_id',auth.uid(),'is_admin',has_role('admin'),
    'quan_ly_tat_ca',has_role('admin','qc_manager','giam_doc_sx'),
    'can_actual',has_role('admin','qc_manager','giam_doc_sx','nhan_vien_oqc'),
    'can_delete',has_role('admin','qc_manager','giam_doc_sx')
  )
  where auth.uid() is not null;
$$;

create or replace function public.oqc_xoa_bao_cao(p_id bigint,p_expected_updated_at timestamptz)
returns boolean language plpgsql security definer set search_path=public as $$
declare r public.oqc_daily_inspection; beforedata jsonb;
begin
  if auth.uid() is null or not has_role('admin','qc_manager','giam_doc_sx') then
    raise exception 'Bạn không có quyền xóa báo cáo OQC' using errcode='42501';
  end if;
  select * into r from oqc_daily_inspection where id=p_id for update;
  if not found then raise exception 'Không tìm thấy báo cáo OQC'; end if;
  if r.da_xoa then return true; end if;
  if p_expected_updated_at is null or p_expected_updated_at is distinct from r.updated_at then
    raise exception 'Báo cáo đã thay đổi; tải lại trước khi xóa';
  end if;
  beforedata:=jsonb_build_object('record',to_jsonb(r),
    'work',(select to_jsonb(w) from oqc_inspection_work w where inspection_id=p_id),
    'context',(select to_jsonb(c) from oqc_inspection_context c where inspection_id=p_id));
  perform set_config('mes.oqc_dashboard_write',txid_current()::text,true);
  perform set_config('mes.oqc_delete',txid_current()::text,true);
  update oqc_daily_inspection set da_xoa=true,ngay_xoa=clock_timestamp(),nguoi_xoa=auth.uid(),
    updated_at=clock_timestamp() where id=p_id;
  insert into oqc_dashboard_audit(inspection_id,entity,actor_id,actor_name,before_data,after_data)
  values(p_id,'inspection_delete',auth.uid(),oqc_capacity_actor(),beforedata,
    jsonb_build_object('record',(select to_jsonb(x) from oqc_daily_inspection x where id=p_id)));
  return true;
end
$$;

-- Change only the audited role conditions in the deployed implementations.
do $guards$
declare p record; ddl text; patched text;
begin
  for p in select * from (values
    ('oqc_bao_ve_nguoi_nhap()'),('oqc_dashboard_info()'),('oqc_save_daily_report(bigint,jsonb)'),
    ('oqc_save_dashboard_inspection(bigint,jsonb)'),('oqc_save_capa_config(text,date,jsonb,numeric,numeric)'),
    ('iqc_luu_lan_kiem_thuc_te(bigint,jsonb,jsonb,uuid)'),('iqc_sua_lan_kiem_thuc_te(bigint,jsonb,timestamptz,uuid)'),
    ('iqc_sua_thong_tin_lot(bigint,jsonb,timestamptz)'),('iqc_luu_tru_hoa_hoc(bigint)'),
    ('iqc_luu_hoa_hoc(bigint,jsonb)'),('iqc_dang_ky_lot_hoa_hoc(uuid,text,text,text,numeric,text)'),
    ('duc_submit_ipqc_cvt(text,jsonb,text,jsonb,text,numeric,text,jsonb)'),
    ('ipqc_gc_luu_do(jsonb)'),('ipqc_gc_luu_do_t217(jsonb)')
  ) as fn(signature)
  loop
    ddl:=pg_get_functiondef(('public.' || p.signature)::regprocedure);
    if strpos(ddl,$roles$'admin','qc_manager','giam_doc_sx'$roles$)>0 then continue; end if;
    patched:=replace(ddl,$roles$'admin','qc_manager'$roles$,$roles$'admin','qc_manager','giam_doc_sx'$roles$);
    if patched=ddl then raise exception 'Khác điều kiện quyền trên STAGING: %',p.signature; end if;
    execute patched;
  end loop;

  ddl:=pg_get_functiondef('public.duc_ipqc_session(text,boolean,boolean)'::regprocedure);
  if strpos(ddl,$roles$'admin','ipqc','qc_manager','giam_doc_sx'$roles$)=0 then
    patched:=replace(ddl,$roles$'admin','ipqc','qc_manager'$roles$,$roles$'admin','ipqc','qc_manager','giam_doc_sx'$roles$);
    if patched=ddl then raise exception 'Khác điều kiện bắt đầu phiên kiểm IPQC trên STAGING'; end if;
    execute patched;
  end if;

  ddl:=pg_get_functiondef('public.ipqc_tc_huy(text,bigint)'::regprocedure);
  if strpos(ddl,$guard$auth.uid() is null or not public.has_role('admin','qc_manager','giam_doc_sx')$guard$)=0 then
    patched:=replace(ddl,$guard$if v_uid is distinct from auth.uid() and not public.has_role('qc_manager', 'admin') then$guard$,
      $guard$if auth.uid() is null or not public.has_role('admin','qc_manager','giam_doc_sx') then$guard$);
    if patched=ddl then raise exception 'Khác khóa hủy bản nháp IPQC trên STAGING'; end if;
    execute replace(patched,'Chỉ người soạn hoặc Trưởng phòng QC được huỷ bản nháp','Bạn không có quyền hủy bản nháp');
  end if;

  ddl:=pg_get_functiondef('public.iqc_sua_thong_tin_lot(bigint,jsonb,timestamptz)'::regprocedure);
  if strpos(ddl,'if before_row.iqc_quan_ly_nhieu_lan or v_total>0 then')=0 then
    patched:=replace(ddl,'perform iqc_tinh_tong_lot(p_id);',
      'if before_row.iqc_quan_ly_nhieu_lan or v_total>0 then perform iqc_tinh_tong_lot(p_id); end if;');
    if patched=ddl then raise exception 'Khác luồng tổng hợp IQC trên STAGING'; end if;
    execute patched;
  end if;
end
$guards$;

-- Edit defect rows by ID and keep the stored evidence. Error rolls back the entire submitted set.
create or replace function public.iqc_luu_loi_lot(p_lot_id bigint,p_rows jsonb) returns jsonb
language plpgsql security invoker set search_path=public as $$
declare
  item jsonb;
  row_id bigint;
  quantity numeric;
  saved integer:=0;
  total numeric:=0;
  seen bigint[]:='{}';
begin
  if auth.uid() is null or not has_role('admin','qc_manager','giam_doc_sx','iqc','ipqc') then
    raise exception 'Bạn không có quyền lưu lỗi IQC' using errcode='42501';
  end if;
  perform 1 from iqc_lots where id=p_lot_id and phuong_thuc='ngoai_quan' and not da_luu_tru for no key update;
  if not found then raise exception 'LOT không thể cập nhật lỗi'; end if;
  if jsonb_typeof(p_rows) is distinct from 'array' or jsonb_array_length(p_rows)=0 then
    raise exception 'Danh sách lỗi chưa hợp lệ';
  end if;
  for item in select value from jsonb_array_elements(p_rows) loop
    row_id:=(item->>'id')::bigint;
    if coalesce(item->>'defect_qty','') !~ '^[1-9][0-9]*$' or nullif(btrim(item->>'defect_name'),'') is null then
      raise exception 'Cần nhập tên lỗi và số lượng PCS nguyên dương';
    end if;
    quantity:=(item->>'defect_qty')::numeric;
    if row_id is null then
      insert into iqc_defects(lot_id,defect_type,defect_name,defect_qty,note,images)
      values (p_lot_id,item->>'defect_type',item->>'defect_name',quantity,item->>'note',item->>'images');
    else
      if row_id=any(seen) then raise exception 'Trùng dòng lỗi IQC'; end if;
      seen:=array_append(seen,row_id);
      update iqc_defects set defect_type=item->>'defect_type',defect_name=item->>'defect_name',
        defect_qty=quantity,note=item->>'note',
        images=concat_ws('|',nullif(images,''),nullif(item->>'images',''))
      where id=row_id and lot_id=p_lot_id and updated_at=(item->>'updated_at')::timestamptz;
      if not found then raise exception 'Lỗi không thuộc LOT hoặc đã thay đổi; hãy mở lại LOT'; end if;
    end if;
    saved:=saved+1;
    total:=total+quantity;
  end loop;
  return jsonb_build_object('actualCount',saved,'totalQty',total);
end
$$;
revoke all on function public.iqc_luu_loi_lot(bigint,jsonb) from public,anon;
grant execute on function public.iqc_luu_loi_lot(bigint,jsonb) to authenticated;
notify pgrst,'reload schema';

commit;
