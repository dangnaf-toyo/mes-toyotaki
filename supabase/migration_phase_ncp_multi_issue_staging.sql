-- NCP nhiều vấn đề (đồng đội). Đã chạy STAGING + PROD 02/12/2026 (T430). T431: CHẠY LẠI ĐƯỢC (if not exists / create or replace /
-- drop policy if exists / cron bỏ lịch cũ trước); bộ phận theo tổ (ncp_m_departments); quyền xoá tệp; nhắc hạn mỗi giờ.
-- Additive. Existing duc_ncp, its storage, RPCs and reminder job are unchanged.
begin;

create sequence if not exists public.ncp_m_number;
create table if not exists public.ncp_m_case (
  id uuid primary key default gen_random_uuid(),
  request_id uuid not null unique,
  number text not null unique default ('NCP-Q-' || lpad(nextval('public.ncp_m_number')::text, 6, '0')),
  customer text,
  source text not null check (source in ('Nội bộ','Khách hàng','IPQC','IQC','OQC','Khác')),
  reference text,
  note text,
  opened_by uuid not null,
  opened_name text not null,
  opened_at timestamptz not null default clock_timestamp(),
  handlers uuid[] not null default '{}',
  responders uuid[] not null default '{}',
  version integer not null default 1
);

create table if not exists public.ncp_m_issue (
  id uuid primary key default gen_random_uuid(),
  case_id uuid not null references public.ncp_m_case(id),
  ordinal integer not null,
  title text not null check (length(btrim(title)) between 1 and 300),
  description text,
  products jsonb not null default '[]' check (jsonb_typeof(products) = 'array'),
  departments text[] not null default '{}',
  related_departments text[] not null default '{}',
  lots text[] not null default '{}',
  suspect_qty numeric(18,3) check (suspect_qty >= 0 and suspect_qty < 'Infinity'::numeric),
  reference_ng_qty numeric(18,3) check (reference_ng_qty >= 0 and reference_ng_qty < 'Infinity'::numeric),
  isolation_location text,
  isolation_case text unique references public.duc_ncp(id_ncp),
  due_on date,
  note text,
  handlers uuid[] not null default '{}',
  responders uuid[] not null default '{}',
  status text not null default 'draft'
    check (status in ('draft','returned','review','approved','implementing','closed','cancelled')),
  root_occurrence text,
  root_escape text,
  actions jsonb not null default '{}' check (jsonb_typeof(actions) = 'object'),
  review_note text,
  completion_note text,
  opened_at timestamptz not null default clock_timestamp(),
  submitted_at timestamptz,
  closed_at timestamptz,
  version integer not null default 1,
  unique (case_id, ordinal),
  check (suspect_qty is null or reference_ng_qty is null or reference_ng_qty <= suspect_qty)
);
create index if not exists ncp_m_issue_due on public.ncp_m_issue (due_on) where status in ('draft','returned');
create index if not exists ncp_m_issue_status on public.ncp_m_issue (status);
create index if not exists ncp_m_case_opened on public.ncp_m_case (opened_at desc);

create table if not exists public.ncp_m_event (
  id bigint generated always as identity primary key,
  issue_id uuid not null references public.ncp_m_issue(id),
  at timestamptz not null default clock_timestamp(),
  actor uuid,
  actor_name text,
  action text not null,
  old_status text,
  status text not null,
  snapshot jsonb not null,
  note text
);
create index if not exists ncp_m_event_issue on public.ncp_m_event (issue_id, at, id);

create table if not exists public.ncp_m_notice (
  key text not null,
  recipient uuid not null,
  sent_at timestamptz not null default clock_timestamp(),
  primary key (key, recipient)
);
create table if not exists public.ncp_m_settings (
  singleton boolean primary key default true check (singleton),
  enabled boolean not null default true,
  reminder_hour smallint not null default 8 check (reminder_hour between 0 and 23)
);
insert into public.ncp_m_settings default values on conflict do nothing;

create or replace function public.ncp_m_manager() returns boolean
language sql stable security definer set search_path = public as $$
  select auth.uid() is not null and coalesce(public.has_role('admin','qc_manager'),false)
$$;
create or replace function public.ncp_m_open_role() returns boolean
language sql stable security definer set search_path = public as $$
  select auth.uid() is not null and coalesce(public.has_role('admin','qc_manager','ipqc','iqc','oqc','nhan_vien_oqc'),false)
$$;
create or replace function public.ncp_m_case_edit(p_case uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select auth.uid() is not null and (ncp_m_manager() or exists (
    select 1 from ncp_m_case where id=p_case and opened_by=auth.uid()
  ))
$$;
create or replace function public.ncp_m_action_people(p_actions jsonb) returns uuid[]
language sql immutable set search_path=public as $$
  select coalesce(array_agg(distinct owner.value::uuid),'{}')
  from jsonb_each(p_actions) category
  cross join lateral jsonb_array_elements(category.value) line
  cross join lateral jsonb_array_elements_text(coalesce(line->'owners','[]')) owner
$$;
create or replace function public.ncp_m_case_visible(p_case uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select ncp_m_case_edit(p_case) or exists (
    select 1 from ncp_m_case c where c.id=p_case and (
      auth.uid()=any(c.handlers || c.responders) or exists (
        select 1 from ncp_m_issue i where i.case_id=c.id and
          auth.uid()=any(i.handlers || i.responders || ncp_m_action_people(i.actions))
      )
    )
  )
$$;
-- Internal helper for storage and issue-specific workflow checks.
create or replace function public.ncp_m_issue_access(p_issue uuid, p_access text) returns boolean
language sql stable security definer set search_path = public as $$
  select auth.uid() is not null and exists (
    select 1 from ncp_m_issue i join ncp_m_case c on c.id=i.case_id where i.id=p_issue and
      case p_access
        when 'read' then ncp_m_case_edit(c.id) or auth.uid()=any(c.handlers || c.responders || i.handlers || i.responders || ncp_m_action_people(i.actions))
        when 'attach' then i.status not in ('closed','cancelled','review') and
          (ncp_m_case_edit(c.id) or auth.uid()=any(c.handlers || c.responders || i.handlers || i.responders || ncp_m_action_people(i.actions)))
        else false
      end
  )
$$;
create or replace function public.ncp_m_file_access(p_name text, p_access text) returns boolean
language sql stable security definer set search_path = public as $$
  select case when split_part(p_name,'/',1) ~ '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$'
    then ncp_m_issue_access(split_part(p_name,'/',1)::uuid,p_access) else false end
$$;

alter table public.ncp_m_case enable row level security;
alter table public.ncp_m_issue enable row level security;
alter table public.ncp_m_event enable row level security;
alter table public.ncp_m_notice enable row level security;
alter table public.ncp_m_settings enable row level security;
drop policy if exists ncp_m_case_read on public.ncp_m_case;
create policy ncp_m_case_read on public.ncp_m_case for select to authenticated using (ncp_m_case_visible(id));
drop policy if exists ncp_m_issue_read on public.ncp_m_issue;
create policy ncp_m_issue_read on public.ncp_m_issue for select to authenticated using (ncp_m_issue_access(id,'read'));
drop policy if exists ncp_m_event_read on public.ncp_m_event;
create policy ncp_m_event_read on public.ncp_m_event for select to authenticated using (ncp_m_issue_access(issue_id,'read'));
drop policy if exists ncp_m_settings_read on public.ncp_m_settings;
create policy ncp_m_settings_read on public.ncp_m_settings for select to authenticated using (ncp_m_manager());
revoke all on public.ncp_m_case,public.ncp_m_issue,public.ncp_m_event,public.ncp_m_notice,public.ncp_m_settings from public,anon,authenticated;
grant select on public.ncp_m_case,public.ncp_m_issue,public.ncp_m_event,public.ncp_m_settings to authenticated;
revoke all on sequence public.ncp_m_number from public,anon,authenticated;

insert into storage.buckets (id,name,public,file_size_limit,allowed_mime_types)
values ('ncp-issue-evidence','ncp-issue-evidence',false,10485760,
  array['image/jpeg','image/png','image/webp','application/pdf','application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'])
on conflict (id) do nothing;
drop policy if exists ncp_m_file_read on storage.objects;
create policy ncp_m_file_read on storage.objects for select to authenticated
using (bucket_id='ncp-issue-evidence' and public.ncp_m_file_access(name,'read'));
drop policy if exists ncp_m_file_insert on storage.objects;
create policy ncp_m_file_insert on storage.objects for insert to authenticated
with check (bucket_id='ncp-issue-evidence' and public.ncp_m_file_access(name,'attach'));
-- T431: người tải lên (hoặc QC Manager/Admin) xoá được tệp khi vấn đề còn mở.
drop policy if exists ncp_m_file_delete on storage.objects;
create policy ncp_m_file_delete on storage.objects for delete to authenticated
using (bucket_id='ncp-issue-evidence' and public.ncp_m_file_access(name,'attach')
  and (owner = auth.uid() or public.ncp_m_manager()));

-- T431: bộ phận phát sinh/liên quan = TỔ (theo bp_cong_doan, T411) + Thiết bị, Đóng gói. 'QC' giữ cho dữ liệu cũ.
-- Giữ khớp hằng departments trong shared/ncp-quality.js.
create or replace function public.ncp_m_departments() returns text[]
language sql immutable set search_path = public as $$
  select array['Đúc','Bảo dưỡng khuôn','Bavia','Đánh bóng','Gia Công','Cắt viền','Đánh bóng Kẽm','Sơn',
    'IQC','IPQC','OQC','QC','Thiết bị','Đóng gói']
$$;
create or replace function public.ncp_m_people() returns table(uid uuid, code text, name text)
language sql stable security definer set search_path = public as $$
  select distinct on (u.user_id) u.user_id, coalesce(e.ma_nv,u.username,''),
    coalesce(nullif(e.ten_nhan_vien,''),nullif(u.full_name,''),u.username,'')
  from user_roles u left join master_employees e on e.user_id=u.user_id or (
    e.user_id is null and e.ma_nv=u.username and nullif(e.ma_nv,'') is not null
  )
  where auth.uid() is not null and coalesce(nullif(e.ma_nv,''),nullif(u.username,''),nullif(u.full_name,'')) is not null
  order by u.user_id,e.ma_nv nulls last
$$;
create or replace function public.ncp_m_user_list(p_value jsonb) returns uuid[]
language plpgsql stable security definer set search_path = public as $$
declare members uuid[];
begin
  if p_value is null then return '{}'; end if;
  if jsonb_typeof(p_value)<>'array' or jsonb_array_length(p_value)>100 then
    raise exception 'Danh sách người được giao không hợp lệ';
  end if;
  select coalesce(array_agg(distinct v::uuid),'{}') into members from jsonb_array_elements_text(p_value) v;
  if array_position(members,null) is not null or exists (
    select 1 from unnest(members) m where not exists (select 1 from ncp_m_people() u where u.uid=m)
  ) then raise exception 'Chọn tài khoản MES còn trong danh mục nhân sự'; end if;
  return members;
end $$;
create or replace function public.ncp_m_text_list(p_value jsonb) returns text[]
language sql immutable set search_path = public as $$
  select coalesce(array_agg(distinct btrim(x)), '{}') from jsonb_array_elements_text(coalesce(p_value,'[]')) x
  where nullif(btrim(x),'') is not null
$$;

create or replace function public.ncp_m_notify(p_issue uuid, p_recipients uuid[], p_kind text,
  p_marker text, p_type text, p_message text, p_pending boolean) returns integer
language plpgsql security definer set search_path = public as $$
declare issue ncp_m_issue; ticket ncp_m_case; inserted integer;
  notification_key text := 'ncp-m:' || p_issue || ':' || p_kind || ':' || p_marker;
begin
  select * into issue from ncp_m_issue where id=p_issue;
  select * into ticket from ncp_m_case where id=issue.case_id;
  with sent as (
    insert into ncp_m_notice (key,recipient)
      select distinct notification_key,u.user_id from user_roles u where u.user_id=any(p_recipients)
      on conflict do nothing returning recipient
  )
  insert into cv_thong_bao(nguoi_nhan,loai,noi_dung,can_xu_ly,nguon,lien_ket,khoa)
    select recipient,p_type,
      ticket.number || ' · #' || issue.ordinal || ' ' || issue.title || ' — ' || p_message,
      p_pending,'ncp','qc-manager.html?tab=ncp&ncp_case=' || ticket.id || '&ncp_issue=' || issue.id,notification_key
    from sent;
  get diagnostics inserted = row_count;
  return inserted;
end $$;

create or replace function public.ncp_m_record(p_issue uuid, p_action text, p_old_status text, p_note text default null)
returns void language sql security definer set search_path = public as $$
  insert into ncp_m_event(issue_id,actor,actor_name,action,old_status,status,snapshot,note)
    select i.id,auth.uid(),duc_ten_nguoi_hien_tai(null),p_action,p_old_status,i.status,
      to_jsonb(i) || jsonb_build_object('customer',c.customer,'source',c.source,
        'case_handlers',c.handlers,'case_responders',c.responders),p_note
    from ncp_m_issue i join ncp_m_case c on c.id=i.case_id where i.id=p_issue
$$;

create or replace function public.ncp_m_assign(p_issue uuid, p_old_handlers uuid[], p_old_responders uuid[]) returns void
language plpgsql security definer set search_path=public as $$
declare i ncp_m_issue; c ncp_m_case; handlers uuid[]; responders uuid[]; prefix text;
begin
  select * into i from ncp_m_issue where id=p_issue;
  select * into c from ncp_m_case where id=i.case_id;
  if i.status in ('closed','cancelled') then return; end if;
  handlers := c.handlers || i.handlers;
  responders := c.responders || i.responders;
  prefix := 'ncp-m:' || i.id || ':';
  update cv_thong_bao set da_xu_ly=true where left(khoa,length(prefix))=prefix and not da_xu_ly
    and ((split_part(khoa,':',3)='handling' and not (nguoi_nhan=any(handlers)))
      or (split_part(khoa,':',3)='reply' and not (nguoi_nhan=any(responders))));
  perform ncp_m_notify(i.id,array(select u from unnest(handlers) u where not u=any(p_old_handlers)),
    'handling',i.version::text,'can_duyet','Bạn được phân công xử lý.',true);
  perform ncp_m_notify(i.id,array(select u from unnest(responders) u where not u=any(p_old_responders)),
    'reply',i.version::text,'can_duyet','Bạn được phân công trả lời nguyên nhân và đối sách.',i.status in ('draft','returned'));
end $$;

create or replace function public.ncp_m_write_issue(p_case uuid,p_issue uuid,p_payload jsonb) returns uuid
language plpgsql security definer set search_path=public as $$
declare i ncp_m_issue; c ncp_m_case; saved uuid; v_categories text[]; v_related text[];
  v_products jsonb := coalesce(p_payload->'products','[]');
  v_title text := btrim(p_payload->>'title');
  department_list text[] := ncp_m_departments();
begin
  select * into c from ncp_m_case where id=p_case for update;
  if not found or not ncp_m_case_edit(p_case) then raise exception 'Không có quyền cập nhật phiếu' using errcode='42501'; end if;
  if v_title is null or length(v_title) not between 1 and 300 then raise exception 'Nhập tên vấn đề (tối đa 300 ký tự)'; end if;
  v_categories := ncp_m_text_list(p_payload->'departments');
  v_related := ncp_m_text_list(p_payload->'related_departments');
  if not (v_categories <@ department_list and v_related <@ department_list) then raise exception 'Bộ phận không hợp lệ'; end if;
  if jsonb_typeof(v_products)<>'array' or jsonb_array_length(v_products)>100 or exists (
    select 1 from jsonb_array_elements(v_products) pr where jsonb_typeof(pr)<>'object' or
      length(coalesce(pr->>'code',''))>100 or length(coalesce(pr->>'model',''))>100 or length(coalesce(pr->>'name',''))>300
  ) then raise exception 'Thông tin sản phẩm không hợp lệ'; end if;
  if p_issue is null then
    insert into ncp_m_issue (case_id,ordinal,title) values
      (p_case,coalesce((select max(ordinal) from ncp_m_issue where case_id=p_case),0)+1,v_title)
      returning id into saved;
  else
    select * into i from ncp_m_issue where id=p_issue and case_id=p_case for update;
    if not found or i.status in ('closed','cancelled') then raise exception 'Không thể sửa vấn đề đã hoàn tất hoặc đã hủy'; end if;
    if i.version is distinct from (p_payload->>'version')::integer then raise exception 'Vấn đề đã được cập nhật. Tải lại trước khi lưu.'; end if;
    saved := i.id;
  end if;
  update ncp_m_issue set
    title=v_title, description=nullif(btrim(p_payload->>'description'),''),
    products=v_products, departments=v_categories, related_departments=v_related, lots=ncp_m_text_list(p_payload->'lots'),
    suspect_qty=nullif(p_payload->>'suspect_qty','')::numeric, reference_ng_qty=nullif(p_payload->>'reference_ng_qty','')::numeric,
    isolation_location=nullif(btrim(p_payload->>'isolation_location'),''),
    isolation_case=nullif(btrim(p_payload->>'isolation_case'),''), due_on=nullif(p_payload->>'due_on','')::date,
    note=nullif(btrim(p_payload->>'note'),''),
    handlers=ncp_m_user_list(p_payload->'handlers'), responders=ncp_m_user_list(p_payload->'responders'),
    version=case when p_issue is null then 1 else version+1 end
    where id=saved;
  if p_issue is null then
    perform ncp_m_record(saved,'opened',null);
    perform ncp_m_assign(saved,'{}','{}');
  else
    perform ncp_m_record(saved,'edited',i.status);
    if i.due_on is distinct from nullif(p_payload->>'due_on','')::date then
      perform cv_pd_xong('ncp-m:' || saved || ':reply:reminder:',true);
    end if;
    perform ncp_m_assign(saved,c.handlers || i.handlers,c.responders || i.responders);
    perform ncp_m_notify(saved,c.handlers || i.handlers || c.responders || i.responders,
      'updated',(i.version+1)::text,'da_duyet','Thông tin vấn đề được cập nhật.',false);
  end if;
  return saved;
end $$;

create or replace function public.ncp_m_create(p_request uuid,p_case jsonb,p_issues jsonb) returns uuid
language plpgsql security definer set search_path=public as $$
declare new_case uuid; issue jsonb; existing ncp_m_case;
begin
  if not ncp_m_open_role() then raise exception 'Không có quyền mở phiếu' using errcode='42501'; end if;
  if p_request is null then raise exception 'Thiếu mã yêu cầu lưu phiếu'; end if;
  perform pg_advisory_xact_lock(hashtext(p_request::text));
  select * into existing from ncp_m_case where request_id=p_request;
  if found then
    if existing.opened_by is distinct from auth.uid() then raise exception 'Mã yêu cầu đã được dùng' using errcode='42501'; end if;
    return existing.id;
  end if;
  if jsonb_typeof(p_issues) is distinct from 'array' or jsonb_array_length(p_issues) not between 1 and 100 then
    raise exception 'Phiếu cần từ 1 đến 100 vấn đề';
  end if;
  insert into ncp_m_case(request_id,customer,source,reference,note,opened_by,opened_name,handlers,responders)
  values (p_request,nullif(btrim(p_case->>'customer'),''),p_case->>'source',
    nullif(btrim(p_case->>'reference'),''),nullif(btrim(p_case->>'note'),''),
    auth.uid(),coalesce(duc_ten_nguoi_hien_tai(null),auth.uid()::text),
    ncp_m_user_list(p_case->'handlers'),ncp_m_user_list(p_case->'responders')) returning id into new_case;
  for issue in select value from jsonb_array_elements(p_issues) loop
    perform ncp_m_write_issue(new_case,null,issue);
  end loop;
  return new_case;
end $$;

create or replace function public.ncp_m_update_case(p_case uuid,p_payload jsonb) returns uuid
language plpgsql security definer set search_path=public as $$
declare previous ncp_m_case; i ncp_m_issue;
begin
  if not ncp_m_case_edit(p_case) then raise exception 'Không có quyền cập nhật phiếu' using errcode='42501'; end if;
  select * into previous from ncp_m_case where id=p_case for update;
  if not found then raise exception 'Không tìm thấy phiếu'; end if;
  if previous.version is distinct from (p_payload->>'version')::integer then
    raise exception 'Phiếu đã được cập nhật. Tải lại trước khi lưu.';
  end if;
  update ncp_m_case set customer=nullif(btrim(p_payload->>'customer'),''),
    source=p_payload->>'source',reference=nullif(btrim(p_payload->>'reference'),''),
    note=nullif(btrim(p_payload->>'note'),''),handlers=ncp_m_user_list(p_payload->'handlers'),
    responders=ncp_m_user_list(p_payload->'responders'),version=version+1 where id=p_case;
  for i in select * from ncp_m_issue where case_id=p_case order by ordinal for update loop
    update ncp_m_issue set version=version+1 where id=i.id;
    perform ncp_m_record(i.id,'case_updated',i.status);
    perform ncp_m_assign(i.id,previous.handlers || i.handlers,previous.responders || i.responders);
  end loop;
  return p_case;
end $$;

create or replace function public.ncp_m_work(p_issue uuid,p_version integer,p_action text,p_payload jsonb default '{}')
returns integer language plpgsql security definer set search_path=public as $$
declare i ncp_m_issue; c ncp_m_case; target text; prefix text; entry jsonb; v_note text:=nullif(btrim(p_payload->>'note'),'');
  v_actions jsonb; v_occurrence text; v_escape text; reply boolean; handle boolean; manager boolean;
begin
  select * into i from ncp_m_issue where id=p_issue;
  if not found then raise exception 'Không tìm thấy vấn đề'; end if;
  select * into c from ncp_m_case where id=i.case_id for update;
  select * into i from ncp_m_issue where id=p_issue for update;
  if not ncp_m_issue_access(i.id,'read') then raise exception 'Không có quyền truy cập' using errcode='42501'; end if;
  if p_version is distinct from i.version then raise exception 'Vấn đề đã được cập nhật. Tải lại trước khi lưu.'; end if;
  manager := ncp_m_manager();
  reply := ncp_m_case_edit(c.id) or coalesce(auth.uid()=any(c.responders || i.responders),false);
  handle := ncp_m_case_edit(c.id) or coalesce(auth.uid()=any(c.handlers || i.handlers),false);
  prefix := 'ncp-m:' || i.id || ':';
  target := i.status;
  if p_action in ('draft','submit') and reply and i.status in ('draft','returned') then
    v_actions := coalesce(p_payload->'actions','{}');
    if jsonb_typeof(v_actions)<>'object' or exists (
      select 1 from jsonb_each(v_actions) x where x.key not in ('ps_tam_thoi','ps_lau_dai','lx_tam_thoi','lx_lau_dai')
        or jsonb_typeof(x.value)<>'array'
    ) then raise exception 'Nội dung đối sách không hợp lệ'; end if;
    for entry in select line.value from jsonb_each(v_actions) category
      cross join lateral jsonb_array_elements(category.value) as line(value)
    loop
      if jsonb_typeof(entry)<>'object' then raise exception 'Dòng đối sách không hợp lệ'; end if;
      perform ncp_m_user_list(entry->'owners');
      perform nullif(entry->>'due_on','')::date;
    end loop;
    v_occurrence := nullif(btrim(p_payload->>'root_occurrence'),'');
    v_escape := nullif(btrim(p_payload->>'root_escape'),'');
    if p_action='submit' then
      if not exists (select 1 from jsonb_each(v_actions) x cross join lateral jsonb_array_elements(x.value) line
        where nullif(btrim(line->>'content'),'') is not null) then
        raise exception 'Cần ít nhất một đối sách có nội dung trước khi gửi duyệt';
      end if;
      target := 'review';
    end if;
    update ncp_m_issue set root_occurrence=v_occurrence,root_escape=v_escape,actions=v_actions,
      submitted_at=case when p_action='submit' then clock_timestamp() else submitted_at end where id=i.id;
  elsif p_action in ('approve','return') and manager and i.status='review' then
    target := case when p_action='approve' then 'approved' else 'returned' end;
    if p_action='return' and v_note is null then raise exception 'Nhập lý do trả lại'; end if;
    update ncp_m_issue set review_note=v_note where id=i.id;
  elsif p_action='start' and handle and i.status='approved' then
    target := 'implementing';
  elsif p_action='close' and handle and i.status in ('approved','implementing') then
    if v_note is null then raise exception 'Nhập kết quả thực hiện đối sách và xử lý hàng cách ly nếu có'; end if;
    if i.suspect_qty>0 and i.isolation_location is not null and i.isolation_case is null then
      raise exception 'Liên kết phiếu cách ly thực tế trước khi hoàn thành vấn đề';
    end if;
    if i.isolation_case is not null and not exists (select 1 from duc_ncp where id_ncp=i.isolation_case and trang_thai='dong') then
      raise exception 'Cần hoàn thành lọc, sửa hoặc duyệt phế ở phiếu cách ly liên kết trước';
    end if;
    target := 'closed';
    update ncp_m_issue set completion_note=v_note,closed_at=clock_timestamp() where id=i.id;
  elsif p_action='cancel' and manager and i.status not in ('closed','cancelled') then
    if v_note is null then raise exception 'Nhập lý do hủy'; end if;
    target := 'cancelled';
  elsif p_action in ('reopen','request_update') and manager and i.status in ('review','approved','implementing','closed','cancelled','returned','draft') then
    if v_note is null then raise exception 'Nhập lý do yêu cầu bổ sung'; end if;
    target := 'returned';
    update ncp_m_issue set closed_at=null,review_note=v_note where id=i.id;
  else
    raise exception 'Không có quyền hoặc trạng thái không còn phù hợp' using errcode='42501';
  end if;
  update ncp_m_issue set status=target,version=version+1 where id=i.id;
  perform ncp_m_record(i.id,p_action,i.status,v_note);

  if p_action<>'draft' then
    perform cv_pd_xong(prefix || 'review:',true);
    if target='review' then
      perform cv_pd_xong(prefix || 'reply:',true);
      perform ncp_m_notify(i.id,cv_pd_ds_role(array['qc_manager','admin']),'review',(i.version+1)::text,
        'can_duyet','Đang chờ duyệt nguyên nhân và đối sách.',true);
    elsif target='returned' then
      perform cv_pd_xong(prefix || 'reply:',true);
      perform cv_pd_xong(prefix || 'implement:',true);
      perform ncp_m_notify(i.id,c.responders || i.responders || array[c.opened_by],'reply',(i.version+1)::text,
        'tu_choi_duyet','Cần bổ sung hoặc sửa đối sách: ' || v_note,true);
    elsif target='approved' then
      perform ncp_m_notify(i.id,c.responders || i.responders || array[c.opened_by],'approved',(i.version+1)::text,
        'da_duyet','Nguyên nhân và đối sách đã được duyệt.',false);
      perform ncp_m_notify(i.id,c.handlers || i.handlers || ncp_m_action_people(i.actions) || array[c.opened_by],'implement',(i.version+1)::text,
        'can_duyet','Đối sách đã duyệt và cần được thực hiện.',true);
    elsif target in ('closed','cancelled') then
      perform cv_pd_xong(prefix,true);
    end if;
  end if;
  return i.version+1;
end $$;

create or replace function public.ncp_m_remind() returns integer
language plpgsql security definer set search_path=public as $$
declare setting ncp_m_settings; r record; local_now timestamp:=now() at time zone 'Asia/Ho_Chi_Minh';
  days_left integer; total integer:=0; prefix text; token text;
begin
  if not pg_try_advisory_xact_lock(hashtext('ncp_m_remind')) then return 0; end if;
  select * into setting from ncp_m_settings where singleton;
  if not setting.enabled or extract(hour from local_now)::integer<>setting.reminder_hour then return 0; end if;
  for r in select i.*, c.responders as overall_responders, c.handlers as overall_handlers,c.opened_by
    from ncp_m_issue i join ncp_m_case c on c.id=i.case_id
    where (i.status in ('draft','returned') and i.due_on<=local_now::date+3)
      or i.status in ('approved','implementing') for update of i skip locked loop
    if r.status in ('approved','implementing') then
      prefix := 'ncp-m:' || r.id || ':implement:reminder:';
      token := local_now::date::text;
      perform ncp_dong_chuong_cu(prefix,prefix || token);
      total := total+ncp_m_notify(r.id,r.handlers || r.overall_handlers || ncp_m_action_people(r.actions) || array[r.opened_by],
        'implement','reminder:' || token,'can_duyet','Đối sách đã duyệt còn chờ thực hiện.',true);
    else
      days_left := r.due_on-local_now::date;
      if days_left not in (0,1,3) and days_left>=0 then continue; end if;
      prefix := 'ncp-m:' || r.id || ':reply:reminder:';
      token := r.due_on::text || ':' || local_now::date::text;
      perform ncp_dong_chuong_cu(prefix,prefix || token);
      total := total+ncp_m_notify(r.id,r.responders || r.overall_responders || array[r.opened_by],
        'reply','reminder:' || token,'nhac_han',case
          when days_left<0 then 'Quá hạn trả lời đối sách ' || (-days_left) || ' ngày.'
          when days_left=0 then 'Hôm nay đến hạn trả lời đối sách.'
          else 'Còn ' || days_left || ' ngày đến hạn trả lời đối sách.' end,true);
    end if;
  end loop;
  return total;
end $$;
create or replace function public.ncp_m_save_settings(p_enabled boolean,p_hour integer) returns void
language plpgsql security definer set search_path=public as $$
begin
  if not ncp_m_manager() then raise exception 'Chỉ QC Manager hoặc Admin được cấu hình' using errcode='42501'; end if;
  update ncp_m_settings set enabled=p_enabled,reminder_hour=p_hour where singleton;
end $$;

revoke all on function public.ncp_m_manager(),public.ncp_m_open_role(),
  public.ncp_m_case_edit(uuid),public.ncp_m_case_visible(uuid),public.ncp_m_issue_access(uuid,text),public.ncp_m_action_people(jsonb),
  public.ncp_m_file_access(text,text),public.ncp_m_people(),public.ncp_m_user_list(jsonb),public.ncp_m_text_list(jsonb),
  public.ncp_m_notify(uuid,uuid[],text,text,text,text,boolean),public.ncp_m_record(uuid,text,text,text),
  public.ncp_m_assign(uuid,uuid[],uuid[]),public.ncp_m_write_issue(uuid,uuid,jsonb),public.ncp_m_create(uuid,jsonb,jsonb),
  public.ncp_m_update_case(uuid,jsonb),public.ncp_m_work(uuid,integer,text,jsonb),public.ncp_m_remind(),
  public.ncp_m_save_settings(boolean,integer),public.ncp_m_departments() from public,anon,authenticated;
grant execute on function public.ncp_m_manager(),public.ncp_m_open_role(),public.ncp_m_case_edit(uuid),
  public.ncp_m_case_visible(uuid),public.ncp_m_issue_access(uuid,text),public.ncp_m_file_access(text,text),public.ncp_m_people(),
  public.ncp_m_write_issue(uuid,uuid,jsonb),public.ncp_m_create(uuid,jsonb,jsonb),public.ncp_m_update_case(uuid,jsonb),
  public.ncp_m_work(uuid,integer,text,jsonb),public.ncp_m_save_settings(boolean,integer) to authenticated;

-- T431: chạy đầu mỗi giờ (hàm tự bỏ qua ngoài giờ nhắc) thay vì 10 phút/lần.
select cron.unschedule(jobid) from cron.job where jobname='ncp_m_nhac_han';
select cron.schedule('ncp_m_nhac_han','0 * * * *','select public.ncp_m_remind();');
commit;
