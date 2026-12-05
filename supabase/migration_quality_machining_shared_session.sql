begin;
set local lock_timeout = '5s';

alter table public.ipqc_gc_inspection
  add column if not exists draft_version integer not null default 0,
  add column if not exists draft_data jsonb not null default '{}'::jsonb,
  add column if not exists standard_snapshot jsonb,
  add column if not exists appearance_checks jsonb,
  add column if not exists recurrence jsonb;

create table if not exists public.ipqc_gc_session_history (
  id bigint generated always as identity primary key,
  session_id uuid not null references public.ipqc_gc_inspection(id),
  actor_id uuid not null,
  actor_name text not null,
  at timestamptz not null default clock_timestamp(),
  action text not null check (action in ('start','save','finish')),
  before_data jsonb,
  after_data jsonb not null
);
create index if not exists ipqc_gc_session_history_session on public.ipqc_gc_session_history(session_id,id desc);
alter table public.ipqc_gc_session_history enable row level security;
revoke all on public.ipqc_gc_session_history from public, anon, authenticated;
grant select on public.ipqc_gc_session_history to authenticated;

create or replace function public.ipqc_gc_active_account() returns boolean
language sql stable security definer set search_path=public as $$
  select exists (select 1 from auth.users a join public.user_roles u on u.user_id=a.id
    where a.id=auth.uid() and a.deleted_at is null and (a.banned_until is null or a.banned_until<=now()));
$$;
revoke all on function public.ipqc_gc_active_account() from public,anon;
grant execute on function public.ipqc_gc_active_account() to authenticated;
-- T454 (review): chỉ vai trò QC được bắt đầu / lưu / kết thúc lần kiểm; mọi tài khoản vẫn được xem.
create or replace function public.ipqc_gc_can_inspect() returns boolean
language sql stable security definer set search_path=public as $$
  select public.ipqc_gc_active_account() and public.has_role('admin','qc_manager','giam_doc_sx','ipqc');
$$;
revoke all on function public.ipqc_gc_can_inspect() from public,anon;
grant execute on function public.ipqc_gc_can_inspect() to authenticated;
drop policy if exists ipqc_gc_session_history_read on public.ipqc_gc_session_history;
create policy ipqc_gc_session_history_read on public.ipqc_gc_session_history
  for select to authenticated using (public.ipqc_gc_active_account());
alter policy ipqc_gc_inspection_read on public.ipqc_gc_inspection using (completed_at is not null or public.ipqc_gc_active_account());

create or replace function public.ipqc_gc_open_access(p_id text) returns boolean
language sql stable security definer set search_path=public as $$
  select ipqc_gc_active_account() and exists(select 1 from ipqc_gc_inspection
    where id::text=p_id and completed_at is null);
$$;
revoke all on function public.ipqc_gc_open_access(text) from public,anon;
grant execute on function public.ipqc_gc_open_access(text) to authenticated;

alter policy ipqc_gc_evidence_write on storage.objects with check (
  bucket_id='ipqc-machining-evidence' and public.ipqc_gc_can_inspect()
    and public.ipqc_gc_open_access((storage.foldername(name))[1])
    and split_part(name,'/',3)=''
    and storage.extension(name) in ('jpeg','jpg','png','webp','heic','heif')
);
alter policy ipqc_gc_evidence_read on storage.objects using (
  bucket_id='ipqc-machining-evidence' and (public.ipqc_gc_open_access(split_part(name,'/',1)) or exists (
    select 1 from public.ipqc_gc_inspection s where s.completed_at is not null and storage.objects.name=any(s.evidence)
  ))
);

create or replace function public.ipqc_gc_session_event(p_id uuid, p_action text, p_before jsonb, p_after jsonb)
returns void language sql security definer set search_path=public as $$
  insert into ipqc_gc_session_history(session_id,actor_id,actor_name,action,before_data,after_data)
  select p_id,user_id,coalesce(nullif(full_name,''),username,user_id::text),p_action,p_before,p_after
  from user_roles where user_id=auth.uid();
$$;
revoke all on function public.ipqc_gc_session_event(uuid,text,jsonb,jsonb) from public,anon,authenticated;

create or replace function public.ipqc_gc_open_sessions()
returns table(id uuid,ma_may text,ma_sp text,buoc integer,started_at timestamptz)
language sql stable security definer set search_path=public as $$
  select i.id,i.ma_may,i.ma_sp,i.buoc,i.started_at from ipqc_gc_inspection i where ipqc_gc_active_account() and i.completed_at is null
  order by i.started_at desc;
$$;

create or replace function public.ipqc_gc_session_standard(p_id uuid) returns jsonb
language plpgsql stable security definer set search_path=public as $$
declare i ipqc_gc_inspection%rowtype;
begin
  if not ipqc_gc_open_access(p_id::text) then raise exception 'Không thể mở lần kiểm này' using errcode='42501'; end if;
  select * into strict i from ipqc_gc_inspection where id=p_id;
  return coalesce(i.standard_snapshot,ipqc_gc_station_standard(i.ma_sp,i.ngay_kiem,i.buoc));
end $$;

create or replace function public.ipqc_gc_preview_standard(p_model text,p_day date,p_op integer) returns jsonb
language plpgsql stable security definer set search_path=public as $$
begin
  if not ipqc_gc_active_account() then raise exception 'Cần tài khoản MES đang hoạt động' using errcode='42501'; end if;
  return ipqc_gc_station_standard(p_model,p_day,p_op);
end $$;
revoke all on function public.ipqc_gc_preview_standard(text,date,integer) from public,anon;
grant execute on function public.ipqc_gc_preview_standard(text,date,integer) to authenticated;

-- The session revision provides compare-and-swap, including deletion of individual values.
create or replace function public.ipqc_gc_save_draft(p_id uuid,p_version integer,p_draft jsonb) returns integer
language plpgsql security definer set search_path=public as $$
declare i ipqc_gc_inspection%rowtype;
begin
  if not ipqc_gc_can_inspect() then raise exception 'Chỉ IPQC / Trưởng phòng QC được ghi kết quả kiểm' using errcode='42501'; end if;
  if jsonb_typeof(p_draft) is distinct from 'object' or octet_length(p_draft::text)>1000000 then
    raise exception 'Dữ liệu nháp không hợp lệ';
  end if;
  select * into i from ipqc_gc_inspection where id=p_id and completed_at is null for update;
  if not found then raise exception 'Lần kiểm đã hoàn thành hoặc không còn tồn tại.'; end if;
  if i.draft_version is distinct from p_version then
    if i.draft_data=p_draft then return i.draft_version; end if;
    raise exception 'Phiên vừa được người khác cập nhật. Tải lại để đối chiếu.' using errcode='40001';
  end if;
  if i.draft_data=p_draft then return i.draft_version; end if;
  update ipqc_gc_inspection set draft_data=p_draft,draft_version=i.draft_version+1 where id=p_id;
  perform ipqc_gc_session_event(p_id,'save',i.draft_data,p_draft);
  return i.draft_version+1;
end $$;
revoke all on function public.ipqc_gc_save_draft(uuid,integer,jsonb) from public,anon;
grant execute on function public.ipqc_gc_save_draft(uuid,integer,jsonb) to authenticated;

create or replace function public.ipqc_gc_quality_stop(p_type text) returns boolean
language sql immutable set search_path=public as $$
  select upper(left(btrim(coalesce(p_type,'')),2)) in ('B1','F1');
$$;
revoke all on function public.ipqc_gc_quality_stop(text) from public,anon,authenticated;

-- Count production windows from actual tags, excluding overlapping downtime once.
create or replace function public.ipqc_gc_eligible_time(p_may text,p_model text,p_from timestamptz,p_to timestamptz)
returns interval language sql stable set search_path=public as $$
  with active as (
    select range_agg(tstzrange(greatest(t.bat_dau,p_from),least(coalesce(t.xong_luc,p_to),p_to),'[)')) spans
    from gc_tem_buoc t
    where (t.ma_may=p_may or p_may=any(t.dc_may)) and t.ma_sp=p_model and t.bo_luc is null
      and least(coalesce(t.xong_luc,p_to),p_to)>greatest(t.bat_dau,p_from)
  ), stopped as (
    select range_agg(tstzrange(greatest(s.gio_phat_sinh,p_from),least(coalesce(s.gio_tro_lai,p_to),p_to),'[)')) spans
    from gc_su_co s where s.ma_may=p_may and s.huy_luc is null
      and least(coalesce(s.gio_tro_lai,p_to),p_to)>greatest(s.gio_phat_sinh,p_from)
  )
  select coalesce(sum(upper(r)-lower(r)),interval '0')
    from active a,stopped s,lateral unnest(a.spans-coalesce(s.spans,'{}'::tstzmultirange)) r;
$$;
revoke all on function public.ipqc_gc_eligible_time(text,text,timestamptz,timestamptz) from public,anon,authenticated;

CREATE OR REPLACE FUNCTION public.ipqc_gc_queue_v2()
 RETURNS TABLE(id_tram text, ngay date, ca text, ma_may text, ma_sp text, buoc integer, due_at timestamp with time zone, deadline_at timestamp with time zone, started_at timestamp with time zone, session_id uuid, nguoi_kiem text, cua_toi boolean, trang_thai text, ten_loai_may text, op_options integer[], op_source text, last_id uuid, last_at timestamp with time zone, last_result text, check_type text, incident_id bigint, incident_at timestamp with time zone, incident_report text, ngoai_ke_hoach boolean)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  with local_day as (select (now() at time zone 'Asia/Ho_Chi_Minh')::date as today),
  shifts as (
    select day.ngay,sc.ca,k.tu,k.den from local_day
    cross join lateral (values(today),(today-1)) day(ngay)
    cross join (values('Ca ngày'),('Ca đêm'),('Ca 1'),('Ca 2')) sc(ca)
    cross join lateral gc_khung_ca(day.ngay,sc.ca) k
    where now()>=k.tu and now()<k.den and not gc_ca_da_ket(day.ngay,sc.ca)
  ), station as (
    select distinct on (t.ten_tram) t.id_tram,t.ngay,t.ca,t.ten_tram,t.ma_sp,t.kh_ca,s.tu,s.den
    from cd_tram_hien_tai t join shifts s on (t.ngay,t.ca)=(s.ngay,s.ca)
    where t.cong_doan='Gia Công' and nullif(btrim(t.ma_sp),'') is not null
    order by t.ten_tram,t.last_updated_at desc,t.id_tram
  ), live_tag as (
    select distinct on (machine.ma_may) machine.ma_may,t.id_tram,t.ma_sp,t.bat_dau
    from gc_tem_buoc t
    cross join lateral unnest(case when cardinality(t.dc_may)>0 then t.dc_may else array[t.ma_may] end) machine(ma_may)
    left join station s on s.ten_tram=machine.ma_may
    where t.xong_luc is null and t.bo_luc is null and nullif(btrim(t.ma_sp),'') is not null
    order by machine.ma_may,coalesce(t.ma_sp=s.ma_sp,false) desc,t.bat_dau desc,t.id desc
  ), active as (
    select coalesce(case when s.ma_sp=coalesce(sc.ma_sp,tag.ma_sp,s.ma_sp) then s.id_tram end,
        sc.id_tram,tag.id_tram,'su-co:'||sc.id::text) as id_tram,
      coalesce(s.ngay,shift.ngay,sc.ngay,origin.ngay) as ngay,
      coalesce(s.ca,shift.ca,sc.ca,origin.ca) as ca,
      m.ma_may,coalesce(nullif(sc.ma_sp,''),tag.ma_sp,s.ma_sp,origin.ma_sp) as ma_sp,
      coalesce(s.den,shift.den,k.den) as deadline_at,coalesce(s.tu,shift.tu,k.tu) as tu,
      case when sc.id is not null and ipqc_gc_quality_stop(sc.loai_su_co) then 'cho_qc' when sc.id is not null then 'dung' when tag.id_tram is not null then 'chay' else 'cho_hang' end as trang_thai,
      sc.id as waiting_incident,sc.gio_phat_sinh as waiting_since,sc.van_de as waiting_report,
      m.loai_may as machine_type,gc_loai_may(m.ma_may) as routing_type,
      not coalesce(s.ma_sp=coalesce(nullif(sc.ma_sp,''),tag.ma_sp,s.ma_sp,origin.ma_sp) and s.kh_ca>0,false) as ngoai_ke_hoach
    from master_machines m
    left join station s on s.ten_tram=m.ma_may
    left join live_tag tag on tag.ma_may=m.ma_may
    left join lateral (select x.* from gc_su_co x where x.ma_may=m.ma_may and x.huy_luc is null and x.gio_tro_lai is null
      order by x.gio_phat_sinh desc,x.id desc limit 1) sc on true
    left join cd_tram_hien_tai origin on origin.id_tram=coalesce(sc.id_tram,tag.id_tram)
    left join lateral (select * from shifts sh order by (sh.ca in ('Ca ngày','Ca đêm')) desc,sh.tu desc limit 1) shift on true
    left join lateral gc_khung_ca(coalesce(sc.ngay,origin.ngay),coalesce(sc.ca,origin.ca)) k on true
    where ipqc_gc_active_account() and m.bo_phan='Gia công - Sơn'
      and (s.id_tram is not null or tag.id_tram is not null or sc.id is not null)
      and coalesce(nullif(sc.ma_sp,''),tag.ma_sp,s.ma_sp,origin.ma_sp) is not null
  ), routing as (
    select a.*, route.ops, open_tag.ops as active_ops, recent.buoc as recent_op, open_tag.first_at,
      case when cardinality(open_tag.ops)=1 then open_tag.ops[1]
        when cardinality(open_tag.ops)=0 then coalesce(recent.buoc,
          case when cardinality(route.ops)=1 then route.ops[1] end) end as actual_op
    from active a
    cross join lateral (
      select coalesce(array_agg(r.ordinal order by r.ordinal),'{}') ops from (
        select may_duoc_chay,row_number() over(
            order by nullif(regexp_replace(buoc,'\D','','g'),'')::bigint nulls last,buoc)::integer ordinal
        from master_sp_quy_trinh where ma_sp=a.ma_sp and cong_doan='Gia Công'
      ) r where coalesce(cardinality(r.may_duoc_chay),0)=0 or a.ma_may=any(r.may_duoc_chay)
    ) route
    cross join lateral (
      select coalesce(array_agg(distinct k.op) filter(where k.op>0),'{}') ops,min(k.bat_dau) first_at
      from (
        select case when a.ma_may=any(t.dc_may)
          then t.buoc-cardinality(t.dc_may)+array_position(t.dc_may,a.ma_may) else t.buoc end as op,t.bat_dau
        from gc_tem_buoc t where (t.ma_may=a.ma_may or a.ma_may=any(t.dc_may))
          and t.ma_sp=a.ma_sp and t.xong_luc is null and t.bo_luc is null
      ) k
    ) open_tag
    left join lateral (
      select t.buoc from gc_tem_buoc t
      where (t.id_tram_xong=a.id_tram or t.id_tram=a.id_tram)
        and t.ma_may=a.ma_may and t.ma_sp=a.ma_sp and t.bo_luc is null and t.xong_luc>=a.tu
      order by t.xong_luc desc,t.id desc limit 1
    ) recent on true
  ), slots as (
    select r.*, o.id open_id,o.started_at opened_at,o.due_at open_due,o.nguoi_kiem checked_by,
      o.nguoi_kiem_uid checker_uid,o.loai_kiem open_kind,o.buoc open_op,
      last.id done_id,last.completed_at last_time,last.ket_qua done_result,
      last.ket_qua='OK' and last.id_su_co_nguon=r.waiting_incident as qc_confirmed,
      sc.id sc_id,sc.gio_tro_lai sc_at,sc.van_de sc_note
    from routing r
    left join lateral (select * from ipqc_gc_inspection x where x.id_tram=r.id_tram and x.ma_sp=r.ma_sp
      and (x.buoc is not distinct from r.actual_op or r.actual_op is null) and x.completed_at is null
      order by x.started_at desc limit 1) o on true
    left join lateral (select * from ipqc_gc_inspection x where x.id_tram=r.id_tram and x.ma_sp=r.ma_sp
      and x.buoc is not distinct from r.actual_op and x.completed_at is not null
      order by x.completed_at desc limit 1) last on true
    left join lateral (select s.id,s.gio_tro_lai,s.van_de from gc_su_co s
      where s.id_tram=r.id_tram and s.ma_sp=r.ma_sp and s.huy_luc is null
        and ipqc_gc_quality_stop(s.loai_su_co)
        and not exists(select 1 from ipqc_gc_inspection checked where checked.id_su_co_nguon=s.id and checked.ket_qua='OK')
        and s.gio_tro_lai>greatest(coalesce(last.completed_at,r.tu),r.tu)
        and s.gio_tro_lai<=now()
      order by s.gio_tro_lai desc,s.id desc limit 1) sc on true
  )
  select s.id_tram,s.ngay,s.ca,s.ma_may,s.ma_sp,coalesce(s.open_op,s.actual_op),
    case when s.trang_thai in ('dung','cho_hang') then null
      when s.opened_at is not null then s.open_due
      when s.trang_thai='cho_qc' and s.qc_confirmed then null
      when s.trang_thai='cho_qc' then s.waiting_since
      when s.sc_id is not null then s.sc_at
      else now()+interval '120 minutes'-ipqc_gc_eligible_time(s.ma_may,s.ma_sp,greatest(coalesce(s.last_time,s.tu),s.tu),now()) end,
    s.deadline_at,s.opened_at,s.open_id,s.checked_by,s.checker_uid=auth.uid(),
    case when s.trang_thai='cho_qc' and s.qc_confirmed then 'qc_xong' else s.trang_thai end,
    s.machine_type,
    case when cardinality(s.active_ops)>1 then s.active_ops else s.ops end,
    case when s.open_id is not null then 'session' when cardinality(s.active_ops)=1 then 'tag'
      when cardinality(s.active_ops)=0 and s.recent_op is not null then 'completed_tag'
      when s.actual_op is not null then 'routing' else null end,
    s.done_id,s.last_time,s.done_result,
    coalesce(s.open_kind,case when s.trang_thai='cho_qc' or s.sc_id is not null then 'sau_su_co' else 'dinh_ky' end),
    case when s.trang_thai='cho_qc' then s.waiting_incident else s.sc_id end,
    case when s.trang_thai='cho_qc' then s.waiting_since else s.sc_at end,
    case when s.trang_thai='cho_qc' then s.waiting_report else s.sc_note end,s.ngoai_ke_hoach
  from slots s order by s.ma_may;
$function$
;

CREATE OR REPLACE FUNCTION public.ipqc_gc_start(p_tram text, p_model text, p_operation integer, p_due timestamp with time zone, p_kind text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare d record; existing ipqc_gc_inspection%rowtype; result uuid; person text; s jsonb; stamp timestamptz:=clock_timestamp();
begin
  if not ipqc_gc_can_inspect() then
    raise exception 'Không có quyền bắt đầu kiểm tra' using errcode='42501';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('ipqc-gc-station:'||p_tram,0));
  select * into d from ipqc_gc_queue() q where q.id_tram=p_tram and q.ma_sp=p_model;
  if not found then raise exception 'Thông tin máy đã thay đổi. Hãy tải lại.'; end if;
  perform pg_advisory_xact_lock(hashtextextended('ipqc-gc-machine:'||d.ma_may,0));
  select * into existing from ipqc_gc_inspection i where i.ma_may=d.ma_may and i.completed_at is null
    order by i.started_at desc limit 1;
  if found then
    if existing.ma_sp=d.ma_sp and existing.buoc is not distinct from p_operation then return existing.id; end if;
    raise exception 'Máy có phiên kiểm đang mở. Tiếp tục phiên đó trước khi tạo lần kiểm mới.';
  end if;
  if d.trang_thai in ('dung','cho_hang','qc_xong') then raise exception 'Máy đang dừng. Kiểm tra lại sau khi sản xuất xác nhận chạy lại.'; end if;
  if d.buoc is not null and d.buoc is distinct from p_operation
    or (d.buoc is null and cardinality(d.op_options)>0 and not coalesce(p_operation=any(d.op_options),false))
    or (d.buoc is null and cardinality(d.op_options)=0 and p_operation is not null) then
    raise exception 'Chọn đúng công đoạn của máy theo tem hoặc quy trình sản xuất.';
  end if;
  if p_kind is null or p_kind not in ('dinh_ky','sau_su_co','sau_thay_doi')
    or (d.incident_id is not null and p_kind<>'sau_su_co')
    or (d.incident_id is null and p_kind='sau_su_co') then
    raise exception 'Loại kiểm tra không còn phù hợp. Hãy tải lại danh sách.';
  end if;
  select coalesce(nullif(full_name,''),username,user_id::text) into strict person from user_roles where user_id=auth.uid();
  s:=ipqc_gc_station_standard(d.ma_sp,(stamp at time zone 'Asia/Ho_Chi_Minh')::date,p_operation);
  if s->>'status' not in ('ok','none') then raise exception '%',s->>'message'; end if;
  insert into ipqc_gc_inspection(id_tram,ngay,ngay_kiem,ca,ma_may,ma_sp,buoc,due_at,started_at,nguoi_kiem_uid,nguoi_kiem,loai_kiem,id_su_co_nguon,standard_snapshot)
  values(d.id_tram,d.ngay,(stamp at time zone 'Asia/Ho_Chi_Minh')::date,d.ca,d.ma_may,d.ma_sp,p_operation,d.due_at,
    stamp,auth.uid(),person,p_kind,d.incident_id,s) returning id into result;
  perform ipqc_gc_session_event(result,'start',null,jsonb_build_object('may',d.ma_may,'model',d.ma_sp,'op',p_operation,'loai',p_kind));
  return result;
end;
$function$
;

-- Read only the matching machine / model / operation and its recorded results.
create or replace function public.ipqc_gc_ng_history(p_may text,p_model text,p_op integer) returns jsonb
language sql stable security definer set search_path=public as $$
  select coalesce(jsonb_agg(to_jsonb(x) order by x.completed_at desc),'[]')
  from (
    select h.id,h.ma_may,h.ma_sp,h.cong_doan,h.completed_at,h.defect_codes,h.evidence,h.ghi_chu,
      h.id_su_co,h.xu_ly,s.noi_dung_xu_ly,s.gio_tro_lai,detail.points
    from ipqc_gc_history h
    left join gc_su_co s on s.id=h.id_su_co
    left join lateral (
      select coalesce(jsonb_agg(jsonb_build_object('no',k.muc_no,'label',coalesce(m->>'no_hien_thi',k.muc_no::text),
        'item',m->>'hang_muc','mau',k.mau,'cvt',k.ma_cvt,'value',k.gia_tri,'unit',m->>'don_vi') order by k.muc_no,k.mau),'[]') points
      from ipqc_gc_kq k join ipqc_gc_lan l on l.id=k.id_lan
      left join lateral jsonb_array_elements(l.tieu_chuan->'muc') m on m->>'muc_no'=k.muc_no::text
      where k.id_lan=h.id_lan and k.dat=false
    ) detail on true
    where ipqc_gc_active_account() and h.ma_may=p_may and h.ma_sp=p_model
      and case when regexp_replace(h.cong_doan,'[^0-9]','','g') ~ '^[0-9]{1,6}$'
        then regexp_replace(h.cong_doan,'[^0-9]','','g')::integer end is not distinct from p_op
      and h.ket_qua='NG'
    order by h.completed_at desc,h.id limit 10
  ) x;
$$;
revoke all on function public.ipqc_gc_ng_history(text,text,integer) from public,anon;
grant execute on function public.ipqc_gc_ng_history(text,text,integer) to authenticated;

-- Partial results use the same decimal tolerance rule as manual measurements.
create or replace function public.ipqc_gc_save_partial(p_session public.ipqc_gc_inspection,p_standard jsonb,p_result jsonb)
returns uuid language plpgsql security definer set search_path=public as $$
declare v_id uuid; r record; mu jsonb; lo numeric; hi numeric; v numeric; ok boolean;
  b jsonb:=p_standard->'btk'; entries jsonb:=p_result->'kq'; counts jsonb;
  actor text; max_sample integer; source text:=coalesce(p_result->>'nguon_nhap','nhap_tay');
  doc jsonb:=nullif(p_result->'tep_ket_qua','null'); trace jsonb:=nullif(p_result->'nhan_dien','null');
begin
  if p_standard->>'status' is distinct from 'ok' or p_result->>'id_btk' is distinct from b->>'id' then
    raise exception 'Kết quả không thuộc tiêu chuẩn của phiên kiểm.';
  end if;
  if jsonb_typeof(entries) is distinct from 'array' or jsonb_array_length(entries) not between 1 and 10000 then
    raise exception 'Danh sách kết quả đo không hợp lệ.';
  end if;
  if exists (select 1 from jsonb_to_recordset(entries) as e(muc_no integer,mau integer)
      group by e.muc_no,e.mau having count(*)>1 or e.muc_no is null or e.mau is null or e.mau not between 1 and 100) then
    raise exception 'Đặc tính hoặc mẫu không hợp lệ hoặc bị trùng.';
  end if;
  if source not in ('nhap_tay','tu_file') or (source='tu_file' and
      (p_result->>'xac_nhan_file' is distinct from 'true' or jsonb_typeof(trace) is distinct from 'object'))
      or octet_length(trace::text)>1000000 then raise exception 'Cần đối chiếu kết quả nhập từ file.'; end if;
  if doc is not null and (source<>'tu_file' or doc->>'bucket' is distinct from 'ipqc-gia-cong-ket-qua'
      or split_part(doc->>'path','/',1) is distinct from auth.uid()::text or not exists (
        select 1 from storage.objects where bucket_id='ipqc-gia-cong-ket-qua' and name=doc->>'path'
      )) then raise exception 'File kết quả không hợp lệ.'; end if;
  select coalesce(nullif(full_name,''),username,user_id::text) into strict actor from user_roles where user_id=auth.uid();
  select jsonb_object_agg(muc_no,n),max(n) into counts,max_sample
  from (select (x->>'muc_no')::integer muc_no,max((x->>'mau')::integer) n from jsonb_array_elements(entries) x group by 1) sizes;
  insert into ipqc_gc_lan(request_id,payload_hash,id_btk,ma_sp,revision,buoc_gia_cong,ma_may,ca,
    nguoi_kiem_uid,nguoi_kiem,so_mau,dat,tieu_chuan,co_mau_thuc_te,ngay_kiem,nguon_nhap,tep_ket_qua,nhan_dien)
  values(p_session.id,md5(p_result::text),(b->>'id')::bigint,p_session.ma_sp,b->>'phien_ban',
    b->>'buoc_gia_cong',p_session.ma_may,p_session.ca,auth.uid(),actor,max_sample,true,
    jsonb_build_object('btk',b,'muc',p_standard->'muc'),counts,p_session.ngay_kiem,source,doc,trace) returning id into v_id;
  for r in select * from jsonb_to_recordset(entries) e(muc_no int,mau int,gia_tri text,dat boolean) loop
    select x into mu from jsonb_array_elements(p_standard->'muc') x where (x->>'muc_no')::integer=r.muc_no;
    if not found then raise exception 'Hạng mục không thuộc tiêu chuẩn.'; end if;
    if mu->>'kieu'='so' then
      v:=nullif(r.gia_tri,'')::numeric;
      lo:=coalesce((mu->>'lsl')::numeric,(mu->>'danh_nghia')::numeric +
        case when coalesce((mu->>'dung_sai_co_dau')::boolean,false) then (mu->>'dung_sai_duoi')::numeric else -abs((mu->>'dung_sai_duoi')::numeric) end);
      hi:=coalesce((mu->>'usl')::numeric,(mu->>'danh_nghia')::numeric +
        case when coalesce((mu->>'dung_sai_co_dau')::boolean,false) then (mu->>'dung_sai_tren')::numeric else abs((mu->>'dung_sai_tren')::numeric) end);
      if v is null or v::text in ('NaN','Infinity','-Infinity') or (lo is null and hi is null) then
        raise exception 'Giá trị đo hoặc giới hạn không hợp lệ ở No %',coalesce(mu->>'no_hien_thi',r.muc_no::text);
      end if;
      ok:=(lo is null or v>=lo) and (hi is null or v<=hi);
    else
      v:=null; ok:=r.dat;
      if ok is null then raise exception 'Cần kết quả Đạt / Không đạt cho đặc tính đã kiểm.'; end if;
    end if;
    insert into ipqc_gc_kq(id_lan,muc_no,mau,gia_tri,dat) values(v_id,r.muc_no,r.mau,v,ok);
  end loop;
  perform ipqc_gc_luu_cvt(v_id,entries);
  update ipqc_gc_lan set dat=not exists(select 1 from ipqc_gc_kq where id_lan=v_id and not dat) where id=v_id;
  return v_id;
end $$;
revoke all on function public.ipqc_gc_save_partial(public.ipqc_gc_inspection,jsonb,jsonb) from public,anon,authenticated;

create or replace function public.ipqc_gc_finish_shared(p_id uuid,p_version integer,p_data jsonb) returns text
language plpgsql security definer set search_path=public as $$
declare i ipqc_gc_inspection%rowtype; standard jsonb; measurement jsonb:=p_data->'measurement';
  checks jsonb:=p_data->'appearance'; recon jsonb:=coalesce(p_data->'recurrence','{}');
  photos text[]; defects text[]; note text:=btrim(coalesce(p_data->>'note',''));
  d record; check_group text; appearance text; verdict text; handling text:=p_data->>'handling';
  report_id uuid; incident_id bigint; incident jsonb; match_row jsonb; k text; checked_failure boolean;
  took_measurements boolean:=coalesce(jsonb_array_length(measurement->'kq')>0,false);
begin
  if not ipqc_gc_can_inspect() then raise exception 'Chỉ IPQC / Trưởng phòng QC được ghi kết quả kiểm' using errcode='42501'; end if;
  select * into i from ipqc_gc_inspection where id=p_id for update;
  if not found then raise exception 'Không tìm thấy lần kiểm.'; end if;
  if i.completed_at is not null then
    if i.finish_hash=md5(p_data::text) then return i.ket_qua; end if;
    raise exception 'Lần kiểm đã hoàn thành.';
  end if;
  if i.draft_version is distinct from p_version then
    raise exception 'Phiên vừa được người khác cập nhật. Tải lại để đối chiếu.' using errcode='40001';
  end if;
  if jsonb_typeof(checks) is distinct from 'object' or jsonb_typeof(recon) is distinct from 'object'
    or char_length(note)>4000 or handling not in ('AUTO','CANH_BAO') or handling is null then
    raise exception 'Nội dung đánh giá không hợp lệ.';
  end if;
  select coalesce(array_agg(distinct x),'{}') into photos
    from jsonb_array_elements_text(coalesce(p_data->'evidence','[]')) x;
  if cardinality(photos)>12 or exists (select 1 from unnest(photos) x where split_part(x,'/',1) is distinct from p_id::text
    or not exists(select 1 from storage.objects o where o.bucket_id='ipqc-machining-evidence' and o.name=x)) then
    raise exception 'Minh chứng không thuộc phiên kiểm.';
  end if;
  for d in select * from jsonb_each(checks) loop
    if d.key !~ '^[1-8]$' or coalesce(d.value->>'mark','') not in ('OK','NG')
      or char_length(coalesce(d.value->>'note',''))>4000
      or jsonb_typeof(d.value->'codes') is distinct from 'array'
      or jsonb_typeof(d.value->'photos') is distinct from 'array' then
      raise exception 'Đánh giá ngoại quan không hợp lệ.';
    end if;
    if d.value->>'mark'='NG' then
      if jsonb_array_length(d.value->'codes')=0 or exists(
        select 1 from jsonb_array_elements_text(d.value->'codes') x
        where not exists(select 1 from ipqc_gc_defect c where c.code=x and c.nhom=d.key::integer)) then
        raise exception 'Chọn lỗi cụ thể thuộc nhóm ngoại quan không đạt.';
      end if;
      if exists(select 1 from jsonb_array_elements_text(d.value->'photos') x where not x=any(photos)) then
        raise exception 'Minh chứng ngoại quan không hợp lệ.';
      end if;
    elsif jsonb_array_length(d.value->'codes')>0 then
      raise exception 'Hạng mục đạt không được có mã lỗi.';
    end if;
  end loop;

  if checks='{}' and not took_measurements then raise exception 'Cần kiểm tra ít nhất một đặc tính hoặc hạng mục ngoại quan.'; end if;
  if took_measurements then
    standard:=coalesce(i.standard_snapshot,ipqc_gc_station_standard(i.ma_sp,i.ngay_kiem,i.buoc));
    report_id:=ipqc_gc_save_partial(i,standard,measurement);
  end if;
  appearance:=case when jsonb_path_exists(checks,'$.* ? (@.mark == "NG")') then 'NG' when checks<>'{}' then 'OK' end;
  select coalesce(array_agg(distinct x),'{}') into defects
    from jsonb_each(checks) g cross join lateral jsonb_array_elements_text(g.value->'codes') x;
  verdict:=case when appearance='NG' or exists(select 1 from ipqc_gc_kq where id_lan=report_id and dat=false) then 'NG' else 'OK' end;
  if handling='CANH_BAO' and verdict='OK' then raise exception 'Cảnh báo xử lý chỉ áp dụng khi kiểm NG.'; end if;

  for d in select * from jsonb_each_text(recon) loop
    select h into match_row from jsonb_array_elements(ipqc_gc_ng_history(i.ma_may,i.ma_sp,i.buoc)) h
      where h->>'id'=split_part(d.key,':',1);
    k:=split_part(d.key,':',3);
    checked_failure:=null;
    if match_row is not null and split_part(d.key,':',2)='size' and k~'^[0-9]{1,9}$' and exists(
      select 1 from jsonb_array_elements(match_row->'points') p where p->>'no'=k) then
      select bool_or(not a.dat) into checked_failure from ipqc_gc_kq a where a.id_lan=report_id and a.muc_no=k::integer;
    elsif match_row is not null and split_part(d.key,':',2)='defect' and (match_row->'defect_codes') ? k then
      select nhom::text into check_group from ipqc_gc_defect where code=k;
      if checks->check_group->>'mark'='OK' then checked_failure:=false;
      elsif checks->check_group->'codes' ? k then checked_failure:=true; end if;
    end if;
    if checked_failure is null or d.value is distinct from (case when checked_failure then 'tai_phat' else 'khong_tai_phat' end)
      then raise exception 'Kết quả xác nhận tái phát chưa khớp với hạng mục đã kiểm.'; end if;
  end loop;

  if verdict='NG' and handling='AUTO' then
    perform pg_advisory_xact_lock(hashtextextended('ipqc-gc-quality-stop:'||i.ma_may,0));
    select id into incident_id from gc_su_co x where x.ma_may=i.ma_may and x.ma_sp=i.ma_sp
      and x.gio_tro_lai is null and x.huy_luc is null and ipqc_gc_quality_stop(x.loai_su_co)
      order by x.gio_phat_sinh desc,x.id desc limit 1;
    if incident_id is null then
      if not exists(select 1 from ipqc_gc_queue_v2() x where x.id_tram=i.id_tram and x.ma_sp=i.ma_sp) then
        raise exception 'Máy đã đổi mã hoặc kết ca. Chọn Cảnh báo để bàn giao kết quả NG.';
      end if;
      incident:=gc_su_co_mo(i.id_tram,'B1 — Sự cố CL sản phẩm','QC',coalesce(nullif(note,''),'IPQC Gia công kiểm NG'),null);
      if incident->>'ok' is distinct from 'true' then raise exception '%',incident->>'error'; end if;
      incident_id:=(incident->>'id')::bigint;
    end if;
  end if;
  update ipqc_gc_inspection set id_lan=report_id,ngoai_quan=appearance,defect_codes=defects,
    ket_qua=verdict,ghi_chu=note,evidence=photos,appearance_checks=checks,recurrence=recon,
    completed_at=clock_timestamp(),finish_hash=md5(p_data::text),id_su_co=incident_id,
    xu_ly=case when handling='CANH_BAO' then handling else verdict end
    where id=p_id;
  perform ipqc_gc_session_event(p_id,'finish',i.draft_data,p_data||jsonb_build_object('ket_qua',verdict));
  return verdict;
end $$;
revoke all on function public.ipqc_gc_finish_shared(uuid,integer,jsonb) from public,anon;
grant execute on function public.ipqc_gc_finish_shared(uuid,integer,jsonb) to authenticated;

revoke execute on function public.ipqc_gc_finish(uuid,jsonb) from authenticated;

notify pgrst,'reload schema';
commit;
