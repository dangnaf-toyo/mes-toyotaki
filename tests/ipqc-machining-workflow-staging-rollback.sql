-- Run only on STAGING. All generated machines, users, standards and inspection rows roll back.
begin;
set local lock_timeout='5s';
do $test$
declare person uuid; user_other uuid:=gen_random_uuid();
  marker text:='QA-'||left(gen_random_uuid()::text,8);
  model text:=marker||'-SP'; m1 text:=marker||'-A'; m2 text:=marker||'-B';
  day_vn date:=(now() at time zone 'Asia/Ho_Chi_Minh')::date; production_day date; shift text;
  qa record; qa_end record; rev bigint; jar uuid; after_id uuid; pending record;
  r text; source bigint; photo text; failed boolean; input jsonb; findings jsonb; cast_count bigint;
begin
  select user_id into strict person from user_roles where role='admin' order by user_id limit 1;
  insert into auth.users(id,email) values(user_other,user_other||'@example.invalid');
  insert into user_roles(user_id,role,email,username,full_name)
    values(user_other,'ipqc',user_other||'@example.invalid','qa_'||left(user_other::text,8),'QA IPQC')
    on conflict(user_id) do update set role='ipqc';
  select count(*) into cast_count from duc_ipqc_checkpoint;
  select d.ngay,k.ca into strict production_day,shift from (values(day_vn),(day_vn-1)) d(ngay)
    cross join (values('Ca ngày'),('Ca đêm')) k(ca)
    cross join lateral gc_khung_ca(d.ngay,k.ca) h where now()>=h.tu and now()<h.den and not gc_ca_da_ket(d.ngay,k.ca);
  insert into master_products(ma_sp,ten_sp) values(model,'QA IPQC Gia công');
  insert into master_machines(ma_may,bo_phan,loai_may,so_truc)
    values(m1,'Gia công - Sơn','Phay CNC',3),(m2,'Gia công - Sơn','Phay CNC',3);
  insert into cd_tram_hien_tai(id_tram,ngay,ca,cong_doan,ten_tram,ma_sp)
    values(m1,production_day,shift,'Gia Công',m1,model),(m2,production_day,shift,'Gia Công',m2,model);
  insert into master_cnc_routing(ma_sp,buoc,loai_may,cycle_time_s)
    values(model,10,'phay_3_truc',30),(model,20,'phay_3_truc',30);
  perform set_config('request.jwt.claim.sub',person::text,true);
  select * into strict qa from ipqc_gc_queue_v2() where ma_may=m1;
  if not qa.ngoai_ke_hoach then raise exception 'Unplanned open station missing'; end if;
  if qa.buoc is not null or qa.op_options<>array[1,2] then raise exception 'Ambiguous routing was guessed'; end if;
  failed:=false; begin perform ipqc_gc_start(m1,model,10,qa.due_at,'dinh_ky'); exception when raise_exception then failed:=true; end;
  if not failed then raise exception 'Unconfigured operation accepted'; end if;
  insert into gc_day_chuyen(ten,ds_may,ds_ma_sp) values(marker,array[m1,m2],array[model]);
  insert into gc_tem_buoc(tag_no,ma_sp,ma_may,loai_may,buoc,tong_buoc,id_tram,sl_vao,dc_may,dc_ten)
    values(marker,model,m2,'phay_3_truc',2,2,m2,4,array[m1,m2],marker);
  select * into strict qa from ipqc_gc_queue() where ma_may=m1;
  select * into strict qa_end from ipqc_gc_queue() where ma_may=m2;
  if qa.buoc<>1 or qa_end.buoc<>2 then raise exception 'Line tag operation mismatch'; end if;
  -- A line member with an actual open tag still appears when its station is absent.
  delete from cd_tram_hien_tai where id_tram=m1;
  select * into strict qa from ipqc_gc_queue_v2() where ma_may=m1;
  if qa.buoc<>1 or not qa.ngoai_ke_hoach or qa.trang_thai<>'chay' then raise exception 'Active machine without a station is missing'; end if;
  insert into cd_tram_hien_tai(id_tram,ngay,ca,cong_doan,ten_tram,ma_sp,kh_ca)
    values(m1,production_day,shift,'Gia Công',m1,model,40);
  select * into strict qa from ipqc_gc_queue_v2() where ma_may=m1;
  if qa.ngoai_ke_hoach then raise exception 'Planned machine marked as unplanned'; end if;
  insert into ipqc_btk(ma_sp,cong_doan,phien_ban,so_mau,dang_dung,trang_thai,ngay_hieu_luc,buoc_gia_cong)
    values(model,'gia_cong',marker,2,true,'da_duyet',day_vn-1,'OP 1') returning id into rev;
  insert into ipqc_btk_muc(id_btk,muc_no,ma_dac_tinh,hang_muc,kieu,danh_nghia,dung_sai_tren,dung_sai_duoi,
      co_mau,dung_sai_co_dau,don_vi)
    values(rev,1,'D1','Kích thước QA','so',0,0,-0.3,2,true,'mm');
  jar:=ipqc_gc_start(m1,model,1,qa.due_at,'dinh_ky');
  if ipqc_gc_session_standard(jar)->'btk'->>'id'<>rev::text then raise exception 'Wrong effective revision'; end if;
  failed:=false; begin perform ipqc_gc_finish(jar,'{}'); exception when raise_exception then failed:=true; end;
  if not failed then raise exception 'Incomplete inspection accepted'; end if;
  photo:=jar||'/qa.png';
  insert into storage.objects(bucket_id,name) values('ipqc-machining-evidence',photo);
  findings:=jsonb_build_object('id_btk',rev,'kq',jsonb_build_array(
    jsonb_build_object('muc_no',1,'mau',1,'gia_tri','-0.3'),
    jsonb_build_object('muc_no',1,'mau',2,'gia_tri','0.2','ma_cvt','QA-2')));
  input:=jsonb_build_object('measurement',findings,'ngoai_quan','NG','defect_codes',jsonb_build_array('GC01','GC03'),
    'pcs_ng',1,'so_shot_kiem',1,'ket_luan','NG','ghi_chu','QA xử lý lỗi',
    'evidence',jsonb_build_array(photo));
  failed:=false; begin perform ipqc_gc_finish(jar,input||'{"ket_luan":"OK"}'); exception when raise_exception then failed:=true; end;
  if not failed or exists(select 1 from ipqc_gc_lan where request_id=jar) then raise exception 'Wrong OK conclusion was committed'; end if;
  if ipqc_gc_finish(jar,input)<>'NG' or ipqc_gc_finish(jar,input)<>'NG' then raise exception 'Wrong NG conclusion or retry'; end if;
  select id_su_co into strict source from ipqc_gc_history where id=jar and so_shot_kiem=1 and so_mau_ngoai_quan is null and pcs_ng=1 and dieu_kien_may is null
    and failed_dimensions=array['Kích thước QA'];
  if source is null or (select count(*) from gc_su_co where id=source or dc_goc=source)<>2 then
    raise exception 'Expected existing quality stop flow, including the fixture line'; end if;
  perform set_config('request.jwt.claim.sub',user_other::text,true);
  if ipqc_gc_can_correct(jar) then raise exception 'Other inspector obtained correction rights'; end if;
  perform set_config('request.jwt.claim.sub',person::text,true);
  if ipqc_gc_correct_note(jar,0,'QA ghi chú đã bổ sung','QA ghi lại lý do')<>1 then raise exception 'Correction did not save'; end if;
  if not exists(select 1 from ipqc_gc_correction where id_inspection=jar and previous_note='QA xử lý lỗi') then
    raise exception 'Correction audit not found';
  end if;
  -- Simulate subsequent production acknowledgement (after the stop). Use
  -- current test timestamps for the queue window and roll back the whole fixture.
  update ipqc_gc_inspection set completed_at=now()-interval '10 seconds' where id=jar;
  update gc_su_co set gio_tro_lai=now()-interval '1 second' where id=source or dc_goc=source;
  select * into strict pending from ipqc_gc_queue() where ma_may=m1;
  if pending.check_type<>'sau_su_co' or pending.incident_id<>source then raise exception 'Post-incident inspection not queued'; end if;
  after_id:=ipqc_gc_start(m1,model,1,pending.due_at,'sau_su_co');
  if not exists(select 1 from ipqc_gc_inspection where id=after_id and id_su_co_nguon=source) then raise exception 'Missing source incident'; end if;
  input:=input||jsonb_build_object('ket_luan','CANH_BAO','so_shot_kiem',3,'evidence',jsonb_build_array(after_id||'/qa.png'));
  insert into storage.objects(bucket_id,name) values('ipqc-machining-evidence',after_id||'/qa.png');
  if ipqc_gc_finish(after_id,input)<>'CANH_BAO' then raise exception 'Warning handling failed'; end if;
  if not exists(select 1 from ipqc_gc_history where id=after_id and ket_qua='NG' and xu_ly='CANH_BAO' and id_su_co is null and so_shot_kiem=3)
    then raise exception 'Warning overwrote quality result'; end if;
  if (select count(*) from duc_ipqc_checkpoint)<>cast_count or has_function_privilege('authenticated','ipqc_gc_finish_measurement(uuid,jsonb)','EXECUTE')
    then raise exception 'Casting changed or predecessor is still externally callable'; end if;
end;
$test$;
select 'PASS routing/line, scoped standard, incomplete/false OK denial, NG stop/retry, photo, PCS, correction permissions and post-incident queue' as result;
rollback;
