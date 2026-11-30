-- ĐÃ CHẠY: staging 30/11/2026 + prod 30/11/2026. Chạy lại được (idempotent).
-- IQC: actual visual-inspection intervals supplied by the operator.
-- Apply after migration_iqc_oqc_defect_catalog.sql. Existing inferred times are retained.
begin;
alter table public.iqc_lan_kiem
 add column if not exists phut_nghi integer,
 add column if not exists so_nguoi_kiem integer,
 add column if not exists nguoi_kiem_cung text[];
alter table public.iqc_lan_kiem drop constraint if exists iqc_lan_kiem_thoi_gian_thuc_te;
alter table public.iqc_lan_kiem
 add constraint iqc_lan_kiem_thoi_gian_thuc_te check (
  phut_nghi is null or (
   loai='lan_kiem' and bat_dau_luc is not null and ket_thuc_luc is not null
   and ngay_kiem=(bat_dau_luc at time zone 'Asia/Ho_Chi_Minh')::date
   and ket_thuc_luc>=bat_dau_luc and phut_nghi>=0
   and phut_nghi*60::numeric<=extract(epoch from ket_thuc_luc-bat_dau_luc)
   and so_nguoi_kiem is not null and so_nguoi_kiem>=1
   and nguoi_kiem_cung is not null and cardinality(nguoi_kiem_cung)<so_nguoi_kiem
  ));

create or replace function public.iqc_doc_thoi_gian_lan_kiem(p_lan jsonb)
returns table(ngay_kiem date,bat_dau_luc timestamptz,ket_thuc_luc timestamptz,
              phut_nghi integer,so_nguoi_kiem integer,nguoi_kiem_cung text[])
language plpgsql set search_path=pg_catalog,public as $$
begin
 if coalesce(p_lan->>'bat_dau_luc','') !~ '([+-][0-9]{2}:[0-9]{2}|Z)$'
    or coalesce(p_lan->>'ket_thuc_luc','') !~ '([+-][0-9]{2}:[0-9]{2}|Z)$' then
  raise exception 'Nhập giờ bắt đầu và kết thúc thực tế có múi giờ';
 end if;
 ngay_kiem:=(p_lan->>'ngay_kiem')::date;
 bat_dau_luc:=(p_lan->>'bat_dau_luc')::timestamptz;
 ket_thuc_luc:=(p_lan->>'ket_thuc_luc')::timestamptz;
 phut_nghi:=(p_lan->>'phut_nghi')::integer;
 so_nguoi_kiem:=(p_lan->>'so_nguoi_kiem')::integer;
 if ngay_kiem is distinct from (bat_dau_luc at time zone 'Asia/Ho_Chi_Minh')::date then
  raise exception 'Ngày kiểm phải trùng ngày bắt đầu kiểm theo giờ Việt Nam';
 end if;
 if ket_thuc_luc<bat_dau_luc or ket_thuc_luc>clock_timestamp() then
  raise exception 'Giờ kết thúc phải từ giờ bắt đầu đến thời điểm hiện tại';
 end if;
 if phut_nghi is null or phut_nghi<0 or phut_nghi*60::numeric>extract(epoch from ket_thuc_luc-bat_dau_luc) then
  raise exception 'Số phút nghỉ không được vượt thời lượng từ bắt đầu đến kết thúc';
 end if;
 if jsonb_typeof(p_lan->'nguoi_kiem_cung') is distinct from 'array' then
  raise exception 'Danh sách người kiểm cùng không hợp lệ';
 end if;
 select coalesce(array_agg(trim(v) order by ord),'{}') into nguoi_kiem_cung
 from jsonb_array_elements_text(p_lan->'nguoi_kiem_cung') with ordinality as n(v,ord);
 if so_nguoi_kiem is null or so_nguoi_kiem<1 or cardinality(nguoi_kiem_cung)>=so_nguoi_kiem
    or exists(select 1 from unnest(nguoi_kiem_cung) n where n is null or n='' or lower(n)=lower(trim(p_lan->>'nguoi_kiem')))
    or (select count(distinct lower(n)) from unnest(nguoi_kiem_cung) n)<>cardinality(nguoi_kiem_cung)
 then raise exception 'Kiểm tra số người và tên người kiểm cùng; không nhập trùng'; end if;
 return next;
end $$;
revoke all on function public.iqc_doc_thoi_gian_lan_kiem(jsonb) from public,anon,authenticated;

create or replace function public.iqc_luu_lan_kiem_thuc_te(p_lot_id bigint,p_lot jsonb,p_lan jsonb,p_request_id uuid)
returns jsonb language plpgsql security definer set search_path=public as $$
declare l iqc_lots%rowtype; x jsonb; r iqc_lan_kiem%rowtype; old_request iqc_lan_kiem_yeu_cau%rowtype;
 body jsonb:=jsonb_build_object('lot_id',p_lot_id,'lot',p_lot,'lan',p_lan);
 checked bigint; ok bigint; ng bigint; already bigint; answer jsonb; v_lot_id bigint; timing record;
begin
 if auth.uid() is null or not has_role('admin','qc_manager','iqc') then raise exception 'Chỉ IQC hoặc quản lý QC được lưu lần kiểm'; end if;
 if p_request_id is null then raise exception 'Thiếu mã yêu cầu lưu'; end if;
 perform pg_advisory_xact_lock(hashtextextended('iqc-inspection-request:'||p_request_id,0));
 select * into old_request from iqc_lan_kiem_yeu_cau where request_id=p_request_id;
 if found then
  if old_request.nguoi_uid<>auth.uid() or old_request.noi_dung<>body then raise exception 'Mã yêu cầu đã được dùng cho dữ liệu khác'; end if;
  return old_request.ket_qua;
 end if;
 if p_lan is null and p_lot_id is not null then raise exception 'Chưa nhập lần kiểm'; end if;
 if p_lan is not null then
  if jsonb_typeof(p_lan->'loi') is distinct from 'array' then raise exception 'Dữ liệu lần kiểm không hợp lệ'; end if;
  checked:=(p_lan->>'so_kiem')::bigint; ok:=(p_lan->>'so_ok')::bigint; ng:=(p_lan->>'so_ng')::bigint;
  if checked is null or checked<=0 or ok is null or ok<0 or ng is null or ng<0 or ok+ng<>checked or nullif(trim(p_lan->>'nguoi_kiem'),'') is null then
   raise exception 'Ngày, người kiểm và số lượng OK + NG bằng số kiểm là bắt buộc'; end if;
 end if;
 if p_lot_id is null then
  if nullif(trim(p_lot->>'lot_no'),'') is null or nullif(trim(p_lot->>'product_code'),'') is null or nullif(trim(p_lot->>'supplier'),'') is null or nullif(p_lot->>'lot_qty','') is null or (p_lot->>'lot_qty')::bigint<=0 then raise exception 'Thiếu thông tin LOT'; end if;
  if coalesce(p_lot->>'doi_tuong','san_pham') not in ('san_pham','nvl') then raise exception 'Loại mã không hợp lệ'; end if;
  if coalesce(p_lot->>'doi_tuong','san_pham')='san_pham' and not exists(select 1 from master_products where ma_sp=trim(p_lot->>'product_code')) then raise exception 'Mã sản phẩm không có trong danh mục'; end if;
  perform pg_advisory_xact_lock(hashtextextended('iqc-lot:'||lower(trim(p_lot->>'supplier'))||':'||lower(trim(p_lot->>'product_code'))||':'||lower(trim(p_lot->>'lot_no')),0));
  if exists(select 1 from iqc_lots where lower(trim(supplier))=lower(trim(p_lot->>'supplier')) and lower(trim(product_code))=lower(trim(p_lot->>'product_code')) and lower(trim(lot_no))=lower(trim(p_lot->>'lot_no')) and phuong_thuc='ngoai_quan' and not da_luu_tru) then raise exception 'LOT đã tồn tại; chọn LOT cũ để kiểm tiếp'; end if;
  insert into iqc_lots(received_at,supplier,product_code,product_name,lot_no,lot_qty,pham_vi,doi_tuong,ma_nvl,phuong_thuc,inspection_type,aql,inspector,nguoi_kiem_id,nguoi_kiem_ten,nguoi_tao_uid,iqc_quan_ly_nhieu_lan)
  values (clock_timestamp(),trim(p_lot->>'supplier'),trim(p_lot->>'product_code'),trim(p_lot->>'product_name'),trim(p_lot->>'lot_no'),(p_lot->>'lot_qty')::bigint,
   p_lot->>'pham_vi',coalesce(p_lot->>'doi_tuong','san_pham'),nullif(p_lot->>'ma_nvl',''),'ngoai_quan',coalesce(nullif(p_lot->>'inspection_type',''),'Kiểm tra 100%'),case when p_lot->>'inspection_type'='Kiểm tra AQL' then nullif(trim(p_lot->>'aql'),'') else null end,trim(coalesce(p_lan->>'nguoi_kiem',p_lot->>'inspector','')),p_lot->>'nguoi_kiem_id',p_lot->>'nguoi_kiem_ten',auth.uid(),true) returning * into l;
 else
  select * into l from iqc_lots where id=p_lot_id for update;
  if not found or l.da_luu_tru or l.phuong_thuc<>'ngoai_quan' then raise exception 'Không tìm thấy LOT ngoại quan đang dùng'; end if;
  if l.iqc_tam_dung then raise exception 'LOT đang tạm dừng; xử lý trước khi kiểm tiếp'; end if;
  if l.doi_tuong='nvl' and exists(select 1 from iqc_phan_loai_tu_danh_muc(l.ma_nvl) c where c.nhom in ('nhom','kem')) then raise exception 'Danh mục hiện phân loại NVL này là Nhôm/Kẽm; kiểm hóa học trước khi tiếp tục'; end if;
  if not exists(select 1 from iqc_lan_kiem where lot_id=l.id) and (coalesce(l.ok_qty,0)<>0 or coalesce(l.ng_qty,0)<>0 or l.status='Đã kiểm tra' or (l.inspection_type='Kiểm tra AQL' and l.status not in ('Chưa lấy hàng','Đang chờ kiểm')) or exists(select 1 from iqc_defects where lot_id=l.id)) then
   if l.inspection_type='Kiểm tra 100%' and coalesce(l.ok_qty,0)>=0 and coalesce(l.ng_qty,0)>=0 and l.ok_qty=trunc(l.ok_qty) and l.ng_qty=trunc(l.ng_qty) and l.ok_qty+l.ng_qty>0 and l.ok_qty+l.ng_qty<=l.lot_qty then
    insert into iqc_lan_kiem(lot_id,loai,ngay_kiem,nguoi_kiem,so_kiem,so_ok,so_ng,nguoi_tao,ket_luan_cu)
     values(l.id,'so_du_cu',null,coalesce(nullif(l.inspector,''),'Không xác định'),(l.ok_qty+l.ng_qty)::bigint,l.ok_qty::bigint,l.ng_qty::bigint,auth.uid(),l.result);
    insert into iqc_lich_su(loai,khoa,du_lieu_cu,du_lieu_moi,nguoi_uid,nguoi) values('so_du_lich_su',l.id::text,to_jsonb(l),jsonb_build_object('so_kiem',l.ok_qty+l.ng_qty,'so_ok',l.ok_qty,'so_ng',l.ng_qty),auth.uid(),duc_ten_nguoi_hien_tai());
   else raise exception 'LOT lịch sử chưa có số đã kiểm xác định; cần xử lý dữ liệu cũ trước khi kiểm tiếp'; end if;
  end if;
 end if;
 if p_lan is null then
  answer:=jsonb_build_object('lot_id',l.id,'lan_kiem_id',null);
  insert into iqc_lan_kiem_yeu_cau values(p_request_id,auth.uid(),body,answer);
  insert into iqc_lich_su(loai,khoa,du_lieu_moi,nguoi_uid,nguoi) values('tao_lot',l.id::text,to_jsonb(l),auth.uid(),duc_ten_nguoi_hien_tai());
  return answer;
 end if;
 select coalesce(sum(so_kiem),0) into already from iqc_lan_kiem where lot_id=l.id;
 if already+checked>l.lot_qty then raise exception 'Số lượng kiểm vượt số còn lại'; end if;
 select * into timing from public.iqc_doc_thoi_gian_lan_kiem(p_lan);
 insert into iqc_lan_kiem(lot_id,ngay_kiem,nguoi_kiem,so_kiem,so_ok,so_ng,nguoi_tao,
                         bat_dau_luc,ket_thuc_luc,phut_nghi,so_nguoi_kiem,nguoi_kiem_cung)
 values(l.id,timing.ngay_kiem,trim(p_lan->>'nguoi_kiem'),checked,ok,ng,auth.uid(),
        timing.bat_dau_luc,timing.ket_thuc_luc,timing.phut_nghi,timing.so_nguoi_kiem,timing.nguoi_kiem_cung)
 returning * into r;
 if l.iqc_ket_luan is not null then
  perform set_config('iqc.quality_lot',l.id::text,true);
  update iqc_lots set iqc_ket_luan=null where id=l.id;
  perform set_config('iqc.quality_lot','',true);
 end if;
 for x in select value from jsonb_array_elements(p_lan->'loi') loop
  insert into iqc_lan_kiem_loi(lan_kiem_id,ma_loi,ten_loi,nhom_loi,chi_tiet,so_luong)
  values(r.id,nullif(trim(coalesce(x->>'ma_loi',x->>'code')),''),trim(x->>'ten_loi'),nullif(trim(x->>'nhom_loi'),''),nullif(trim(x->>'chi_tiet'),''),(x->>'so_luong')::bigint);
 end loop;
 perform iqc_tinh_tong_lot(l.id);
 answer:=jsonb_build_object('lot_id',l.id,'lan_kiem_id',r.id);
 insert into iqc_lan_kiem_yeu_cau values(p_request_id,auth.uid(),body,answer);
 insert into iqc_lich_su(loai,khoa,du_lieu_moi,nguoi_uid,nguoi) values('lan_kiem',r.id::text,to_jsonb(r)||jsonb_build_object('loi',p_lan->'loi'),auth.uid(),duc_ten_nguoi_hien_tai());
 return answer;
end $$;

create or replace function public.iqc_sua_lan_kiem_thuc_te(p_id bigint,p_lan jsonb,p_sua_luc timestamptz,p_request_id uuid)
returns jsonb language plpgsql security definer set search_path=public as $$
declare oldrow iqc_lan_kiem%rowtype; newrow iqc_lan_kiem%rowtype; l iqc_lots%rowtype;
 old_request iqc_lan_kiem_yeu_cau%rowtype; old_defects jsonb; x jsonb; checked bigint; ok bigint; ng bigint; other_checked bigint; timing record; time_changed boolean;
 body jsonb:=jsonb_build_object('id',p_id,'lan',p_lan,'sua_luc',p_sua_luc); answer jsonb;
begin
 if auth.uid() is null or not has_role('admin','qc_manager','iqc') then raise exception 'Không có quyền sửa lần kiểm'; end if;
 if p_request_id is null then raise exception 'Thiếu mã yêu cầu'; end if;
 perform pg_advisory_xact_lock(hashtextextended('iqc-inspection-request:'||p_request_id,0));
 select * into old_request from iqc_lan_kiem_yeu_cau where request_id=p_request_id;
 if found then
  if old_request.nguoi_uid<>auth.uid() or old_request.noi_dung<>body then raise exception 'Mã yêu cầu đã dùng cho dữ liệu khác'; end if;
  return old_request.ket_qua;
 end if;
 select * into oldrow from iqc_lan_kiem where id=p_id;
 if not found then raise exception 'Không tìm thấy lần kiểm'; end if;
 select * into l from iqc_lots where id=oldrow.lot_id for update;
 select * into oldrow from iqc_lan_kiem where id=p_id for update;
 if l.da_luu_tru or l.phuong_thuc<>'ngoai_quan' then raise exception 'LOT không thể sửa'; end if;
 if oldrow.loai='so_du_cu' then raise exception 'Số dư lịch sử chỉ đọc; dữ liệu LOT gốc được giữ nguyên'; end if;
 if oldrow.nguoi_tao<>auth.uid() and not has_role('admin','qc_manager') then raise exception 'Chỉ người tạo hoặc quản lý QC được sửa'; end if;
 if p_sua_luc is distinct from oldrow.sua_luc then raise exception 'Lần kiểm đã thay đổi; mở lại trước khi sửa'; end if;
 if p_lan is null or jsonb_typeof(p_lan->'loi') is distinct from 'array' then raise exception 'Dữ liệu lỗi không hợp lệ'; end if;
 checked:=(p_lan->>'so_kiem')::bigint; ok:=(p_lan->>'so_ok')::bigint; ng:=(p_lan->>'so_ng')::bigint;
 if checked is null or checked<=0 or ok is null or ok<0 or ng is null or ng<0 or ok+ng<>checked or nullif(trim(p_lan->>'nguoi_kiem'),'') is null then raise exception 'Ngày, người kiểm và số lượng OK + NG bằng số kiểm là bắt buộc'; end if;
 select coalesce(sum(so_kiem),0) into other_checked from iqc_lan_kiem where lot_id=l.id and id<>p_id;
 if other_checked+checked>l.lot_qty then raise exception 'Số lượng kiểm vượt số lượng LOT'; end if;
 select coalesce(jsonb_agg(to_jsonb(d) order by d.id),'[]') into old_defects from iqc_lan_kiem_loi d where lan_kiem_id=p_id;
 if p_lan ? 'bat_dau_luc' or p_lan ? 'ket_thuc_luc' or p_lan ? 'phut_nghi' then
  select * into timing from public.iqc_doc_thoi_gian_lan_kiem(p_lan);
 else
  -- Sửa số lượng/lỗi của báo cáo cũ hoặc chỉnh sửa mà không gửi lại giờ kiểm.
  select oldrow.ngay_kiem,oldrow.bat_dau_luc,oldrow.ket_thuc_luc,
         oldrow.phut_nghi,oldrow.so_nguoi_kiem,oldrow.nguoi_kiem_cung into timing;
 end if;
 time_changed := (timing.bat_dau_luc,timing.ket_thuc_luc,timing.phut_nghi)
                 is distinct from (oldrow.bat_dau_luc,oldrow.ket_thuc_luc,oldrow.phut_nghi);
 if time_changed and (not has_role('admin','qc_manager') or nullif(trim(p_lan->>'ly_do_thoi_gian'),'') is null)
 then raise exception 'Quản lý QC cần ghi lý do sửa thời gian'; end if;
 update iqc_lan_kiem set ngay_kiem=timing.ngay_kiem,bat_dau_luc=timing.bat_dau_luc,ket_thuc_luc=timing.ket_thuc_luc,
  phut_nghi=timing.phut_nghi,so_nguoi_kiem=timing.so_nguoi_kiem,nguoi_kiem_cung=timing.nguoi_kiem_cung,
  nguoi_kiem=trim(p_lan->>'nguoi_kiem'),so_kiem=checked,so_ok=ok,so_ng=ng,sua_luc=clock_timestamp()
 where id=p_id returning * into newrow;
 if l.iqc_ket_luan is not null then
  perform set_config('iqc.quality_lot',l.id::text,true);
  update iqc_lots set iqc_ket_luan=null where id=l.id;
  perform set_config('iqc.quality_lot','',true);
 end if;
 delete from iqc_lan_kiem_loi where lan_kiem_id=p_id;
 for x in select value from jsonb_array_elements(p_lan->'loi') loop
  insert into iqc_lan_kiem_loi(lan_kiem_id,ma_loi,ten_loi,nhom_loi,chi_tiet,so_luong)
  values(p_id,nullif(trim(coalesce(x->>'ma_loi',x->>'code')),''),trim(x->>'ten_loi'),nullif(trim(x->>'nhom_loi'),''),nullif(trim(x->>'chi_tiet'),''),(x->>'so_luong')::bigint);
 end loop;
 perform iqc_tinh_tong_lot(l.id);
 answer:=jsonb_build_object('lot_id',l.id,'lan_kiem_id',p_id,'sua_luc',newrow.sua_luc);
 insert into iqc_lan_kiem_yeu_cau values(p_request_id,auth.uid(),body,answer);
 insert into iqc_lich_su(loai,khoa,du_lieu_cu,du_lieu_moi,nguoi_uid,nguoi) values('sua_lan_kiem',p_id::text,to_jsonb(oldrow)||jsonb_build_object('loi',old_defects),to_jsonb(newrow)||jsonb_build_object('loi',p_lan->'loi','ly_do_thoi_gian',p_lan->>'ly_do_thoi_gian'),auth.uid(),duc_ten_nguoi_hien_tai());
 return answer;
end $$;
revoke all on function public.iqc_luu_lan_kiem_thuc_te(bigint,jsonb,jsonb,uuid),
 public.iqc_sua_lan_kiem_thuc_te(bigint,jsonb,timestamptz,uuid) from public,anon;
grant execute on function public.iqc_luu_lan_kiem_thuc_te(bigint,jsonb,jsonb,uuid),
 public.iqc_sua_lan_kiem_thuc_te(bigint,jsonb,timestamptz,uuid) to authenticated;
notify pgrst,'reload schema';
commit;
