-- Follow-up for 24f1a1a. Run after migration_phase_ipqc_machining_monitoring.sql.
begin;
set local lock_timeout='5s';

alter table public.ipqc_gc_inspection
  add column if not exists loai_kiem text not null default 'dinh_ky',
  add column if not exists so_mau_ngoai_quan integer,
  add column if not exists dieu_kien_may text,
  add column if not exists id_su_co bigint,
  add column if not exists id_su_co_nguon bigint,
  add column if not exists edit_version integer not null default 0;
grant select (loai_kiem,so_mau_ngoai_quan,dieu_kien_may,id_su_co,id_su_co_nguon,edit_version)
  on public.ipqc_gc_inspection to authenticated;

create table if not exists public.ipqc_gc_correction (
  id bigint generated always as identity primary key,
  id_inspection uuid not null references public.ipqc_gc_inspection(id),
  changed_at timestamptz not null default clock_timestamp(),
  actor_uid uuid not null,
  actor_name text not null,
  reason text not null,
  previous_note text not null,
  new_note text not null
);
alter table public.ipqc_gc_correction enable row level security;
revoke all on public.ipqc_gc_correction from public,anon,authenticated;
grant select (id,id_inspection,changed_at,actor_name,reason,previous_note,new_note) on public.ipqc_gc_correction to authenticated;
drop policy if exists ipqc_gc_correction_read on public.ipqc_gc_correction;
create policy ipqc_gc_correction_read on public.ipqc_gc_correction for select to authenticated using (true);

-- A station can handle several operations. Use the same ordinal as gc_quet.
-- Downstream station positions use the line's open tag, as in the production workflow.
create or replace function public.ipqc_gc_queue()
returns table(id_tram text,ngay date,ca text,ma_may text,ma_sp text,buoc integer,due_at timestamptz,
  deadline_at timestamptz,started_at timestamptz,session_id uuid,nguoi_kiem text,cua_toi boolean,trang_thai text,
  ten_loai_may text, op_options integer[], op_source text, last_id uuid, last_at timestamptz,
  last_result text, check_type text, incident_id bigint, incident_at timestamptz, incident_report text)
language sql stable security definer set search_path=public as $$
  with active as (
    select d.*, m.loai_may as machine_type, gc_loai_may(d.ma_may) as routing_type,k.tu
    from ipqc_gc_due() d join master_machines m on m.ma_may=d.ma_may
    cross join lateral gc_khung_ca(d.ngay,d.ca) k
  ), routing as (
    select a.*, route.ops, open_tag.ops as active_ops, recent.buoc as recent_op, open_tag.first_at,
      coalesce(case when a.started_at is not null then a.buoc end,case when cardinality(open_tag.ops)=1 then open_tag.ops[1]
        when cardinality(open_tag.ops)=0 then coalesce(recent.buoc,
          case when cardinality(route.ops)=1 then route.ops[1] end) end) as actual_op
    from active a
    cross join lateral (
      select coalesce(array_agg(r.ordinal order by r.ordinal),'{}') ops from (
        select loai_may,row_number() over(order by buoc)::integer ordinal
        from master_cnc_routing where ma_sp=a.ma_sp
      ) r where r.loai_may=a.routing_type or (r.loai_may='phay_3_truc' and a.routing_type='phay_4_truc')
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
        and s.gio_tro_lai>greatest(coalesce(last.completed_at,r.tu),r.tu)
        and s.gio_tro_lai<=now()
      order by s.gio_tro_lai desc,s.id desc limit 1) sc on true
  )
  select s.id_tram,s.ngay,s.ca,s.ma_may,s.ma_sp,coalesce(s.open_op,s.actual_op),
    coalesce(s.open_due,s.sc_at+interval '30 minutes',greatest(coalesce(s.last_time,s.first_at,s.tu),s.tu)+interval '120 minutes'),
    s.deadline_at,s.opened_at,s.open_id,s.checked_by,s.checker_uid=auth.uid(),
    case when s.trang_thai='dung' then 'dung' when cardinality(s.active_ops)>0 then 'chay' else s.trang_thai end,
    s.machine_type,
    case when cardinality(s.active_ops)>1 then s.active_ops else s.ops end,
    case when s.open_id is not null then 'session' when cardinality(s.active_ops)=1 then 'tag'
      when cardinality(s.active_ops)=0 and s.recent_op is not null then 'completed_tag'
      when s.actual_op is not null then 'routing' else null end,
    s.done_id,s.last_time,s.done_result,
    coalesce(s.open_kind,case when s.sc_id is not null then 'sau_su_co' else 'dinh_ky' end),
    s.sc_id,s.sc_at,s.sc_note
  from slots s order by s.ma_may;
$$;

create or replace function public.ipqc_gc_start(p_tram text,p_model text,p_operation int,p_due timestamptz,p_kind text)
returns uuid language plpgsql security definer set search_path=public as $$
declare d record; result uuid; person text; stamp timestamptz:=clock_timestamp();
begin
  if auth.uid() is null or not has_role('admin','qc_manager','giam_doc_sx','ipqc') then
    raise exception 'Không có quyền bắt đầu kiểm tra' using errcode='42501';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('ipqc-gc-station:'||p_tram,0));
  select * into d from ipqc_gc_queue() q where q.id_tram=p_tram and q.ma_sp=p_model;
  if not found or d.due_at is distinct from p_due then raise exception 'Thông tin máy hoặc hạn kiểm đã thay đổi. Hãy tải lại.'; end if;
  if d.session_id is not null then
    if d.cua_toi then return d.session_id; end if;
    raise exception 'Máy đang được nhân viên IPQC khác kiểm tra.';
  end if;
  if d.trang_thai='dung' then raise exception 'Máy đang dừng. Kiểm tra lại sau khi sản xuất xác nhận chạy lại.'; end if;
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
  select coalesce(nullif(full_name,''),username) into strict person from user_roles where user_id=auth.uid();
  insert into ipqc_gc_inspection(id_tram,ngay,ngay_kiem,ca,ma_may,ma_sp,buoc,due_at,started_at,nguoi_kiem_uid,nguoi_kiem,loai_kiem,id_su_co_nguon)
  values(d.id_tram,d.ngay,(stamp at time zone 'Asia/Ho_Chi_Minh')::date,d.ca,d.ma_may,d.ma_sp,p_operation,d.due_at,
    stamp,auth.uid(),person,p_kind,d.incident_id) returning id into result;
  return result;
end;
$$;

alter function public.ipqc_gc_finish(uuid,jsonb) rename to ipqc_gc_finish_measurement;
revoke all on function public.ipqc_gc_finish_measurement(uuid,jsonb) from public,anon,authenticated;
-- The owner-only predecessor still performs the dimension save, CVT, evidence
-- and revision checks. The wrapper records the elected conclusion atomically.
create or replace function public.ipqc_gc_finish(p_id uuid,p_data jsonb)
returns text language plpgsql security definer set search_path=public as $$
declare s ipqc_gc_inspection%rowtype; n integer; ng integer; machine text:=p_data->>'dieu_kien_may';
  decision text:=p_data->>'ket_luan'; note text:=btrim(coalesce(p_data->>'ghi_chu',''));
  result text; failed boolean; incident jsonb; incident_id bigint;
begin
  if auth.uid() is null or not has_role('admin','qc_manager','giam_doc_sx','ipqc') then
    raise exception 'Không có quyền lưu kết quả' using errcode='42501';
  end if;
  select * into s from ipqc_gc_inspection where id=p_id and nguoi_kiem_uid=auth.uid() for update;
  if not found then raise exception 'Không có quyền lưu lần kiểm này' using errcode='42501'; end if;
  if s.completed_at is not null then
    if s.finish_hash=md5(p_data::text) then return s.ket_qua; end if;
    raise exception 'Lần kiểm đã hoàn thành.';
  end if;
  n:=(p_data->>'so_mau_ngoai_quan')::integer;
  ng:=coalesce((p_data->>'pcs_ng')::integer,0);
  if n is null or n<=0 or ng<0 or ng>n then raise exception 'Nhập số PCS kiểm và số NG trong phạm vi đã kiểm.'; end if;
  if p_data->>'ngoai_quan'='NG' and ng=0 then raise exception 'Ngoại quan NG cần số PCS NG lớn hơn 0.'; end if;
  if machine is null or machine not in ('OK','NG') then raise exception 'Xác nhận điều kiện máy.'; end if;
  if jsonb_typeof(p_data->'evidence') is distinct from 'array' or jsonb_array_length(p_data->'evidence')=0
    then raise exception 'Thêm ít nhất một ảnh minh chứng.'; end if;
  if decision is null or decision not in ('OK','NG','CANH_BAO') then raise exception 'Chọn kết luận kiểm tra.'; end if;
  if decision<>'OK' and length(note)<3 then raise exception 'Ghi rõ lý do NG hoặc cảnh báo.'; end if;

  result:=ipqc_gc_finish_measurement(p_id,p_data||jsonb_build_object('canh_bao',false));
  failed:=result='NG' or machine='NG';
  if (decision='OK') is distinct from (not failed) then
    raise exception 'Kết luận phải phù hợp với kích thước, ngoại quan và điều kiện máy.';
  end if;
  if decision='NG' then
    perform pg_advisory_xact_lock(hashtextextended('ipqc-gc-quality-stop:'||s.ma_may,0));
    select id into incident_id from gc_su_co x where x.ma_may=s.ma_may and x.ma_sp=s.ma_sp
      and x.gio_tro_lai is null and x.huy_luc is null;
    if incident_id is null then
      if not exists(select 1 from ipqc_gc_queue() x where x.id_tram=s.id_tram and x.ma_sp=s.ma_sp) then
        raise exception 'Máy đã đổi mã hoặc kết ca; chọn Cảnh báo để ghi nhận và bàn giao kết quả.';
      end if;
      incident:=gc_su_co_mo(s.id_tram,'B1 — Sự cố CL sản phẩm','QC',left('IPQC: '||note,4000),null);
      if incident->>'ok' is distinct from 'true' then raise exception '%',incident->>'error'; end if;
      incident_id:=(incident->>'id')::bigint;
    end if;
  end if;
  update ipqc_gc_inspection set so_mau_ngoai_quan=n,pcs_ng=ng,dieu_kien_may=machine,
    ket_qua=decision,id_su_co=incident_id,finish_hash=md5(p_data::text) where id=p_id;
  return decision;
end;
$$;

-- Completed technical decisions and production incidents are traceable.
-- Correction of a saved note does not change a released verdict or incident.
create or replace function public.ipqc_gc_correct_note(p_id uuid,p_version integer,p_note text,p_reason text)
returns integer language plpgsql security definer set search_path=public as $$
declare s ipqc_gc_inspection%rowtype; person text;
begin
  if auth.uid() is null or not has_role('admin','qc_manager','giam_doc_sx','ipqc') then
    raise exception 'Không có quyền chỉnh sửa lần kiểm' using errcode='42501';
  end if;
  select * into s from ipqc_gc_inspection where id=p_id and completed_at is not null for update;
  if not found or (s.nguoi_kiem_uid<>auth.uid() and not has_role('admin','qc_manager','giam_doc_sx')) then
    raise exception 'Không có quyền chỉnh sửa lần kiểm' using errcode='42501';
  end if;
  if p_version is distinct from s.edit_version then raise exception 'Phiếu đã thay đổi. Mở lại chi tiết để xem bản mới.'; end if;
  if length(btrim(coalesce(p_reason,'')))<3 or length(p_reason)>1000 or p_note is null or length(p_note)>4000
    or (s.ket_qua<>'OK' and length(btrim(p_note))<3) then raise exception 'Kiểm tra lại ghi chú và lý do chỉnh sửa.'; end if;
  if p_note=s.ghi_chu then return s.edit_version; end if;
  select coalesce(nullif(full_name,''),username) into strict person from user_roles where user_id=auth.uid();
  insert into ipqc_gc_correction(id_inspection,actor_uid,actor_name,reason,previous_note,new_note)
    values(p_id,auth.uid(),person,btrim(p_reason),s.ghi_chu,p_note);
  update ipqc_gc_inspection set ghi_chu=p_note,edit_version=edit_version+1 where id=p_id;
  return s.edit_version+1;
end;
$$;

create or replace function public.ipqc_gc_can_correct(p_id uuid)
returns boolean language sql stable security definer set search_path=public as $$
  select auth.uid() is not null and has_role('admin','qc_manager','giam_doc_sx','ipqc')
    and exists(select 1 from ipqc_gc_inspection i where i.id=p_id and i.completed_at is not null
      and (i.nguoi_kiem_uid=auth.uid() or has_role('admin','qc_manager','giam_doc_sx')))
$$;
revoke all on function public.ipqc_gc_queue(),public.ipqc_gc_start(text,text,int,timestamptz,text),
  public.ipqc_gc_finish(uuid,jsonb),public.ipqc_gc_correct_note(uuid,int,text,text),public.ipqc_gc_can_correct(uuid)
  from public,anon;
grant execute on function public.ipqc_gc_queue(),public.ipqc_gc_start(text,text,int,timestamptz,text),
  public.ipqc_gc_finish(uuid,jsonb),public.ipqc_gc_correct_note(uuid,int,text,text),public.ipqc_gc_can_correct(uuid)
  to authenticated;

create or replace view public.ipqc_gc_history with (security_invoker=true) as
  select i.id,i.ma_may,i.ma_sp,i.ca,i.ngay_kiem,i.buoc::text as cong_doan,
    i.started_at,i.completed_at,i.due_at,i.nguoi_kiem,i.ket_qua,i.ngoai_quan,i.defect_codes,i.pcs_ng,i.evidence,i.ghi_chu,i.id_lan,
    i.loai_kiem,i.so_mau_ngoai_quan,i.dieu_kien_may,i.id_su_co,i.id_su_co_nguon,i.edit_version
  from public.ipqc_gc_inspection i where i.completed_at is not null
  union all
  select g.id,g.ma_may,g.ma_sp,g.ca,coalesce(g.ngay_kiem,(g.thoi_diem at time zone 'Asia/Ho_Chi_Minh')::date),
    g.buoc_gia_cong,null,g.thoi_diem,null,g.nguoi_kiem,case when g.dat then 'OK' else 'NG' end,null,'{}'::text[],null,'{}'::text[],'',g.id,
    'do',null,null,null,null,0
  from public.ipqc_gc_lan g where not exists(select 1 from public.ipqc_gc_inspection i where i.id_lan=g.id);

notify pgrst, 'reload schema';
commit;
