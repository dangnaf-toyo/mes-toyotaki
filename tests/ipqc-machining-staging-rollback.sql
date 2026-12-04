-- Run only against the verified STAGING project, after the machining migration.
-- All fixtures, simulated evidence and inspection results are rolled back.
begin;
set local lock_timeout = '5s';
do $test$
declare
  actor uuid; second_user uuid; denied_user uuid;
  model text; other_model text; machine text; route_type text;
  day date := (now() at time zone 'Asia/Ho_Chi_Minh')::date;
  shift text; station text := 'IPQC-QA-'||gen_random_uuid(); revision bigint;
  row_due record; session_id uuid; visual_id uuid; result text; report uuid; evidence text;
  payload jsonb; invalid jsonb; data jsonb; legacy uuid; failed boolean;
  before_cast bigint; before_checks bigint;
begin
  select user_id into strict actor from user_roles where role='admin' order by user_id limit 1;
  second_user:=gen_random_uuid();
  denied_user:=gen_random_uuid();
  insert into auth.users(id,email) values
    (second_user,second_user||'@example.invalid'),(denied_user,denied_user||'@example.invalid');
  insert into user_roles(user_id,email,username,full_name,role) values
    (second_user,second_user||'@example.invalid','qa_'||left(second_user::text,8),'QA IPQC','ipqc'),
    (denied_user,denied_user||'@example.invalid','qa_'||left(denied_user::text,8),'QA IQC','iqc')
  on conflict(user_id) do update set role=excluded.role;
  select ma_may,gc_loai_may(ma_may) into strict machine,route_type from master_machines where bo_phan='Gia công - Sơn'
    and gc_loai_may(ma_may)='tien' and not exists (select 1 from cd_tram_hien_tai where ten_tram=ma_may and ngay>=day-1)
    order by ma_may limit 1;
  select p.ma_sp into strict model from master_products p where not exists(select 1 from ipqc_btk b where b.ma_sp=p.ma_sp)
    and not exists(select 1 from master_cnc_routing r where r.ma_sp=p.ma_sp) order by p.ma_sp limit 1;
  select p.ma_sp into strict other_model from master_products p where p.ma_sp<>model
    and not exists(select 1 from ipqc_btk b where b.ma_sp=p.ma_sp) order by p.ma_sp limit 1;
  select count(*) into before_cast from ipqc_do_lan;
  select count(*) into before_checks from duc_ipqc_checkpoint;
  select s.ca,d.ngay into strict shift,day from (values(day),(day-1)) d(ngay)
    cross join (values('Ca ngày'),('Ca đêm')) s(ca) cross join lateral gc_khung_ca(d.ngay,s.ca) k
    where now()>=k.tu and now()<k.den and not gc_ca_da_ket(d.ngay,s.ca);
  insert into cd_tram_hien_tai(id_tram,ngay,ca,cong_doan,ten_tram,ma_sp)
    values(station,day,shift,'Gia Công',machine,model);
  insert into master_cnc_routing(ma_sp,buoc,loai_may,cycle_time_s) values(model,2,route_type,30);
  insert into ipqc_btk(ma_sp,cong_doan,phien_ban,ngay_hieu_luc,so_mau,dang_dung,trang_thai,buoc_gia_cong)
    values(model,'gia_cong','QA OP 2',day-1,3,true,'da_duyet','OP 02') returning id into revision;
  insert into ipqc_btk(ma_sp,cong_doan,phien_ban,ngay_hieu_luc,so_mau,dang_dung,trang_thai,buoc_gia_cong)
    values(model,'gia_cong','QA Other OP',day-1,3,true,'da_duyet','OP 3'),
          (model,'gia_cong','QA Future',day+7,3,false,'da_duyet','OP 02');
  insert into ipqc_btk_muc(id_btk,muc_no,ma_dac_tinh,hang_muc,kieu,danh_nghia,dung_sai_tren,dung_sai_duoi,
     co_mau,dung_sai_co_dau,don_vi)
    values(revision,1,'PIN','Đặc tính kiểm thử','so',0,0,-0.3,3,true,'mm');
  perform set_config('request.jwt.claim.sub',actor::text,true);
  select * into strict row_due from ipqc_gc_due() x where x.id_tram=station;
  if row_due.buoc<>2 or row_due.ma_sp<>model or row_due.ca<>shift then raise exception 'Station/date/shift/routing mismatch'; end if;

  perform set_config('request.jwt.claim.sub',denied_user::text,true);
  failed:=false;
  begin perform ipqc_gc_begin(station,model,2,row_due.due_at); exception when insufficient_privilege then failed:=true; end;
  if not failed then raise exception 'Read-only QC started an inspection'; end if;
  perform set_config('request.jwt.claim.sub',actor::text,true);
  session_id:=ipqc_gc_begin(station,model,2,row_due.due_at);
  if ipqc_gc_begin(station,model,2,row_due.due_at)<>session_id then raise exception 'Duplicate start'; end if;
  if ipqc_gc_session_standard(session_id)->'btk'->>'id'<>revision::text then raise exception 'Wrong effective operation revision'; end if;
  if ipqc_gc_station_standard(model,day,null)->>'status'<>'ambiguous'
    or ipqc_gc_station_standard(model,day,404)->>'status'<>'none' then raise exception 'Unresolved/mismatching operation'; end if;
  perform set_config('request.jwt.claim.sub',second_user::text,true);
  failed:=false; begin perform ipqc_gc_begin(station,model,2,row_due.due_at); exception when raise_exception then failed:=true; end;
  if not failed or ipqc_gc_owns_open(session_id::text) then raise exception 'Other inspector took over open session'; end if;
  failed:=false; begin perform ipqc_gc_finish(session_id,'{}'); exception when insufficient_privilege then failed:=true; end;
  if not failed then raise exception 'Other inspector finished someone else''s session'; end if;
  perform set_config('request.jwt.claim.sub',actor::text,true);
  if not ipqc_gc_owns_open(session_id::text) then raise exception 'Owner upload denied'; end if;
  evidence:=session_id||'/qa.png';
  insert into storage.objects(bucket_id,name) values('ipqc-machining-evidence',evidence);
  data:=jsonb_build_object('id_btk',revision,'kq',jsonb_build_array(
    jsonb_build_object('muc_no',1,'mau',1,'gia_tri','-0.3'),
    jsonb_build_object('muc_no',1,'mau',2,'gia_tri','+0.0000000000000000001','ma_cvt','PIN-B'),
    jsonb_build_object('muc_no',1,'mau',3,'gia_tri','0')));
  payload:=jsonb_build_object('ngoai_quan','NG','defect_codes',jsonb_build_array('GC01','GC03','GC03'),
    'pcs_ng',1,'evidence',jsonb_build_array(evidence),'measurement',data);
  invalid:=jsonb_set(payload,'{measurement,kq,1,ma_cvt}','"CVT 1"');
  failed:=false; begin perform ipqc_gc_finish(session_id,invalid); exception when raise_exception then failed:=true; end;
  if not failed or exists(select 1 from ipqc_gc_lan where request_id=session_id) then raise exception 'CVT validation was not atomic'; end if;
  result:=ipqc_gc_finish(session_id,payload);
  if result<>'NG' or ipqc_gc_finish(session_id,payload)<>'NG' then raise exception 'Wrong verdict or retry result'; end if;
  select id_lan into strict report from ipqc_gc_history where id=session_id and ngoai_quan='NG'
    and pcs_ng=1 and defect_codes=array['GC01','GC03'] and completed_at>=started_at;
  if report is null or (select count(*) from ipqc_gc_history where id_lan=report)<>1 then raise exception 'Dimensional records double counted'; end if;
  if (select array_agg(dat order by mau) from ipqc_gc_kq where id_lan=report)<>array[true,false,true]
    or (select ma_cvt from ipqc_gc_kq where id_lan=report and mau=2) is distinct from 'PIN-B'
    or (select gia_tri from ipqc_gc_kq where id_lan=report and mau=2) is distinct from 0.0000000000000000001
    or (select ma_cvt from ipqc_gc_kq where id_lan=report and mau=1) is not null then raise exception 'Signed limits, precision or CVT labels wrong'; end if;
  if not exists (select 1 from ipqc_lan_tong_hop where id=report::text and cong_doan='gia_cong' and kq->1->>'ma_cvt'='PIN-B') then
    raise exception 'Missing machining chart measurements';
  end if;

  if not exists (select 1 from jsonb_array_elements(ipqc_do_du_lieu(model,null,null,null,'gia_cong')->'lan') l
    where l->>'id_checkpoint'=report::text and l->'kq'->1->>'ma_cvt'='PIN-B') then
    raise exception 'Missing measurements in the quality SPC RPC';
  end if;

  legacy:=ipqc_gc_luu_do(data||jsonb_build_object('request_id',gen_random_uuid(),'ma_sp',model,'ma_may',machine,'ca',shift));
  if not exists(select 1 from ipqc_gc_history where id=legacy and started_at is null and due_at is null) then raise exception 'Legacy history missing'; end if;
  update cd_tram_hien_tai set ma_sp=other_model where id_tram=station;
  select * into strict row_due from ipqc_gc_due() x where x.id_tram=station;
  visual_id:=ipqc_gc_begin(station,other_model,null,row_due.due_at);
  if ipqc_gc_session_standard(visual_id)->>'status'<>'none' then raise exception 'Missing standard was not reported'; end if;
  if ipqc_gc_finish(visual_id,'{"ngoai_quan":"OK","canh_bao":true,"ghi_chu":"QA warning"}')<>'CANH_BAO'
    or exists(select 1 from ipqc_gc_lan where request_id=visual_id) then raise exception 'Visual-only inspection or warning is incorrect'; end if;
  if (select count(*) from ipqc_gc_defect)<>21 or (select count(distinct nhom) from ipqc_gc_defect)<>8 then raise exception 'Incomplete defect catalog'; end if;
  if (select count(*) from ipqc_do_lan)<>before_cast or (select count(*) from duc_ipqc_checkpoint)<>before_checks
    then raise exception 'Casting records changed'; end if;
  if has_table_privilege('authenticated','public.ipqc_gc_inspection','INSERT,UPDATE,DELETE')
    or has_function_privilege('anon','public.ipqc_gc_begin(text,text,integer,timestamptz)','EXECUTE')
    or has_function_privilege('authenticated','public.ipqc_gc_luu_cvt(uuid,jsonb)','EXECUTE') then raise exception 'Direct mutation privileges'; end if;
  execute 'set local role authenticated';
  if (select count(*) from ipqc_gc_history where id in (session_id,visual_id,legacy))<>3
    or not (ipqc_qc_history_filters('gia_cong')->'machines') ? machine
    or not exists(select 1 from storage.objects where bucket_id='ipqc-machining-evidence' and name=evidence) then
    raise exception 'Authenticated history, facet or evidence policy did not apply';
  end if;
  execute 'reset role';
end;
$test$;
select 'PASS routing, effective OP/revision, owner/permissions, signed limits, CVT, defect/PCS, evidence RLS, history and SPC records' as result;
rollback;
