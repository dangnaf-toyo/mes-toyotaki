begin;
set local lock_timeout='5s';

-- The casting and machining dashboards both classify B2 as a quality stop.
create or replace function public.ipqc_gc_quality_stop(p_type text) returns boolean
language sql immutable set search_path=public as $$
  select upper(left(btrim(coalesce(p_type,'')),2)) in ('B1','B2','F1');
$$;

revoke execute on function public.ipqc_gc_start(text,text,integer,timestamptz,text) from public,anon;
grant execute on function public.ipqc_gc_start(text,text,integer,timestamptz,text) to authenticated;

-- Read drafts through the same active-account and open-session checks as writes.
-- The base table deliberately grants only its historical result columns.
create or replace function public.ipqc_gc_read_draft(p_id uuid) returns jsonb
language plpgsql stable security definer set search_path=public as $$
declare draft jsonb;
begin
  if not ipqc_gc_active_account() then
    raise exception 'Cần tài khoản MES đang hoạt động' using errcode='42501';
  end if;
  select jsonb_build_object(
    'id',i.id,'ma_may',i.ma_may,'ma_sp',i.ma_sp,'ca',i.ca,'ngay_kiem',i.ngay_kiem,
    'buoc',i.buoc,'started_at',i.started_at,'loai_kiem',i.loai_kiem,
    'id_su_co_nguon',i.id_su_co_nguon,'draft_version',i.draft_version,'draft_data',i.draft_data
  ) into draft from ipqc_gc_inspection i where i.id=p_id and i.completed_at is null;
  if not found then raise exception 'Lần kiểm đã hoàn thành hoặc không còn tồn tại.'; end if;
  return draft;
end $$;
revoke all on function public.ipqc_gc_read_draft(uuid) from public,anon;
grant execute on function public.ipqc_gc_read_draft(uuid) to authenticated;

-- Apply the ticket-scoped NCP permission to the old RPC entry points as well.
create or replace function public.ncp_legacy_can_plan(p_id_ncp text) returns boolean
language sql stable security definer set search_path=public as $$
  select p_id_ncp is not null and ncp_anh_duoc_sua(p_id_ncp) and exists (
    select 1 from duc_ncp c where c.id_ncp=p_id_ncp and c.trang_thai is distinct from 'dong'
  );
$$;
revoke all on function public.ncp_legacy_can_plan(text) from public,anon,authenticated;

do $patch$
declare ddl text; before_guard text; target text;
begin
  ddl:=pg_get_functiondef('public.duc_ncp_update_root_cause(text,text,text,text,jsonb,jsonb,jsonb,jsonb,jsonb,jsonb,text,date)'::regprocedure);
  if strpos(ddl,'ncp_legacy_can_plan')=0 then -- T454: đã vá thì bỏ qua
  target:='into v_trang_thai_duyet, v_han_cu, v_mo_uid from duc_ncp where id_ncp = p_id_ncp;';
  if strpos(ddl,target)=0 then raise exception 'Phiên bản RPC lưu đối sách NCP chưa khớp.'; end if;
  ddl:=replace(ddl,target,$sql$into v_trang_thai_duyet, v_han_cu, v_mo_uid from duc_ncp where id_ncp = p_id_ncp for update;
  if not public.ncp_legacy_can_plan(p_id_ncp) then
    raise exception 'Không có quyền lưu đối sách của phiếu này hoặc phiếu đã đóng.' using errcode='42501';
  end if;$sql$);
  execute ddl;
  end if;

  ddl:=pg_get_functiondef('public.ncp_legacy_plan_save(jsonb,timestamptz)'::regprocedure);
  if strpos(ddl,'ncp_legacy_can_plan')=0 then
  target:=$old$if auth.uid() is null then raise exception 'Cần đăng nhập MES' using errcode='42501'; end if;$old$;
  if strpos(ddl,target)=0 then raise exception 'Phiên bản RPC lưu nháp NCP chưa khớp.'; end if;
  execute replace(ddl,target,$sql$if not public.ncp_legacy_can_plan(p_payload->>'p_id_ncp') then
    raise exception 'Không có quyền lưu đối sách của phiếu này hoặc phiếu đã đóng.' using errcode='42501';
  end if;$sql$);

  end if;

  ddl:=pg_get_functiondef('public.duc_ncp_submit_root_cause_for_approval(text,text)'::regprocedure);
  if strpos(ddl,'ncp_legacy_can_plan')=0 then
  before_guard:=$old$if auth.uid() is not null and not public.has_role(VARIADIC ARRAY['admin', 'qc_manager', 'ipqc', 'nhan_vien_oqc', 'iqc', 'quan_ly_bo_phan', 'truong_ca', 'qlsx_truong_phong']) then
    raise exception '⛔ Tài khoản không có quyền thực hiện thao tác này — cần vai trò: %', 'QC / QLBP / trưởng ca' using errcode = '42501';
  end if;   -- T212$old$;
  ddl:=replace(ddl,E'\r\n',E'\n');
  target:='select * into v_d from duc_ncp where id_ncp = p_id_ncp;';
  if strpos(ddl,before_guard)=0 or strpos(ddl,target)=0 then raise exception 'Phiên bản RPC gửi đối sách NCP chưa khớp.'; end if;
  ddl:=replace(ddl,before_guard,$new$if auth.uid() is null then raise exception 'Cần đăng nhập MES' using errcode='42501'; end if;$new$);
  ddl:=replace(ddl,target,$sql$select * into v_d from duc_ncp where id_ncp = p_id_ncp for update;
  if not public.ncp_legacy_can_plan(p_id_ncp) then
    raise exception 'Không có quyền gửi đối sách của phiếu này hoặc phiếu đã đóng.' using errcode='42501';
  end if;$sql$);
  execute ddl;
  end if;
end $patch$;

create or replace function public.ncp_legacy_submit_countermeasures(p_id_ncp text,p_expected timestamptz)
returns jsonb language plpgsql security definer set search_path=public as $$
declare current_update timestamptz;
begin
  if not public.ncp_legacy_can_plan(p_id_ncp) then
    raise exception 'Không có quyền gửi đối sách của phiếu này hoặc phiếu đã đóng.' using errcode='42501';
  end if;
  select last_updated_at into current_update from duc_ncp where id_ncp=p_id_ncp for update;
  if not found or p_expected is null or p_expected is distinct from current_update then
    raise exception 'Phiếu vừa thay đổi. Mở lại để đối chiếu trước khi gửi phê duyệt.' using errcode='40001';
  end if;
  return public.duc_ncp_submit_root_cause_for_approval(p_id_ncp,null);
end $$;
revoke all on function public.ncp_legacy_submit_countermeasures(text,timestamptz) from public,anon;
grant execute on function public.ncp_legacy_submit_countermeasures(text,timestamptz) to authenticated;

notify pgrst,'reload schema';
commit;
