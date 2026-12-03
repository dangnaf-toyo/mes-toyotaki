begin;

-- File names stay under their original case/issue folder. Action scopes use the
-- persistent ID in the action JSON. Files from older versions remain readable.
create or replace function public.ncp_form_file_allowed(
  p_path text, p_operation text, p_owner text default null, p_created_at timestamptz default null, p_lock boolean default false
) returns boolean
language plpgsql volatile security definer set search_path = public as $$
declare
  actor uuid := auth.uid();
  segments text[] := string_to_array(p_path, '/');
  file_scope text;
  issue public.ncp_m_issue;
  ticket public.ncp_m_case;
  legacy public.duc_ncp;
  may_reply boolean;
  may_handle boolean;
  is_manager boolean;
  row_owner boolean;
begin
  if actor is null then return false; end if;
  if segments[1] = 'legacy' then
    if cardinality(segments) <> 3 or segments[2] !~ '^[a-zA-Z0-9_.-]+$' then return false; end if;
    if p_lock then
      select * into legacy from public.duc_ncp where id_ncp = segments[2] for share;
    else
      select * into legacy from public.duc_ncp where id_ncp = segments[2];
    end if;
    if not found then return false; end if;
    if p_operation = 'read' then return true; end if;
    if coalesce(legacy.rc_trang_thai_duyet,'nhap') in ('cho_duyet','da_duyet') then return false; end if;
    if not public.ncp_anh_duoc_sua(legacy.id_ncp) then return false; end if;
    if p_operation = 'delete' then
      return coalesce(p_owner = actor::text, false) or public.ncp_m_manager();
    end if;
    return p_operation = 'attach';
  end if;

  if cardinality(segments) <> 2 or segments[1] !~ '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$' then
    return false;
  end if;
  if p_lock then
    select * into issue from public.ncp_m_issue where id = segments[1]::uuid for share;
  else
    select * into issue from public.ncp_m_issue where id = segments[1]::uuid;
  end if;
  if not found then return false; end if;
  if p_operation = 'read' then return public.ncp_m_issue_access(issue.id,'read'); end if;
  if not public.ncp_m_issue_access(issue.id,'attach') then return false; end if;

  select * into ticket from public.ncp_m_case where id = issue.case_id;
  is_manager := public.ncp_m_manager();
  may_reply := public.ncp_m_case_edit(ticket.id) or actor = any(ticket.responders || issue.responders);
  may_handle := public.ncp_m_case_edit(ticket.id) or actor = any(ticket.handlers || issue.handlers);
  file_scope := split_part(segments[2],'--',1);
  if file_scope in ('occurrence','escape') then
    if not (may_reply and issue.status in ('draft','returned')) then return false; end if;
  elsif file_scope = 'effect' then
    if not (may_handle and issue.status in ('approved','implementing')) then return false; end if;
  elsif file_scope ~ '^action-[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$' then
    if issue.status in ('draft','returned') then
      if not may_reply then return false; end if;
    else
      select exists (
        select 1 from jsonb_each(issue.actions) g
        cross join lateral jsonb_array_elements(g.value) a
        where a->>'row_id' = substr(file_scope,8)
        and (may_handle or (a->'owners') ? actor::text)
      ) into row_owner;
      if not row_owner then return false; end if;
    end if;
  end if;
  if p_operation = 'attach' then return true; end if;
  if p_operation <> 'delete' or not (coalesce(p_owner = actor::text,false) or is_manager) then return false; end if;
  return not exists (
    select 1 from public.ncp_m_event e
    where e.issue_id = issue.id and e.action = 'approve'
      and p_created_at <= coalesce(nullif(e.snapshot->>'submitted_at','')::timestamptz,e.at)
  );
end
$$;

create or replace function public.ncp_form_evidence(p_folder text)
returns table (name text, can_delete boolean)
language sql stable security definer set search_path = public as $$
  select substr(o.name,length(p_folder) + 2),
         public.ncp_form_file_allowed(o.name,'delete',coalesce(o.owner_id,o.owner::text),o.created_at)
  from storage.objects o
  where p_folder ~ '^([0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}|legacy/[a-zA-Z0-9_.-]+)$'
    and public.ncp_form_file_allowed(p_folder || '/read','read')
    and starts_with(o.name,p_folder || '/')
    and strpos(substr(o.name,length(p_folder) + 2),'/') = 0
    and o.bucket_id = 'ncp-issue-evidence'
  order by o.created_at, o.name
$$;

revoke all on function public.ncp_form_file_allowed(text,text,text,timestamptz,boolean), public.ncp_form_evidence(text) from public,anon;
grant execute on function public.ncp_form_file_allowed(text,text,text,timestamptz,boolean), public.ncp_form_evidence(text) to authenticated;

update storage.buckets set allowed_mime_types = array_append(allowed_mime_types,
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document')
where id = 'ncp-issue-evidence' and not ('application/vnd.openxmlformats-officedocument.wordprocessingml.document' = any(allowed_mime_types));

drop policy if exists ncp_m_file_read on storage.objects;
create policy ncp_m_file_read on storage.objects for select to authenticated
using (bucket_id = 'ncp-issue-evidence' and public.ncp_form_file_allowed(name,'read'));
drop policy if exists ncp_m_file_insert on storage.objects;
create policy ncp_m_file_insert on storage.objects for insert to authenticated
with check (bucket_id = 'ncp-issue-evidence' and public.ncp_form_file_allowed(name,'attach',null,null,true));
drop policy if exists ncp_m_file_delete on storage.objects;
create policy ncp_m_file_delete on storage.objects for delete to authenticated
using (bucket_id = 'ncp-issue-evidence' and
       public.ncp_form_file_allowed(name,'delete',coalesce(owner_id,owner::text),created_at,true));

-- Reject reuse of a row ID and keep an action visible while it owns stored evidence.
create or replace function public.ncp_form_check_action_ids() returns trigger
language plpgsql security definer set search_path = public as $$
declare ids text[];
begin
  select array_agg(a->>'row_id') into ids from jsonb_each(new.actions) g
  cross join lateral jsonb_array_elements(g.value) a where a ? 'row_id';
  if exists (select 1 from unnest(ids) id
    where id is null or id !~ '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$'
    group by id) or cardinality(ids) > (select count(distinct id) from unnest(ids) id) then
    raise exception 'Mã dòng đối sách không hợp lệ hoặc bị trùng.';
  end if;
  if exists (select 1 from jsonb_each(old.actions) g
    cross join lateral jsonb_array_elements(g.value) a
    where a ? 'row_id' and not coalesce((a->>'row_id') = any(ids),false)
      and exists (select 1 from storage.objects o where o.bucket_id = 'ncp-issue-evidence'
        and starts_with(o.name,new.id::text || '/action-' || (a->>'row_id') || '--'))) then
    raise exception 'Xóa minh chứng của dòng đối sách trước khi bỏ dòng.';
  end if;
  return new;
end
$$;
revoke all on function public.ncp_form_check_action_ids() from public,anon,authenticated;
drop trigger if exists ncp_form_check_action_ids on public.ncp_m_issue;
create trigger ncp_form_check_action_ids before update of actions on public.ncp_m_issue
for each row execute function public.ncp_form_check_action_ids();

commit;
