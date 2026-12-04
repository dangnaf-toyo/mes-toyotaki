-- IPQC Gia công only. Preserve conclusions and machine condition snapshots on existing rows.
begin;
set local lock_timeout='5s';
alter table public.ipqc_gc_inspection
  add column if not exists so_shot_kiem integer check (so_shot_kiem>0),
  add column if not exists xu_ly text check (xu_ly in ('OK','NG','CANH_BAO'));
grant select (so_shot_kiem,xu_ly) on public.ipqc_gc_inspection to authenticated;

-- Same sources as gc_du_lieu: current stations, unfinished tags (including
-- line members and carryovers) and open incidents. Machine shift allocation
-- marks a plan; it never gates the queue.
create or replace function public.ipqc_gc_queue_v2()
returns table(id_tram text,ngay date,ca text,ma_may text,ma_sp text,buoc integer,due_at timestamptz,
  deadline_at timestamptz,started_at timestamptz,session_id uuid,nguoi_kiem text,cua_toi boolean,trang_thai text,
  ten_loai_may text, op_options integer[], op_source text, last_id uuid, last_at timestamptz,
  last_result text, check_type text, incident_id bigint, incident_at timestamptz, incident_report text, ngoai_ke_hoach boolean)
language sql stable security definer set search_path=public as $$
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
      case when sc.id is not null then 'dung' when tag.id_tram is not null then 'chay' else 'cho_hang' end as trang_thai,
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
    where auth.uid() is not null and m.bo_phan='Gia công - Sơn'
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
    s.sc_id,s.sc_at,s.sc_note,s.ngoai_ke_hoach
  from slots s order by s.ma_may;
$$;
revoke all on function public.ipqc_gc_queue_v2() from public,anon;
grant execute on function public.ipqc_gc_queue_v2() to authenticated;

create or replace function public.ipqc_gc_queue()
returns table(id_tram text,ngay date,ca text,ma_may text,ma_sp text,buoc integer,due_at timestamptz,
  deadline_at timestamptz,started_at timestamptz,session_id uuid,nguoi_kiem text,cua_toi boolean,trang_thai text,
  ten_loai_may text,op_options integer[],op_source text,last_id uuid,last_at timestamptz,last_result text,
  check_type text,incident_id bigint,incident_at timestamptz,incident_report text)
language sql stable security definer set search_path=public as $$
  select q.id_tram,q.ngay,q.ca,q.ma_may,q.ma_sp,q.buoc,q.due_at,q.deadline_at,q.started_at,q.session_id,
    q.nguoi_kiem,q.cua_toi,q.trang_thai,q.ten_loai_may,q.op_options,q.op_source,q.last_id,q.last_at,
    q.last_result,q.check_type,q.incident_id,q.incident_at,q.incident_report from ipqc_gc_queue_v2() q;
$$;

create or replace function public.ipqc_gc_finish(p_id uuid,p_data jsonb)
returns text language plpgsql security definer set search_path=public as $$
declare s ipqc_gc_inspection%rowtype; n integer; ng integer; shots integer;
  decision text:=p_data->>'ket_luan'; note text:=btrim(coalesce(p_data->>'ghi_chu',''));
  result text; failed boolean; incident jsonb; incident_id bigint;
begin
  if auth.uid() is null or not has_role('admin','qc_manager','giam_doc_sx','ipqc') then
    raise exception 'Không có quyền lưu kết quả' using errcode='42501';
  end if;
  select * into s from ipqc_gc_inspection where id=p_id and nguoi_kiem_uid=auth.uid() for update;
  if not found then raise exception 'Không có quyền lưu lần kiểm này' using errcode='42501'; end if;
  if s.completed_at is not null then
    if s.finish_hash=md5(p_data::text) then return coalesce(s.xu_ly,s.ket_qua); end if;
    raise exception 'Lần kiểm đã hoàn thành.';
  end if;
  shots:=coalesce((p_data->>'so_shot_kiem')::integer,1);
  n:=nullif(p_data->>'so_mau_ngoai_quan','')::integer;
  ng:=coalesce((p_data->>'pcs_ng')::integer,0);
  if shots<=0 or (n is not null and (n<=0 or ng>n)) or ng<0 then raise exception 'Nhập số shot hợp lệ và số PCS NG trong phạm vi đã kiểm nếu đã nhập số PCS kiểm.'; end if;
  if p_data->>'ngoai_quan'='NG' and ng=0 then raise exception 'Ngoại quan NG cần số PCS NG lớn hơn 0.'; end if;
  if jsonb_typeof(p_data->'evidence') is distinct from 'array' or jsonb_array_length(p_data->'evidence')=0
    then raise exception 'Thêm ít nhất một ảnh minh chứng.'; end if;
  if decision is null or decision not in ('OK','NG','CANH_BAO') then raise exception 'Chọn kết luận kiểm tra.'; end if;
  if decision<>'OK' and length(note)<3 then raise exception 'Ghi rõ lý do NG hoặc cảnh báo.'; end if;

  result:=ipqc_gc_finish_measurement(p_id,p_data||jsonb_build_object('canh_bao',false));
  failed:=result='NG';
  if (decision='OK') is distinct from (not failed) then
    raise exception 'Kết luận phải phù hợp với kích thước và ngoại quan.';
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
  update ipqc_gc_inspection set so_shot_kiem=shots,so_mau_ngoai_quan=n,pcs_ng=ng,
    ket_qua=result,xu_ly=decision,id_su_co=incident_id,finish_hash=md5(p_data::text) where id=p_id;
  return decision;
end;
$$;

create or replace function public.ipqc_gc_failed_dimensions(p_report uuid)
returns text[] language sql stable security invoker set search_path=public as $$
  select coalesce(array_agg(distinct coalesce(nullif(m->>'hang_muc',''),'Đặc tính '||k.muc_no)),'{}')
  from ipqc_gc_kq k join ipqc_gc_lan l on l.id=k.id_lan
  left join lateral jsonb_array_elements(coalesce(l.tieu_chuan->'muc','[]')) m on m->>'muc_no'=k.muc_no::text
  where k.id_lan=p_report and k.dat=false;
$$;
revoke all on function public.ipqc_gc_failed_dimensions(uuid) from public,anon;
grant execute on function public.ipqc_gc_failed_dimensions(uuid) to authenticated;

create or replace view public.ipqc_gc_history with (security_invoker=true) as
  select i.id,i.ma_may,i.ma_sp,i.ca,i.ngay_kiem,i.buoc::text as cong_doan,
    i.started_at,i.completed_at,i.due_at,i.nguoi_kiem,i.ket_qua,i.ngoai_quan,i.defect_codes,i.pcs_ng,i.evidence,i.ghi_chu,i.id_lan,
    i.loai_kiem,i.so_mau_ngoai_quan,i.dieu_kien_may,i.id_su_co,i.id_su_co_nguon,i.edit_version,i.so_shot_kiem,i.xu_ly,ipqc_gc_failed_dimensions(i.id_lan) as failed_dimensions
  from public.ipqc_gc_inspection i where i.completed_at is not null
  union all
  select g.id,g.ma_may,g.ma_sp,g.ca,coalesce(g.ngay_kiem,(g.thoi_diem at time zone 'Asia/Ho_Chi_Minh')::date),
    g.buoc_gia_cong,null,g.thoi_diem,null,g.nguoi_kiem,case when g.dat then 'OK' else 'NG' end,null,'{}'::text[],null,'{}'::text[],'',g.id,
    'do',null,null,null,null,0,null,null,ipqc_gc_failed_dimensions(g.id)
  from public.ipqc_gc_lan g where not exists(select 1 from public.ipqc_gc_inspection i where i.id_lan=g.id);

notify pgrst, 'reload schema';
commit;
