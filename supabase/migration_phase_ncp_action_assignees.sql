begin;

create or replace function public.ncp_m_action_manager() returns boolean
language sql stable security definer set search_path=public as $$
  select auth.uid() is not null and public.has_role('admin','qc_manager','giam_doc_sx')
$$;

create or replace function public.ncp_m_action_members(p_row jsonb) returns uuid[]
language sql stable security definer set search_path=public as $$
  select coalesce(array_agg(distinct uid),'{}') from (
    select value::uuid as uid from jsonb_array_elements_text(coalesce(p_row->'owners','[]'))
    union all
    select u.user_id from public.user_roles u
      where (p_row->'roles') ? u.role or (p_row->'roles') ? u.chuc_danh
  ) members
$$;

create or replace function public.ncp_m_action_people(p_actions jsonb) returns uuid[]
language sql stable security definer set search_path=public as $$
  select coalesce(array_agg(distinct id),'{}')
  from jsonb_each(p_actions) g cross join lateral jsonb_array_elements(g.value) a
  cross join lateral unnest(public.ncp_m_action_members(a.value)) m(id)
$$;

create or replace function public.ncp_m_action_context() returns jsonb
language sql stable security definer set search_path=public as $$
  select jsonb_build_object('manager',public.ncp_m_action_manager(),
    'mine',coalesce((select jsonb_agg(distinct r.code) from public.user_roles u
      cross join lateral (values(u.role),(u.chuc_danh)) r(code) where u.user_id=auth.uid() and r.code is not null),'[]'),
    'roles',coalesce((select jsonb_agg(distinct r.code order by r.code) from public.user_roles u
      cross join lateral (values(u.role),(u.chuc_danh)) r(code) where nullif(r.code,'') is not null),'[]'))
  where auth.uid() is not null
$$;

create or replace function public.ncp_m_case_visible(p_case uuid) returns boolean
language sql stable security definer set search_path=public as $$
  select auth.uid() is not null and (
    public.ncp_m_action_manager() or public.ncp_m_case_edit(p_case) or exists (
      select 1 from ncp_m_case c where c.id=p_case and (
        auth.uid()=any(c.handlers || c.responders) or exists (
          select 1 from ncp_m_issue i where i.case_id=c.id and
            auth.uid()=any(i.handlers || i.responders || public.ncp_m_action_people(i.actions))
        )
      )
    )
  )
$$;

create or replace function public.ncp_m_issue_access(p_issue uuid,p_access text) returns boolean
language sql stable security definer set search_path=public as $$
  select auth.uid() is not null and exists (
    select 1 from ncp_m_issue i join ncp_m_case c on c.id=i.case_id where i.id=p_issue
    and (p_access='read' or (p_access='attach' and i.status not in ('review','closed','cancelled')))
    and (public.ncp_m_action_manager() or public.ncp_m_case_edit(c.id) or
      auth.uid()=any(c.handlers || c.responders || i.handlers || i.responders || public.ncp_m_action_people(i.actions)))
  )
$$;

-- Existing lines without an identifier get one, retaining order and all recorded fields.
with normalized as (
  select i.id,jsonb_object_agg(g.key,(select coalesce(jsonb_agg(
    case when nullif(a.value->>'row_id','') is null
      then a.value || jsonb_build_object('row_id',gen_random_uuid()) else a.value end order by a.ordinality),'[]')
    from jsonb_array_elements(g.value) with ordinality a)) as actions
  from public.ncp_m_issue i cross join lateral jsonb_each(i.actions) g
  group by i.id
)
update public.ncp_m_issue i set actions=n.actions,version=i.version+1
from normalized n where n.id=i.id and i.actions is distinct from n.actions;

create table if not exists public.ncp_action_audit (
  id bigint generated always as identity primary key,
  issue_id uuid references public.ncp_m_issue(id),
  legacy_id text references public.duc_ncp(id_ncp),
  row_id uuid not null,
  group_key text,
  actor_id uuid,
  account text,
  full_name text,
  at timestamptz not null default clock_timestamp(),
  action text not null check (action in ('add','edit','delete','evidence_add','evidence_remove','complete')),
  before_data jsonb,
  after_data jsonb,
  check (num_nonnulls(issue_id,legacy_id)=1)
);
create index if not exists ncp_action_audit_issue on public.ncp_action_audit(issue_id,id desc);
create index if not exists ncp_action_audit_legacy on public.ncp_action_audit(legacy_id,id desc);
alter table public.ncp_action_audit enable row level security;
revoke all on public.ncp_action_audit from public,anon,authenticated;
grant select on public.ncp_action_audit to authenticated;
drop policy if exists ncp_action_audit_read on public.ncp_action_audit;
create policy ncp_action_audit_read on public.ncp_action_audit for select to authenticated using (
  public.ncp_m_issue_access(issue_id,'read') or exists(
    select 1 from public.duc_ncp d where d.id_ncp=ncp_action_audit.legacy_id
  )
);

create or replace function public.ncp_action_audit_add(
  p_issue uuid,p_legacy text,p_row uuid,p_group text,p_action text,p_before jsonb,p_after jsonb
) returns void language sql security definer set search_path=public as $$
  insert into public.ncp_action_audit(issue_id,legacy_id,row_id,group_key,actor_id,account,full_name,action,before_data,after_data)
  values(p_issue,p_legacy,p_row,p_group,auth.uid(),
    (select u.username from public.user_roles u where u.user_id=auth.uid() limit 1),
    (select u.full_name from public.user_roles u where u.user_id=auth.uid() limit 1),
    p_action,p_before,p_after)
$$;

create or replace function public.ncp_action_rows(p_actions jsonb)
returns table(group_key text,row_id uuid,entry jsonb,row_index int)
language sql immutable set search_path=public as $$
  select g.key,(a.value->>'row_id')::uuid,a.value,a.ordinality::int-1
  from jsonb_each(p_actions) g cross join lateral jsonb_array_elements(g.value) with ordinality a
$$;

create or replace function public.ncp_m_action_guard() returns trigger
language plpgsql security definer set search_path=public as $$
declare r record; fields text[]:=array['implementation','completed_at','completed_by'];
begin
  if new.actions is not distinct from old.actions then return new; end if;
  if old.status in ('review','closed','cancelled') then
    raise exception 'Phiếu đang khóa đối sách' using errcode='42501';
  end if;
  if exists(select 1 from public.ncp_action_rows(new.actions) a group by a.row_id
    having a.row_id is null or count(*)>1) then raise exception 'Mỗi đối sách phải có mã riêng'; end if;
  for r in select coalesce(a.row_id,b.row_id) as id,a.entry as before_data,b.entry as after_data,
    a.group_key as old_group,b.group_key as new_group from public.ncp_action_rows(old.actions) a
    full join public.ncp_action_rows(new.actions) b using(row_id)
    where (a.group_key,a.entry) is distinct from (b.group_key,b.entry)
  loop
    if r.after_data is null and not public.ncp_m_action_manager() then
      raise exception 'Bạn không có quyền xóa đối sách' using errcode='42501';
    end if;
    if old.status in ('approved','implementing') and
      (r.old_group,r.before_data-fields) is distinct from (r.new_group,r.after_data-fields) then
      raise exception 'Nội dung đã duyệt được khóa. Cập nhật phần thực hiện.';
    end if;
    if old.status in ('draft','returned') and r.after_data is not null and exists (
      select 1 from unnest(fields) k where r.before_data->k is distinct from r.after_data->k
    ) then raise exception 'Chưa thể ghi kết quả thực hiện ở giai đoạn soạn đối sách'; end if;
    if r.after_data is not null and r.after_data->'roles' is distinct from r.before_data->'roles' then
      if jsonb_typeof(r.after_data->'roles') is distinct from 'array' or
        jsonb_array_length(r.after_data->'roles')>100 or exists(
          select 1 from jsonb_array_elements_text(r.after_data->'roles') x(code)
          where not exists(select 1 from public.user_roles u where u.role=x.code or u.chuc_danh=x.code)
        ) then raise exception 'Chọn vai trò MES từ danh mục'; end if;
    end if;
  end loop;
  return new;
end
$$;

create or replace function public.ncp_m_action_audit() returns trigger
language plpgsql security definer set search_path=public as $$
declare r record;
begin
  for r in select coalesce(a.row_id,b.row_id) as id,coalesce(b.group_key,a.group_key) as group_key,
    a.entry as before_data,b.entry as after_data
    from public.ncp_action_rows(old.actions) a full join public.ncp_action_rows(new.actions) b using(row_id)
    where (a.group_key,a.entry) is distinct from (b.group_key,b.entry)
  loop
    if r.after_data is null then
      r.before_data:=r.before_data || jsonb_build_object('files',(
        select coalesce(jsonb_agg(o.name order by o.name),'[]') from storage.objects o
        where o.bucket_id='ncp-issue-evidence' and starts_with(o.name,new.id::text||'/action-'||r.id::text||'--')
      ));
    end if;
    perform public.ncp_action_audit_add(new.id,null,r.id,r.group_key,
      case when r.before_data is null then 'add' when r.after_data is null then 'delete'
        when r.before_data->>'completed_at' is null and r.after_data->>'completed_at' is not null then 'complete'
        else 'edit' end,r.before_data,r.after_data);
  end loop;
  return new;
end
$$;

drop trigger if exists ncp_form_check_action_ids on public.ncp_m_issue;
drop trigger if exists ncp_m_action_guard on public.ncp_m_issue;
create trigger ncp_m_action_guard before update of actions on public.ncp_m_issue
for each row when (old.actions is distinct from new.actions) execute function public.ncp_m_action_guard();
drop trigger if exists ncp_m_action_audit on public.ncp_m_issue;
create trigger ncp_m_action_audit after update of actions on public.ncp_m_issue
for each row when (old.actions is distinct from new.actions) execute function public.ncp_m_action_audit();

create or replace function public.ncp_m_action_save(
  p_issue uuid,p_row uuid,p_expected jsonb,p_text text,p_complete boolean default false
) returns jsonb language plpgsql security definer set search_path=public as $$
declare i public.ncp_m_issue; c public.ncp_m_case; r record; v jsonb; assigned boolean; planning boolean; previous_version integer;
begin
  select * into i from public.ncp_m_issue where id=p_issue;
  if not found or not public.ncp_m_issue_access(p_issue,'read') then
    raise exception 'Không có quyền truy cập vấn đề' using errcode='42501';
  end if;
  select * into c from public.ncp_m_case where id=i.case_id for update;
  select * into i from public.ncp_m_issue where id=p_issue for update;
  previous_version:=i.version;
  select * into r from public.ncp_action_rows(i.actions) where row_id=p_row;
  if not found then raise exception 'Không tìm thấy đối sách. Hãy mở lại phiếu.'; end if;
  assigned:=public.ncp_m_action_manager() or coalesce(auth.uid()=any(public.ncp_m_action_members(r.entry)),false);
  planning:=i.status in ('draft','returned');
  if not ((planning and not p_complete and (assigned or public.ncp_m_case_edit(c.id) or auth.uid()=any(c.responders || i.responders)))
    or (i.status in ('approved','implementing') and assigned)) then
    raise exception 'Bạn không có quyền sửa đối sách hoặc phiếu đang khóa' using errcode='42501';
  end if;
  if p_complete and r.entry->>'completed_at' is not null then
    return jsonb_build_object('entry',r.entry,'version',i.version,'previous_version',previous_version);
  end if;
  if r.entry is distinct from p_expected then
    raise exception 'Đối sách này vừa được cập nhật. Giữ nội dung đang nhập và mở lại để đối chiếu.' using errcode='40001';
  end if;
  v:=jsonb_set(r.entry,array[case when planning then 'content' else 'implementation' end],to_jsonb(coalesce(btrim(p_text),'')));
  if p_complete then v:=v || jsonb_build_object('completed_at',clock_timestamp(),'completed_by',auth.uid()); end if;
  if v is distinct from r.entry then
    update public.ncp_m_issue set actions=jsonb_set(actions,array[r.group_key,r.row_index::text],v),version=version+1
    where id=i.id returning version into i.version;
  end if;
  return jsonb_build_object('entry',v,'version',i.version,'previous_version',previous_version);
end
$$;

revoke all on function public.ncp_m_action_members(jsonb),public.ncp_m_action_people(jsonb),
  public.ncp_action_rows(jsonb),public.ncp_action_audit_add(uuid,text,uuid,text,text,jsonb,jsonb),
  public.ncp_m_action_guard(),public.ncp_m_action_audit() from public,anon,authenticated;
revoke all on function public.ncp_m_action_manager(),public.ncp_m_action_context(),
  public.ncp_m_action_save(uuid,uuid,jsonb,text,boolean) from public,anon;
grant execute on function public.ncp_m_action_manager(),public.ncp_m_action_context(),
  public.ncp_m_action_save(uuid,uuid,jsonb,text,boolean) to authenticated;

-- Keep the pre-existing workflow and grant the Director only the planning operation here.
do $workflow$
declare ddl text; patched text;
begin
  ddl:=pg_get_functiondef('public.ncp_m_work(uuid,integer,text,jsonb)'::regprocedure);
  if strpos(ddl,'reply := ncp_m_action_manager()')=0 then
    patched:=replace(ddl,'reply := ncp_m_case_edit(c.id)','reply := ncp_m_action_manager() or ncp_m_case_edit(c.id)');
    if patched=ddl then raise exception 'Không nhận diện được luồng soạn đối sách NCP'; end if;
    execute patched;
  end if;
end
$workflow$;

create or replace function public.ncp_form_file_allowed(
  p_path text,p_operation text,p_owner text default null,p_created_at timestamptz default null,p_lock boolean default false
) returns boolean language plpgsql volatile security definer set search_path=public as $$
declare actor uuid:=auth.uid(); segments text[]:=string_to_array(p_path,'/'); scope text;
  issue public.ncp_m_issue; ticket public.ncp_m_case; legacy public.duc_ncp;
  may_reply boolean; may_handle boolean; assigned boolean; manager boolean:=public.ncp_m_action_manager();
begin
  if actor is null or (p_operation='delete' and not manager) then return false; end if;
  if segments[1]='legacy' then
    if cardinality(segments)<>3 or segments[2]!~'^[a-zA-Z0-9_.-]+$' then return false; end if;
    if p_lock then select * into legacy from public.duc_ncp where id_ncp=segments[2] for share;
    else select * into legacy from public.duc_ncp where id_ncp=segments[2]; end if;
    if not found then return false; end if;
    if p_operation='read' then return true; end if;
    if p_operation='attach' and legacy.trang_thai is distinct from 'dong'
      and coalesce(legacy.rc_trang_thai_duyet,'nhap')<>'cho_duyet' then
      scope:=split_part(segments[3],'--',1);
      if scope~'^action-[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$' then
        return exists (
          select 1 from public.ncp_doi_sach d where d.id=substr(scope,8)::uuid and d.id_ncp=legacy.id_ncp
          and not d.da_luu_tru and (manager or public.ncp_legacy_action_assigned(d) or
            (coalesce(legacy.rc_trang_thai_duyet,'nhap')<>'da_duyet' and public.ncp_anh_duoc_sua(legacy.id_ncp)))
        );
      end if;
    end if;
    if coalesce(legacy.rc_trang_thai_duyet,'nhap') in ('cho_duyet','da_duyet') then return false; end if;
    return (p_operation in ('attach','delete')) and (manager or public.ncp_anh_duoc_sua(legacy.id_ncp));
  end if;
  if cardinality(segments)<>2 or segments[1]!~'^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$' then return false; end if;
  if p_lock then select * into issue from public.ncp_m_issue where id=segments[1]::uuid for share;
  else select * into issue from public.ncp_m_issue where id=segments[1]::uuid; end if;
  if not found then return false; end if;
  if p_operation='read' then return public.ncp_m_issue_access(issue.id,'read'); end if;
  if not public.ncp_m_issue_access(issue.id,'attach') then return false; end if;
  select * into ticket from public.ncp_m_case where id=issue.case_id;
  may_reply:=public.ncp_m_case_edit(ticket.id) or actor=any(ticket.responders || issue.responders);
  may_handle:=public.ncp_m_case_edit(ticket.id) or actor=any(ticket.handlers || issue.handlers);
  scope:=split_part(segments[2],'--',1);
  if scope in ('occurrence','escape') then
    if not ((may_reply or manager) and issue.status in ('draft','returned')) then return false; end if;
  elsif scope='effect' then
    if not (may_handle and issue.status in ('approved','implementing')) then return false; end if;
  elsif scope ~ '^action-[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$' then
    select actor=any(public.ncp_m_action_members(a.entry)) into assigned
    from public.ncp_action_rows(issue.actions) a where a.row_id=substr(scope,8)::uuid;
    if not found then return false; end if;
    if not (manager or assigned or (may_reply and issue.status in ('draft','returned')) or
      (may_handle and issue.status in ('approved','implementing'))) then return false; end if;
  elsif p_operation='attach' and scope<>'defect' then return false;
  end if;
  if p_operation='attach' then return true; end if;
  return p_operation='delete' and not exists (
    select 1 from public.ncp_m_event e where e.issue_id=issue.id and e.action='approve'
    and p_created_at<=coalesce(nullif(e.snapshot->>'submitted_at','')::timestamptz,e.at)
  );
end
$$;

create or replace function public.ncp_action_file_audit() returns trigger
language plpgsql security definer set search_path=public as $$
declare obj storage.objects; segments text[]; rowid uuid; scope text; issueid uuid; legacyid text; item jsonb;
begin
  obj:=case when tg_op='DELETE' then old else new end;
  if obj.bucket_id<>'ncp-issue-evidence' then return null; end if;
  segments:=string_to_array(obj.name,'/');
  scope:=split_part(segments[cardinality(segments)],'--',1);
  if scope!~'^action-[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$' then return null; end if;
  rowid:=substr(scope,8)::uuid;
  if segments[1]='legacy' and cardinality(segments)=3 then
    select d.id_ncp,d.nhom_cu into legacyid,scope from public.ncp_doi_sach d
    where d.id=rowid and d.id_ncp=segments[2];
  elsif cardinality(segments)=2 and segments[1]~'^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$' then
    select i.id,a.group_key into issueid,scope from public.ncp_m_issue i
    cross join lateral public.ncp_action_rows(i.actions) a where i.id=segments[1]::uuid and a.row_id=rowid;
  end if;
  if issueid is null and legacyid is null then return null; end if;
  item:=jsonb_build_object('file',obj.name);
  perform public.ncp_action_audit_add(issueid,legacyid,rowid,scope,
    case when tg_op='DELETE' then 'evidence_remove' else 'evidence_add' end,
    case when tg_op='DELETE' then item end,case when tg_op='INSERT' then item end);
  return null;
end
$$;
revoke all on function public.ncp_action_file_audit() from public,anon,authenticated;
drop trigger if exists ncp_action_file_audit on storage.objects;
create trigger ncp_action_file_audit after insert or delete on storage.objects
for each row execute function public.ncp_action_file_audit();

-- Legacy counterpart and additional historic attachments retain their existing checks.
do $legacy_images$
declare ddl text; patched text;
begin
  ddl:=pg_get_functiondef('public.ncp_anh_xoa(uuid)'::regprocedure);
  if strpos(ddl,'if not public.ncp_m_action_manager()')=0 then
    patched:=replace(ddl,' if not public.ncp_anh_duoc_sua(a.id_ncp)',
      ' if not public.ncp_m_action_manager() or not public.ncp_anh_duoc_sua(a.id_ncp)');
    if patched=ddl then raise exception 'Không nhận diện được quyền xóa ảnh phiếu cũ'; end if;
    execute patched;
  end if;
end
$legacy_images$;

alter table public.ncp_doi_sach add column if not exists assignee_ids uuid[] not null default '{}',
  add column if not exists assignee_roles text[] not null default '{}',
  add column if not exists implementation text,
  add column if not exists completed_at timestamptz,add column if not exists completed_by uuid;

create or replace function public.ncp_legacy_action_assigned(d public.ncp_doi_sach) returns boolean
language sql stable security definer set search_path=public as $$
  select coalesce(auth.uid()=any(d.assignee_ids || public.cv_pd_ds_ten(d.nguoi_phu_trach))
    or public.has_role(variadic d.assignee_roles),false)
$$;

create or replace function public.ncp_legacy_action_info(p_row uuid) returns jsonb
language sql stable security definer set search_path=public as $$
  select to_jsonb(d) || jsonb_build_object(
    'can_plan',r.trang_thai is distinct from 'dong' and (d.nhom_cu is null or coalesce(r.rc_trang_thai_duyet,'nhap') not in ('cho_duyet','da_duyet'))
      and (public.ncp_m_action_manager() or public.ncp_anh_duoc_sua(r.id_ncp) or public.ncp_legacy_action_assigned(d)),
    'can_assign',public.ncp_m_action_manager() or public.ncp_anh_duoc_sua(r.id_ncp),
    'can_implement',r.trang_thai is distinct from 'dong' and coalesce(r.rc_trang_thai_duyet,'nhap')<>'cho_duyet'
      and (public.ncp_m_action_manager() or public.ncp_legacy_action_assigned(d)),
    'can_complete',r.trang_thai is distinct from 'dong' and
      (r.rc_trang_thai_duyet='da_duyet' or (d.nhom_cu is null and coalesce(r.rc_trang_thai_duyet,'nhap')<>'cho_duyet'))
      and (public.ncp_m_action_manager() or public.ncp_legacy_action_assigned(d)),
    'can_delete',r.trang_thai is distinct from 'dong' and coalesce(r.rc_trang_thai_duyet,'nhap') not in ('cho_duyet','da_duyet')
      and public.ncp_m_action_manager()
  )
  from public.ncp_doi_sach d join public.duc_ncp r on r.id_ncp=d.id_ncp
  where auth.uid() is not null and d.id=p_row and not d.da_luu_tru
$$;

create or replace function public.ncp_legacy_action_save(p_row uuid,p_expected timestamptz,p_mode text,p_payload jsonb) returns jsonb
language plpgsql security definer set search_path=public as $$
declare d public.ncp_doi_sach; r public.duc_ncp; v jsonb; items jsonb; col text; assignees uuid[]; roles text[];
begin
  select * into d from public.ncp_doi_sach where id=p_row;
  select * into r from public.duc_ncp where id_ncp=d.id_ncp for update;
  select * into d from public.ncp_doi_sach where id=p_row for update;
  v:=public.ncp_legacy_action_info(p_row);
  if v is null or not coalesce((v->>case p_mode when 'plan' then 'can_plan' when 'save' then 'can_implement'
    when 'complete' then 'can_complete' when 'delete' then 'can_delete' end)::boolean,false) then
    raise exception 'Bạn không có quyền hoặc đối sách đang khóa' using errcode='42501';
  end if;
  if p_mode='complete' and d.completed_at is not null then return v; end if;
  if d.cap_nhat_luc is distinct from p_expected then raise exception 'Đối sách vừa thay đổi. Mở lại để đối chiếu.' using errcode='40001'; end if;
  if p_mode='plan' then
    assignees:=d.assignee_ids;roles:=d.assignee_roles;
    if (v->>'can_assign')::boolean then
      assignees:=public.ncp_m_user_list(p_payload->'owners');
      roles:=public.ncp_m_text_list(p_payload->'roles');
      if cardinality(roles)>100 or exists(select 1 from unnest(roles) x(code)
        where not exists(select 1 from public.user_roles u where u.role=x.code or u.chuc_danh=x.code)) then
        raise exception 'Chọn vai trò MES từ danh mục';
      end if;
      if p_payload?'nguoi_phu_trach' and nullif(btrim(p_payload->>'nguoi_phu_trach'),'') is not null
        and p_payload->>'nguoi_phu_trach' is distinct from d.nguoi_phu_trach
        and cardinality(public.cv_pd_ds_ten(p_payload->>'nguoi_phu_trach'))=0 then
        raise exception 'Chọn người phụ trách từ danh mục';
      end if;
    end if;
    update public.ncp_doi_sach set noi_dung_tra_loi=coalesce(p_payload->>'content',''),
      nguoi_phu_trach=case when (v->>'can_assign')::boolean and p_payload?'nguoi_phu_trach' then p_payload->>'nguoi_phu_trach' else nguoi_phu_trach end,
      van_de=case when (v->>'can_assign')::boolean then coalesce(nullif(btrim(p_payload->>'van_de'),''),van_de) else van_de end,
      loai=case when (v->>'can_assign')::boolean then coalesce(nullif(p_payload->>'loai',''),loai) else loai end,
      han_tra_loi=case when (v->>'can_assign')::boolean and p_payload?'han_tra_loi' then nullif(p_payload->>'han_tra_loi','')::timestamptz else han_tra_loi end,
      assignee_ids=assignees,assignee_roles=roles where id=d.id returning * into d;
  elsif p_mode in ('save','complete') then
    update public.ncp_doi_sach set implementation=coalesce(p_payload->>'implementation',''),
      completed_at=case when p_mode='complete' then clock_timestamp() else completed_at end,
      completed_by=case when p_mode='complete' then auth.uid() else completed_by end where id=d.id;
  elsif d.nhom_cu is null then
    update public.ncp_doi_sach set da_luu_tru=true where id=d.id;
  end if;
  if d.nhom_cu in ('ps_tam_thoi','ps_lau_dai','lx_tam_thoi','lx_lau_dai') and p_mode in ('plan','delete') then
    col:='doi_sach_'||d.nhom_cu||'_json';
    select coalesce(jsonb_agg(case when ordinality=d.vi_tri_cu then value||jsonb_build_object(
      'id_doi_sach',d.id,'noi_dung',d.noi_dung_tra_loi,'nguoi_thuc_hien',d.nguoi_phu_trach) else value end order by ordinality),'[]')
    into items from jsonb_array_elements(to_jsonb(r)->col) with ordinality
    where p_mode<>'delete' or ordinality<>d.vi_tri_cu;
    execute format('update public.duc_ncp set %I=$1 where id_ncp=$2',col) using items,r.id_ncp;
  end if;
  return case when p_mode='delete' then jsonb_build_object('deleted',true) else public.ncp_legacy_action_info(p_row) end;
end
$$;

create or replace function public.ncp_legacy_action_guard() returns trigger
language plpgsql security definer set search_path=public as $$
declare g record;
begin
  if auth.uid() is null or public.ncp_m_action_manager() then return new; end if;
  if not (coalesce(new.hinh_anh_phat_sinh_json,'[]') @> coalesce(old.hinh_anh_phat_sinh_json,'[]')) or
    not (coalesce(new.hinh_anh_luu_xuat_json,'[]') @> coalesce(old.hinh_anh_luu_xuat_json,'[]')) then
    raise exception 'Bạn không có quyền xóa minh chứng' using errcode='42501';
  end if;
  for g in select * from (values
    (old.doi_sach_ps_tam_thoi_json,new.doi_sach_ps_tam_thoi_json),(old.doi_sach_ps_lau_dai_json,new.doi_sach_ps_lau_dai_json),
    (old.doi_sach_lx_tam_thoi_json,new.doi_sach_lx_tam_thoi_json),(old.doi_sach_lx_lau_dai_json,new.doi_sach_lx_lau_dai_json)
  ) x(before_data,after_data) loop
    if jsonb_array_length(coalesce(g.before_data,'[]'))>jsonb_array_length(coalesce(g.after_data,'[]')) or exists (
      select 1 from jsonb_array_elements(coalesce(g.before_data,'[]')) a
      where nullif(a->>'id_doi_sach','') is not null and not exists (
        select 1 from jsonb_array_elements(coalesce(g.after_data,'[]')) b where b->>'id_doi_sach'=a->>'id_doi_sach'
      )
    ) then raise exception 'Bạn không có quyền xóa đối sách' using errcode='42501'; end if;
    if exists(select 1 from jsonb_array_elements(coalesce(g.before_data,'[]')) with ordinality a(value,ord)
      left join lateral (select b.value from jsonb_array_elements(coalesce(g.after_data,'[]')) with ordinality b(value,ord)
        where case when nullif(a.value->>'id_doi_sach','') is not null then
          b.value->>'id_doi_sach'=a.value->>'id_doi_sach' else b.ord=a.ord end limit 1) next on true
      where not (coalesce(next.value->'hinh_anh','[]') @> coalesce(a.value->'hinh_anh','[]'))
    ) then raise exception 'Bạn không có quyền xóa minh chứng' using errcode='42501'; end if;
  end loop;
  return new;
end
$$;
create or replace function public.ncp_legacy_action_audit() returns trigger
language plpgsql security definer set search_path=public as $$
declare before_data jsonb; after_data jsonb; verb text;
begin
  before_data:=case when tg_op='UPDATE' then to_jsonb(old) end;
  after_data:=to_jsonb(new);
  if tg_op='UPDATE' and (before_data-array['cap_nhat_luc','nguoi_cap_nhat_uid','vi_tri_cu'])
    is not distinct from (after_data-array['cap_nhat_luc','nguoi_cap_nhat_uid','vi_tri_cu']) then return new; end if;
  verb:=case when tg_op='INSERT' then 'add' when new.da_luu_tru then 'delete'
    when old.completed_at is null and new.completed_at is not null then 'complete' else 'edit' end;
  perform public.ncp_action_audit_add(null,new.id_ncp,new.id,new.nhom_cu,verb,before_data,
    case when new.da_luu_tru then null else after_data end);
  return new;
end
$$;
create or replace function public.ncp_legacy_action_detail_audit() returns trigger
language plpgsql security definer set search_path=public as $$
declare g record; a record; rowid uuid; previous jsonb; changed jsonb;
begin
  for g in select * from (values
    ('ps_tam_thoi',old.doi_sach_ps_tam_thoi_json,new.doi_sach_ps_tam_thoi_json),
    ('ps_lau_dai',old.doi_sach_ps_lau_dai_json,new.doi_sach_ps_lau_dai_json),
    ('lx_tam_thoi',old.doi_sach_lx_tam_thoi_json,new.doi_sach_lx_tam_thoi_json),
    ('lx_lau_dai',old.doi_sach_lx_lau_dai_json,new.doi_sach_lx_lau_dai_json)
  ) x(group_key,before_data,after_data) where before_data is distinct from after_data loop
    for a in select value,ordinality from jsonb_array_elements(coalesce(g.before_data,'[]')) with ordinality loop
      select d.id into rowid from public.ncp_doi_sach d where d.id_ncp=old.id_ncp and d.nhom_cu=g.group_key and
        (d.id::text=a.value->>'id_doi_sach' or (nullif(a.value->>'id_doi_sach','') is null and d.vi_tri_cu=a.ordinality));
      if rowid is null then continue; end if;
      select b.value into changed from jsonb_array_elements(coalesce(g.after_data,'[]')) with ordinality b(value,ord)
      where b.value->>'id_doi_sach'=rowid::text or (nullif(b.value->>'id_doi_sach','') is null and b.ord=a.ordinality)
      limit 1;
      previous:=a.value;
      if changed is null and (previous ? 'hinh_anh' or previous ? 'danh_gia' or previous ? 'thoi_han') then
        perform public.ncp_action_audit_add(null,new.id_ncp,rowid,g.group_key,'edit',previous,null);
      elsif (previous->'hinh_anh',previous->'danh_gia',previous->'thoi_han')
        is distinct from (changed->'hinh_anh',changed->'danh_gia',changed->'thoi_han') then
        perform public.ncp_action_audit_add(null,new.id_ncp,rowid,g.group_key,
          case when previous->'hinh_anh' is distinct from changed->'hinh_anh' then
            case when coalesce(changed->'hinh_anh','[]') @> coalesce(previous->'hinh_anh','[]')
              then 'evidence_add' else 'evidence_remove' end else 'edit' end,previous,changed);
      end if;
    end loop;
  end loop;
  return new;
end
$$;
drop trigger if exists ncp_legacy_action_guard on public.duc_ncp;
create trigger ncp_legacy_action_guard before update of doi_sach_ps_tam_thoi_json,doi_sach_ps_lau_dai_json,
  doi_sach_lx_tam_thoi_json,doi_sach_lx_lau_dai_json,hinh_anh_phat_sinh_json,hinh_anh_luu_xuat_json on public.duc_ncp
for each row execute function public.ncp_legacy_action_guard();
drop trigger if exists ncp_legacy_action_audit on public.ncp_doi_sach;
create trigger ncp_legacy_action_audit after insert or update on public.ncp_doi_sach
for each row execute function public.ncp_legacy_action_audit();
drop trigger if exists ncp_legacy_action_detail_audit on public.duc_ncp;
create trigger ncp_legacy_action_detail_audit before update of doi_sach_ps_tam_thoi_json,doi_sach_ps_lau_dai_json,
  doi_sach_lx_tam_thoi_json,doi_sach_lx_lau_dai_json on public.duc_ncp
for each row execute function public.ncp_legacy_action_detail_audit();

revoke all on function public.ncp_legacy_action_assigned(public.ncp_doi_sach),
  public.ncp_legacy_action_guard(),public.ncp_legacy_action_audit(),
  public.ncp_legacy_action_detail_audit() from public,anon,authenticated;
revoke all on function public.ncp_legacy_action_info(uuid),public.ncp_legacy_action_save(uuid,timestamptz,text,jsonb) from public,anon;
grant execute on function public.ncp_legacy_action_info(uuid),public.ncp_legacy_action_save(uuid,timestamptz,text,jsonb) to authenticated;

create or replace function public.ncp_legacy_plan_save(p_payload jsonb,p_expected timestamptz) returns jsonb
language plpgsql security definer set search_path=public as $$
declare r public.duc_ncp; answer jsonb;
begin
  if auth.uid() is null then raise exception 'Cần đăng nhập MES' using errcode='42501'; end if;
  select * into r from public.duc_ncp where id_ncp=p_payload->>'p_id_ncp' for update;
  if not found or r.last_updated_at is distinct from p_expected then
    raise exception 'Phiếu vừa thay đổi. Mở lại phiếu để đối chiếu trước khi lưu.' using errcode='40001';
  end if;
  answer:=public.duc_ncp_update_root_cause(
    p_id_ncp=>r.id_ncp,
    p_nguoi_dam_nhiem_doi_sach=>p_payload->>'p_nguoi_dam_nhiem_doi_sach',
    p_nguyen_nhan_phat_sinh=>p_payload->>'p_nguyen_nhan_phat_sinh',
    p_nguyen_nhan_luu_xuat=>p_payload->>'p_nguyen_nhan_luu_xuat',
    p_hinh_anh_phat_sinh=>p_payload->'p_hinh_anh_phat_sinh',
    p_hinh_anh_luu_xuat=>p_payload->'p_hinh_anh_luu_xuat',
    p_doi_sach_ps_tam_thoi=>p_payload->'p_doi_sach_ps_tam_thoi',
    p_doi_sach_ps_lau_dai=>p_payload->'p_doi_sach_ps_lau_dai',
    p_doi_sach_lx_tam_thoi=>p_payload->'p_doi_sach_lx_tam_thoi',
    p_doi_sach_lx_lau_dai=>p_payload->'p_doi_sach_lx_lau_dai',
    p_user=>public.duc_ten_nguoi_hien_tai(),
    p_han_tra_loi_doi_sach=>nullif(p_payload->>'p_han_tra_loi_doi_sach','')::date
  );
  return answer || jsonb_build_object('last_updated_at',(select last_updated_at from public.duc_ncp where id_ncp=r.id_ncp));
end
$$;
revoke all on function public.ncp_legacy_plan_save(jsonb,timestamptz) from public,anon;
grant execute on function public.ncp_legacy_plan_save(jsonb,timestamptz) to authenticated;
revoke execute on function public.duc_ncp_update_root_cause(text,text,text,text,jsonb,jsonb,jsonb,jsonb,jsonb,jsonb,text,date)
  from public,anon,authenticated;

notify pgrst,'reload schema';
commit;
