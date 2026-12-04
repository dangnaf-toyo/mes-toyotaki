-- Storage may persist authenticated objects in a separate service session.
begin;
set local lock_timeout='5s';

create or replace function public.ncp_m_log_defect_file()
returns trigger language plpgsql security definer set search_path=public as $$
declare p text; i uuid; op text; current_status text; v_actor uuid:=auth.uid(); v_name text; v_owner text;
begin
  if tg_op='INSERT' then
    p:=new.name;
    op:='info_file_added';
    v_owner:=coalesce(new.owner_id,new.owner::text);
    if v_actor is null and v_owner ~ '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$' then v_actor:=v_owner::uuid; end if;
  else
    p:=old.name;
    op:='info_file_removed';
  end if;
  if v_actor is null or p !~ '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}/defect--[^/]+$' then return null; end if;
  i:=split_part(p,'/',1)::uuid;
  if tg_op='DELETE' and exists(select 1 from ncp_m_event e where e.issue_id=i and e.actor=v_actor
    and e.action='info_file_delete_pending' and e.snapshot->>'path'=p) then return null; end if;
  select status into current_status from ncp_m_issue where id=i;
  if not found then return null; end if;
  select coalesce(nullif(full_name,''),username) into v_name from user_roles where user_id=v_actor;
  insert into ncp_m_event(issue_id,actor,actor_name,action,old_status,status,snapshot,note)
    values(i,v_actor,coalesce(v_name,v_actor::text),op,current_status,current_status,
      jsonb_build_object('ticket_changes',jsonb_build_object('evidence',jsonb_build_object(
        'before',case when tg_op='DELETE' then p end,'after',case when tg_op='INSERT' then p end))),
      regexp_replace(split_part(p,'/',2),'^defect--[a-f0-9-]{36}_',''));
  return null;
end;
$$;

create or replace function public.ncp_m_defect_removal(p_issue uuid,p_path text,p_finish boolean)
returns boolean language plpgsql security definer set search_path=public as $$
declare v_actor uuid:=auth.uid(); v_event ncp_m_event%rowtype; v_issue ncp_m_issue%rowtype; v_file storage.objects%rowtype;
begin
  if v_actor is null or p_path is null or split_part(p_path,'/',1) is distinct from p_issue::text
    or p_path !~ '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}/defect--[^/]+$' then
    raise exception 'Tệp không thuộc vấn đề đang cập nhật' using errcode='42501';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('ncp-defect-file:'||p_path,0));
  select * into v_issue from ncp_m_issue where id=p_issue;
  if not found or not ncp_m_case_edit(v_issue.case_id) then
    raise exception 'Không có quyền cập nhật phiếu' using errcode='42501';
  end if;
  select * into v_event from ncp_m_event where issue_id=p_issue and actor=v_actor
    and action in ('info_file_delete_pending','info_file_removed') and snapshot->>'path'=p_path
    order by id desc limit 1 for update;
  select * into v_file from storage.objects where bucket_id='ncp-issue-evidence' and name=p_path;
  if p_finish then
    if v_event.action='info_file_removed' then return false; end if;
    if v_file.name is not null or v_event.id is null then raise exception 'Chưa xác nhận được tệp đã xóa'; end if;
    update ncp_m_event set action='info_file_removed',at=clock_timestamp(),
      snapshot=snapshot||jsonb_build_object('ticket_changes',jsonb_build_object('evidence',jsonb_build_object('before',p_path,'after',null)))
      where id=v_event.id;
    return false;
  end if;
  if v_file.name is null and v_event.id is not null then return false; end if;
  if v_file.name is null or not ncp_form_file_allowed(p_path,'delete',coalesce(v_file.owner_id,v_file.owner::text),v_file.created_at) then
    raise exception 'Không xóa được tệp này. Kiểm tra quyền và trạng thái phiếu.' using errcode='42501';
  end if;
  if v_event.id is null then
    -- Serialize deletion receipts per object to prevent attributing another actor's action.
    if exists(select 1 from ncp_m_event e where e.issue_id=p_issue and e.action='info_file_delete_pending'
      and e.snapshot->>'path'=p_path and e.at>now()-interval '5 minutes') then
      raise exception 'Tệp đang được cập nhật. Hãy thử lại sau.';
    end if;
    insert into ncp_m_event(issue_id,actor,actor_name,action,old_status,status,snapshot,note)
      values(p_issue,v_actor,duc_ten_nguoi_hien_tai(null),'info_file_delete_pending',v_issue.status,v_issue.status,
        jsonb_build_object('path',p_path),regexp_replace(split_part(p_path,'/',2),'^defect--[a-f0-9-]{36}_',''));
  end if;
  return true;
end;
$$;
revoke all on function public.ncp_m_defect_removal(uuid,text,boolean) from public,anon;
grant execute on function public.ncp_m_defect_removal(uuid,text,boolean) to authenticated;
notify pgrst,'reload schema';
commit;
