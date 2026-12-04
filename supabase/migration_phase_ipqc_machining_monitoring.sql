-- IPQC Gia công: dữ liệu riêng của Chất lượng; chỉ đọc ca, trạm, routing sản xuất.
begin;
set local lock_timeout = '5s';

alter table public.ipqc_gc_kq add column if not exists ma_cvt text;

-- Giữ RPC nhập tay / file và toàn bộ logic đánh giá, bổ sung nhãn CVT trong cùng giao dịch.
create or replace function public.ipqc_gc_luu_cvt(p_id uuid, p_kq jsonb)
returns void language plpgsql set search_path = public as $$
begin
  if exists (select 1 from jsonb_array_elements(p_kq) x
      where char_length(btrim(x->>'ma_cvt')) > 80 or x->>'ma_cvt' ~ '[[:cntrl:]]')
     or exists (select 1 from jsonb_array_elements(p_kq) x group by (x->>'mau')::integer
      having count(distinct coalesce(nullif(btrim(x->>'ma_cvt'), ''), 'CVT ' || (x->>'mau')::integer)) > 1)
     or exists (select 1 from jsonb_array_elements(p_kq) x
      group by lower(coalesce(nullif(btrim(x->>'ma_cvt'), ''), 'CVT ' || (x->>'mau')::integer))
      having count(distinct (x->>'mau')::integer) > 1) then
    raise exception 'Mỗi cột cần một mã CVT riêng, tối đa 80 ký tự.';
  end if;
  update ipqc_gc_kq k set ma_cvt = btrim(x->>'ma_cvt')
  from jsonb_array_elements(p_kq) x
  where k.id_lan = p_id and k.muc_no = (x->>'muc_no')::integer and k.mau = (x->>'mau')::integer
    and nullif(btrim(x->>'ma_cvt'), '') is not null and k.ma_cvt is distinct from btrim(x->>'ma_cvt');
end;
$$;
revoke all on function public.ipqc_gc_luu_cvt(uuid,jsonb) from public, anon, authenticated;

do $patch$
declare ddl text := pg_get_functiondef('public.ipqc_gc_luu_do(jsonb)'::regprocedure);
begin
  if strpos(ddl,'perform ipqc_gc_luu_cvt(v, p_data->''kq'');') = 0 then
    if strpos(ddl,'return v;') = 0 then raise exception 'Kiểm tra lại phiên bản ipqc_gc_luu_do trước khi migration'; end if;
    execute replace(ddl,'return v;',E'perform ipqc_gc_luu_cvt(v, p_data->''kq'');\n return v;');
  end if;
end;
$patch$;

create table if not exists public.ipqc_gc_defect (
  code text primary key,
  nhom smallint not null,
  thu_tu smallint not null unique,
  ten text not null
);
insert into public.ipqc_gc_defect values
  ('GC01',1,1,'Cào xước'),('GC02',1,2,'Móp'),('GC03',1,3,'Sứt mẻ'),
  ('GC04',2,4,'Vết dao'),('GC05',2,5,'Vết kẹp'),('GC06',2,6,'Lẹm dao'),
  ('GC07',3,7,'Bavia'),('GC08',3,8,'Cạnh sắc'),('GC09',3,9,'Mụn'),
  ('GC10',4,10,'Thiếu gia công'),('GC11',4,11,'Sai gia công'),
  ('GC12',5,12,'Hỏng ren'),('GC13',5,13,'Hỏng lỗ'),
  ('GC14',6,14,'Rỗ khí'),('GC15',6,15,'Rỗ co'),('GC16',6,16,'Nứt'),
  ('GC17',7,17,'Cong vênh'),('GC18',7,18,'Biến dạng'),
  ('GC19',8,19,'Bẩn dầu'),('GC20',8,20,'Sót phoi'),('GC21',8,21,'Dị vật')
on conflict (code) do nothing;

create table if not exists public.ipqc_gc_inspection (
  id uuid primary key default gen_random_uuid(),
  id_tram text not null,
  ngay date not null,
  ngay_kiem date not null,
  ca text not null,
  ma_may text not null,
  ma_sp text not null,
  buoc integer,
  due_at timestamptz not null,
  started_at timestamptz not null,
  completed_at timestamptz,
  nguoi_kiem_uid uuid not null,
  nguoi_kiem text not null,
  id_lan uuid unique references public.ipqc_gc_lan(id),
  ngoai_quan text check (ngoai_quan in ('OK','NG')),
  defect_codes text[] not null default '{}',
  pcs_ng integer check (pcs_ng >= 0),
  ket_qua text check (ket_qua in ('OK','NG','CANH_BAO')),
  ghi_chu text not null default '',
  evidence text[] not null default '{}',
  finish_hash text
);
create unique index if not exists ipqc_gc_inspection_active
  on public.ipqc_gc_inspection(id_tram,ma_sp,coalesce(buoc,0)) where completed_at is null;
create index if not exists ipqc_gc_inspection_due
  on public.ipqc_gc_inspection(id_tram,ma_sp,buoc,completed_at desc);
create index if not exists ipqc_gc_inspection_history
  on public.ipqc_gc_inspection(completed_at desc) where completed_at is not null;
alter table public.ipqc_gc_defect enable row level security;
alter table public.ipqc_gc_inspection enable row level security;
revoke all on public.ipqc_gc_defect, public.ipqc_gc_inspection from public,anon,authenticated;
grant select on public.ipqc_gc_defect to authenticated;
grant select (id,id_tram,ngay,ngay_kiem,ca,ma_may,ma_sp,buoc,due_at,started_at,completed_at,nguoi_kiem,
  id_lan,ngoai_quan,defect_codes,pcs_ng,ket_qua,ghi_chu,evidence) on public.ipqc_gc_inspection to authenticated;
drop policy if exists ipqc_gc_defect_read on public.ipqc_gc_defect;
create policy ipqc_gc_defect_read on public.ipqc_gc_defect for select to authenticated using (true);
drop policy if exists ipqc_gc_inspection_read on public.ipqc_gc_inspection;
create policy ipqc_gc_inspection_read on public.ipqc_gc_inspection for select to authenticated using (true);

insert into storage.buckets (id,name,public,file_size_limit,allowed_mime_types)
values ('ipqc-machining-evidence','ipqc-machining-evidence',false,10485760,array['image/jpeg','image/png','image/webp','image/heic','image/heif'])
on conflict (id) do nothing;

create or replace function public.ipqc_gc_owns_open(p_id text)
returns boolean language sql stable security definer set search_path = public as $$
  select auth.uid() is not null and has_role('admin','qc_manager','giam_doc_sx','ipqc')
    and exists (select 1 from ipqc_gc_inspection
      where id::text=p_id and nguoi_kiem_uid=auth.uid() and completed_at is null);
$$;
revoke all on function public.ipqc_gc_owns_open(text) from public,anon;
grant execute on function public.ipqc_gc_owns_open(text) to authenticated;

drop policy if exists ipqc_gc_evidence_write on storage.objects;
create policy ipqc_gc_evidence_write on storage.objects for insert to authenticated
  with check (bucket_id='ipqc-machining-evidence' and split_part(name,'/',3)=''
    and public.ipqc_gc_owns_open(split_part(name,'/',1)));
drop policy if exists ipqc_gc_evidence_read on storage.objects;
create policy ipqc_gc_evidence_read on storage.objects for select to authenticated
  using (bucket_id='ipqc-machining-evidence' and (
    public.ipqc_gc_owns_open(split_part(name,'/',1))
    or exists (select 1 from public.ipqc_gc_inspection s where s.completed_at is not null and storage.objects.name=any(s.evidence))
  ));

-- Match an explicit operation first. A scope-free approved standard applies to
-- the model if there is no exact match. Never substitute a different scoped OP.
create or replace function public.ipqc_gc_station_standard(p_model text,p_day date,p_step integer)
returns jsonb language plpgsql stable set search_path = public as $$
declare chosen text; matches integer; b public.ipqc_btk%rowtype;
begin
  if p_step is not null then
    select count(*),min(step) into matches,chosen
    from (select distinct btrim(x.buoc_gia_cong) step from ipqc_btk x
      where x.ma_sp=p_model and x.cong_doan='gia_cong' and x.trang_thai='da_duyet' and x.ngay_hieu_luc<=p_day
        and ltrim(substring(upper(btrim(x.buoc_gia_cong)) from '^(?:OP[ -]*)?([0-9]+)$'),'0')=p_step::text) steps;
    if matches>1 then return jsonb_build_object('status','ambiguous','message','Nhiều tên tiêu chuẩn cùng khớp công đoạn. Liên hệ QC để xác nhận.'); end if;
  end if;
  select * into b from ipqc_btk x
  where x.ma_sp=p_model and x.cong_doan='gia_cong' and x.trang_thai='da_duyet' and x.ngay_hieu_luc<=p_day
    and coalesce(btrim(x.buoc_gia_cong),'')=coalesce(chosen,'')
  order by x.ngay_hieu_luc desc,x.phe_duyet_luc desc nulls last,x.id desc limit 1;
  if b.id is null then
    if p_step is null and exists (select 1 from ipqc_btk x
      where x.ma_sp=p_model and x.cong_doan='gia_cong' and x.trang_thai='da_duyet' and x.ngay_hieu_luc<=p_day) then
      return jsonb_build_object('status','ambiguous','message','Chưa xác định được công đoạn từ trạm hoặc routing sản xuất.');
    end if;
    return jsonb_build_object('status','none','message','Chưa có tiêu chuẩn kích thước hiệu lực cho model và công đoạn này.');
  end if;
  return ipqc_gc_tieu_chuan_theo_ngay(p_model,p_day,coalesce(chosen,''));
end;
$$;
revoke all on function public.ipqc_gc_station_standard(text,date,integer) from public,anon,authenticated;

create or replace function public.ipqc_gc_due()
returns table(id_tram text,ngay date,ca text,ma_may text,ma_sp text,buoc integer,due_at timestamptz,
  deadline_at timestamptz,started_at timestamptz,session_id uuid,nguoi_kiem text,cua_toi boolean,trang_thai text)
language sql stable security definer set search_path = public as $$
  with d as (select (now() at time zone 'Asia/Ho_Chi_Minh')::date as vn_day),
  shifts as (
    select days.ngay,sc.ca,k.tu,k.den from d
    cross join lateral (values (vn_day),(vn_day-1)) days(ngay)
    cross join (values ('Ca ngày'),('Ca đêm'),('Ca 1'),('Ca 2')) sc(ca)
    cross join lateral gc_khung_ca(days.ngay,sc.ca) k
    where now()>=k.tu and now()<k.den and not gc_ca_da_ket(days.ngay,sc.ca)
  ), stations as (
    select distinct on (m.ma_may) t.id_tram,t.ngay,t.ca,m.ma_may,t.ma_sp,k.tu,k.den,t.last_updated_at,
      gc_loai_may(m.ma_may) as machine_type
    from shifts k join cd_tram_hien_tai t on t.ngay=k.ngay and t.ca=k.ca and t.cong_doan='Gia Công'
    join master_machines m on m.ma_may=t.ten_tram and m.bo_phan='Gia công - Sơn'
    where auth.uid() is not null and nullif(btrim(t.ma_sp),'') is not null and gc_loai_may(m.ma_may) is not null
    order by m.ma_may,t.last_updated_at desc,t.id_tram
  ), routed as (
    select s.*,case when tag.n=1 then tag.step when tag.n=0 and r.n=1 then r.step end as op,
      tag.first_at, tag.n as active_tags,
      exists (select 1 from gc_su_co sc where sc.ma_may=s.ma_may and sc.huy_luc is null
        and sc.gio_phat_sinh<now() and sc.gio_tro_lai is null) as stopped
    from stations s
    cross join lateral (
      select count(distinct t.buoc) n,min(t.buoc) step,min(t.bat_dau) first_at from gc_tem_buoc t
      where t.ma_may=s.ma_may and t.ma_sp=s.ma_sp and t.xong_luc is null and t.bo_luc is null
    ) tag
    cross join lateral (
      select count(*) n,min(r.buoc) step from master_cnc_routing r where r.ma_sp=s.ma_sp
        and (r.loai_may=s.machine_type or (r.loai_may='phay_3_truc' and s.machine_type='phay_4_truc'))
    ) r
  )
  select r.id_tram,r.ngay,r.ca,r.ma_may,r.ma_sp,coalesce(open.buoc,r.op),
    coalesce(open.due_at,greatest(coalesce(done.completed_at,r.first_at,r.tu),r.tu)+interval '120 minutes'),
    r.den,open.started_at,open.id,open.nguoi_kiem,(open.nguoi_kiem_uid=auth.uid()),
    case when r.stopped then 'dung' when r.active_tags>0 then 'chay' else 'cho_hang' end
  from routed r
  left join lateral (select * from ipqc_gc_inspection i where i.id_tram=r.id_tram and i.ma_sp=r.ma_sp
    and i.completed_at is null and (i.buoc is not distinct from r.op or i.buoc is null)
    order by i.started_at desc limit 1) open on true
  left join lateral (select max(i.completed_at) completed_at from ipqc_gc_inspection i
    where i.id_tram=r.id_tram and i.ma_sp=r.ma_sp and i.buoc is not distinct from r.op) done on true
  order by r.ma_may;
$$;
revoke all on function public.ipqc_gc_due() from public,anon;
grant execute on function public.ipqc_gc_due() to authenticated;

create or replace function public.ipqc_gc_begin(p_tram text,p_model text,p_operation integer,p_due timestamptz)
returns uuid language plpgsql security definer set search_path = public as $$
declare d record; i uuid; t timestamptz:=clock_timestamp(); actor text;
begin
  if auth.uid() is null or not has_role('admin','qc_manager','giam_doc_sx','ipqc') then
    raise exception 'Chỉ IPQC hoặc quản lý QC được bắt đầu kiểm tra' using errcode='42501';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('ipqc-gc-station:'||p_tram,0));
  select * into d from ipqc_gc_due() x where x.id_tram=p_tram and x.ma_sp=p_model and x.buoc is not distinct from p_operation;
  if not found then raise exception 'Máy, model hoặc công đoạn đã đổi. Hãy tải lại danh sách.'; end if;
  if d.session_id is not null then
    if d.cua_toi then return d.session_id; end if;
    raise exception 'Máy đang được nhân viên IPQC khác kiểm tra.';
  end if;
  if d.due_at is distinct from p_due then raise exception 'Hạn kiểm đã đổi. Hãy tải lại danh sách.'; end if;
  if d.trang_thai='dung' then raise exception 'Máy đang dừng. Chọn máy khác hoặc kiểm tra sau khi máy chạy lại.'; end if;
  select coalesce(nullif(u.full_name,''),u.username) into strict actor from user_roles u where u.user_id=auth.uid();
  insert into ipqc_gc_inspection(id_tram,ngay,ngay_kiem,ca,ma_may,ma_sp,buoc,due_at,started_at,nguoi_kiem_uid,nguoi_kiem)
  values(d.id_tram,d.ngay,(t at time zone 'Asia/Ho_Chi_Minh')::date,d.ca,d.ma_may,d.ma_sp,d.buoc,d.due_at,t,auth.uid(),actor) returning id into i;
  return i;
end;
$$;

create or replace function public.ipqc_gc_open_sessions()
returns table(id uuid,ma_may text,ma_sp text,buoc integer,started_at timestamptz)
language sql stable security definer set search_path = public as $$
  select i.id,i.ma_may,i.ma_sp,i.buoc,i.started_at from ipqc_gc_inspection i
  where auth.uid() is not null and i.nguoi_kiem_uid=auth.uid() and i.completed_at is null order by i.started_at desc;
$$;

create or replace function public.ipqc_gc_session_standard(p_id uuid)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare s ipqc_gc_inspection%rowtype;
begin
  if not ipqc_gc_owns_open(p_id::text) then raise exception 'Không có quyền mở lần kiểm này' using errcode='42501'; end if;
  select * into strict s from ipqc_gc_inspection where id=p_id;
  return ipqc_gc_station_standard(s.ma_sp,s.ngay_kiem,s.buoc);
end;
$$;

create or replace function public.ipqc_gc_finish(p_id uuid,p_data jsonb)
returns text language plpgsql security definer set search_path = public as $$
declare i ipqc_gc_inspection%rowtype; s jsonb; measurement jsonb:=p_data->'measurement';
  appearance text:=p_data->>'ngoai_quan'; verdict text; found_ng boolean:=false; v_id uuid;
  codes text[]; photos text[]; pcs integer; note text:=btrim(coalesce(p_data->>'ghi_chu',''));
begin
  if auth.uid() is null or not has_role('admin','qc_manager','giam_doc_sx','ipqc') then
    raise exception 'Không có quyền lưu kết quả' using errcode='42501';
  end if;
  select * into i from ipqc_gc_inspection where id=p_id and nguoi_kiem_uid=auth.uid() for update;
  if not found then raise exception 'Không có quyền lưu lần kiểm này' using errcode='42501'; end if;
  if i.completed_at is not null then
    if i.finish_hash=md5(p_data::text) then return i.ket_qua; end if;
    raise exception 'Lần kiểm đã hoàn thành.';
  end if;
  if appearance is null or appearance not in ('OK','NG') then raise exception 'Chọn kết quả ngoại quan.'; end if;
  select coalesce(array_agg(distinct x order by x),'{}') into codes from jsonb_array_elements_text(coalesce(p_data->'defect_codes','[]')) x;
  if p_data->>'pcs_ng' is not null then pcs:=(p_data->>'pcs_ng')::integer; end if;
  if exists(select 1 from unnest(codes) c where not exists(select 1 from ipqc_gc_defect d where d.code=c))
    or (appearance='NG' and (cardinality(codes)=0 or pcs<=0))
    or (appearance='OK' and (cardinality(codes)>0 or pcs>0)) or pcs<0 then
    raise exception 'Chọn lỗi hợp lệ khi ngoại quan NG và ghi số PCS NG một lần nếu đã xác định.';
  end if;
  select coalesce(array_agg(distinct x order by x),'{}') into photos from jsonb_array_elements_text(coalesce(p_data->'evidence','[]')) x;
  if cardinality(photos)>12 or char_length(note)>4000 or exists(
    select 1 from unnest(photos) x where split_part(x,'/',1) is distinct from p_id::text
      or not exists(select 1 from storage.objects o where o.bucket_id='ipqc-machining-evidence' and o.name=x)
  ) then raise exception 'Minh chứng hoặc ghi chú không hợp lệ.'; end if;
  if p_data->>'canh_bao'='true' and note='' then raise exception 'Nhập ghi chú khi kết luận cảnh báo.'; end if;

  perform pg_advisory_xact_lock_shared(hashtext('ipqc_btk:gia_cong:'||i.ma_sp));
  s:=ipqc_gc_station_standard(i.ma_sp,i.ngay_kiem,i.buoc);
  if s->>'status' not in ('ok','none') then raise exception '%',s->>'message'; end if;
  if s->>'status'='ok' then
    if jsonb_typeof(measurement) is distinct from 'object'
      or measurement->>'id_btk' is distinct from s->'btk'->>'id' then
      raise exception 'Tiêu chuẩn kích thước đã thay đổi hoặc chưa được nhập. Hãy mở lại lần kiểm.';
    end if;
    v_id:=ipqc_gc_luu_do(measurement||jsonb_build_object(
      'request_id',p_id,'ma_sp',i.ma_sp,'ma_may',i.ma_may,'ngay_kiem',i.ngay_kiem,'ca',i.ca));
    select not dat into found_ng from ipqc_gc_lan where id=v_id;
  elsif measurement is not null and measurement<>'null'::jsonb then
    raise exception 'Lần kiểm này không có tiêu chuẩn kích thước phù hợp.';
  end if;
  verdict:=case when appearance='NG' or found_ng then 'NG'
    when p_data->>'canh_bao'='true' then 'CANH_BAO' else 'OK' end;
  update ipqc_gc_inspection set id_lan=v_id,ngoai_quan=appearance,defect_codes=codes,pcs_ng=pcs,
    ket_qua=verdict,ghi_chu=note,evidence=photos,completed_at=clock_timestamp(),finish_hash=md5(p_data::text) where id=p_id;
  return verdict;
end;
$$;

revoke all on function public.ipqc_gc_begin(text,text,integer,timestamptz),public.ipqc_gc_open_sessions(),
  public.ipqc_gc_session_standard(uuid),public.ipqc_gc_finish(uuid,jsonb) from public,anon;
grant execute on function public.ipqc_gc_begin(text,text,integer,timestamptz),public.ipqc_gc_open_sessions(),
  public.ipqc_gc_session_standard(uuid),public.ipqc_gc_finish(uuid,jsonb) to authenticated;

create or replace view public.ipqc_gc_history with (security_invoker=true) as
  select i.id,i.ma_may,i.ma_sp,i.ca,i.ngay_kiem,i.buoc::text as cong_doan,
    i.started_at,i.completed_at,i.due_at,i.nguoi_kiem,i.ket_qua,i.ngoai_quan,i.defect_codes,i.pcs_ng,i.evidence,i.ghi_chu,i.id_lan
  from public.ipqc_gc_inspection i where i.completed_at is not null
  union all
  select g.id,g.ma_may,g.ma_sp,g.ca,coalesce(g.ngay_kiem,(g.thoi_diem at time zone 'Asia/Ho_Chi_Minh')::date),g.buoc_gia_cong,null,g.thoi_diem,null,g.nguoi_kiem,
    case when g.dat then 'OK' else 'NG' end,null,'{}'::text[],null,'{}'::text[],'',g.id
  from public.ipqc_gc_lan g where not exists(select 1 from public.ipqc_gc_inspection i where i.id_lan=g.id);
revoke all on public.ipqc_gc_history from public,anon,authenticated;
grant select on public.ipqc_gc_history to authenticated;
create or replace function public.ipqc_qc_history_filters(p_department text)
returns jsonb language sql stable security invoker set search_path = public as $$
  with scope as (
    select ma_may,ma_sp,nguoi_kiem,(thoi_diem_kiem_thuc_te at time zone 'Asia/Ho_Chi_Minh')::date as day
    from duc_ipqc_checkpoint where trang_thai='da_kiem' and p_department in ('','duc')
    union all
    select ma_may,ma_sp,nguoi_kiem,ngay_kiem from ipqc_gc_history where p_department in ('','gia_cong')
  )
  select jsonb_build_object('machines',coalesce(array_agg(distinct ma_may) filter (where nullif(ma_may,'') is not null),'{}'),
    'models',coalesce(array_agg(distinct ma_sp) filter (where nullif(ma_sp,'') is not null),'{}'),
    'inspectors',coalesce(array_agg(distinct nguoi_kiem) filter (where nullif(nguoi_kiem,'') is not null),'{}'),
    'days',coalesce(array_agg(distinct day order by day desc) filter (where day is not null),'{}')) from scope;
$$;
revoke all on function public.ipqc_qc_history_filters(text) from public,anon;
grant execute on function public.ipqc_qc_history_filters(text) to authenticated;
notify pgrst, 'reload schema';
commit;
