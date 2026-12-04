-- Keep the existing role checks, version checks, notices and workflow RPCs.
begin;
set local lock_timeout='5s';

create or replace function public.ncp_m_info_changes(p_before jsonb,p_after jsonb,p_fields text[])
returns jsonb language sql immutable set search_path=public as $$
  select coalesce(jsonb_object_agg(k,jsonb_build_object('before',p_before->k,'after',p_after->k)),'{}')
  from unnest(p_fields) k where p_before->k is distinct from p_after->k;
$$;
revoke all on function public.ncp_m_info_changes(jsonb,jsonb,text[]) from public,anon,authenticated;

create or replace function public.ncp_m_save_ticket_info(p_case uuid,p_issue uuid,p_payload jsonb)
returns integer language plpgsql security definer set search_path=public as $$
declare c ncp_m_case; i ncp_m_issue; bef jsonb; aft jsonb; changes jsonb; from_event bigint;
  fields text[]; ver integer;
begin
  if not ncp_m_case_edit(p_case) then raise exception 'Không có quyền cập nhật phiếu' using errcode='42501'; end if;
  select * into c from ncp_m_case where id=p_case for update;
  if not found then raise exception 'Không tìm thấy phiếu'; end if;
  select id into from_event from ncp_m_event order by id desc limit 1;
  if p_issue is null then
    fields:=array['customer','source','reference','note','handlers','responders'];
    bef:=to_jsonb(c);
    perform ncp_m_update_case(p_case,p_payload);
    select to_jsonb(t),t.version into aft,ver from ncp_m_case t where t.id=p_case;
    changes:=ncp_m_info_changes(bef,aft,fields);
    update ncp_m_event e set snapshot=e.snapshot||jsonb_build_object('ticket_changes',changes)
      from ncp_m_issue j where e.issue_id=j.id and j.case_id=p_case and e.actor=auth.uid()
        and e.action='case_updated' and e.id>coalesce(from_event,0);
  else
    select * into i from ncp_m_issue where id=p_issue and case_id=p_case for update;
    if not found then raise exception 'Không tìm thấy vấn đề trong phiếu'; end if;
    fields:=array['title','description','products','departments','related_departments','lots','suspect_qty',
      'reference_ng_qty','isolation_location','isolation_case','due_on','note','handlers','responders'];
    bef:=to_jsonb(i);
    perform ncp_m_write_issue(p_case,p_issue,p_payload);
    select to_jsonb(j),j.version into aft,ver from ncp_m_issue j where j.id=p_issue;
    changes:=ncp_m_info_changes(bef,aft,fields);
    update ncp_m_event e set snapshot=e.snapshot||jsonb_build_object('ticket_changes',changes)
      where e.issue_id=p_issue and e.actor=auth.uid() and e.action='edited' and e.id>coalesce(from_event,0);
  end if;
  return ver;
end;
$$;
revoke all on function public.ncp_m_save_ticket_info(uuid,uuid,jsonb) from public,anon;
grant execute on function public.ncp_m_save_ticket_info(uuid,uuid,jsonb) to authenticated;

-- The existing Storage policies still decide who can attach or delete.
-- Audit only the issue's defect evidence, independently of action evidence.
create or replace function public.ncp_m_log_defect_file()
returns trigger language plpgsql security definer set search_path=public as $$
declare p text; i uuid; op text; current_status text;
begin
  if auth.uid() is null then return null; end if;
  if tg_op='INSERT' then p:=new.name; op:='info_file_added'; else p:=old.name; op:='info_file_removed'; end if;
  if p !~ '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}/defect--[^/]+$' then return null; end if;
  i:=split_part(p,'/',1)::uuid;
  select status into current_status from ncp_m_issue where id=i;
  if not found then return null; end if;
  insert into ncp_m_event(issue_id,actor,actor_name,action,old_status,status,snapshot,note)
    values(i,auth.uid(),duc_ten_nguoi_hien_tai(null),op,current_status,current_status,
      jsonb_build_object('ticket_changes',jsonb_build_object('evidence',jsonb_build_object(
        'before',case when tg_op='DELETE' then p end,'after',case when tg_op='INSERT' then p end))),
      regexp_replace(split_part(p,'/',2),'^defect--[a-f0-9-]{36}_',''));
  return null;
end;
$$;
revoke all on function public.ncp_m_log_defect_file() from public,anon,authenticated;
drop trigger if exists ncp_m_defect_attachment_added on storage.objects;
create trigger ncp_m_defect_attachment_added after insert on storage.objects
  for each row when (new.bucket_id='ncp-issue-evidence') execute function public.ncp_m_log_defect_file();
drop trigger if exists ncp_m_defect_attachment_removed on storage.objects;
create trigger ncp_m_defect_attachment_removed after delete on storage.objects
  for each row when (old.bucket_id='ncp-issue-evidence') execute function public.ncp_m_log_defect_file();

notify pgrst,'reload schema';
commit;
