-- T441: sửa theo review trước prod (commit đồng đội 24f1a1a / 8844637 / 978386b / 07081b4).
-- Chạy SAU 7 migration: ipqc_machining_monitoring → _workflow → _active_evaluation,
--   ncp_action_assignees → ncp_save_ticket_info → ncp_storage_audit_receipt, quality_edit_delete.
-- 1) Hàng đợi IPQC Gia công (ipqc_gc_queue_v2): OP dự kiến lấy từ "CT công đoạn" (master_sp_quy_trinh,
--    công đoạn 'Gia Công', thứ tự theo số trong cột buoc; may_duoc_chay rỗng = máy nào chạy mã cũng được)
--    thay cho bảng master_cnc_routing đã bỏ dùng từ T428 (rỗng).
-- 2) Trigger ghi lịch sử tệp đối sách NCP chỉ chạy với bucket ncp-issue-evidence (trước chạy mọi lần tải ảnh).
-- Chạy lại được. Đã chạy: staging + prod 04/12/2026.
begin;
set local lock_timeout = '5s';

do $fix$
declare ddl text; patched text;
begin
  ddl := pg_get_functiondef('public.ipqc_gc_queue_v2()'::regprocedure);
  if strpos(ddl, 'master_cnc_routing') = 0 then return; end if;
  patched := replace(ddl,
$old$        select loai_may,row_number() over(order by buoc)::integer ordinal
        from master_cnc_routing where ma_sp=a.ma_sp
      ) r where r.loai_may=a.routing_type or (r.loai_may='phay_3_truc' and a.routing_type='phay_4_truc')$old$,
$new$        select may_duoc_chay,row_number() over(
            order by nullif(regexp_replace(buoc,'\D','','g'),'')::bigint nulls last,buoc)::integer ordinal
        from master_sp_quy_trinh where ma_sp=a.ma_sp and cong_doan='Gia Công'
      ) r where coalesce(cardinality(r.may_duoc_chay),0)=0 or a.ma_may=any(r.may_duoc_chay)$new$);
  if patched = ddl then raise exception 'T441: không nhận diện được đoạn routing trong ipqc_gc_queue_v2'; end if;
  execute patched;
end
$fix$;
revoke all on function public.ipqc_gc_queue_v2() from public, anon;
grant execute on function public.ipqc_gc_queue_v2() to authenticated;

drop trigger if exists ncp_action_file_audit on storage.objects;
drop trigger if exists ncp_action_file_audit_xoa on storage.objects;
create trigger ncp_action_file_audit after insert on storage.objects
  for each row when (new.bucket_id = 'ncp-issue-evidence') execute function public.ncp_action_file_audit();
create trigger ncp_action_file_audit_xoa after delete on storage.objects
  for each row when (old.bucket_id = 'ncp-issue-evidence') execute function public.ncp_action_file_audit();

notify pgrst, 'reload schema';
commit;
