-- STAGING only. Uses random fixtures inside a transaction and rolls back all rows.
begin;
do $check$
declare
  admin_id uuid; helper uuid:=gen_random_uuid(); marker text:='QA-'||left(gen_random_uuid()::text,8);
  model text:=marker||'-SP'; machine text:=marker||'-MC'; rev bigint; release_cast bigint;
  test_day date:=(now() at time zone 'Asia/Ho_Chi_Minh')::date;
  shift record; q record; sid uuid; followup uuid; report_id uuid; sc bigint;
  result jsonb; sample_results jsonb; payload jsonb; rejected boolean; first_no integer;
begin
  select user_id into strict admin_id from user_roles where role='admin' order by user_id limit 1;
  insert into auth.users(id,email) values(helper,helper||'@example.invalid');
  insert into user_roles(user_id,role,email,username,full_name)
  values(helper,'nhan_vien_oqc',helper||'@example.invalid',marker,'QA tham gia kiểm')
  on conflict(user_id) do update set role=excluded.role;
  perform set_config('request.jwt.claim.sub',admin_id::text,true);
  insert into master_products(ma_sp,ten_sp) values(model,'QA Chất lượng');
  insert into master_machines(ma_may,bo_phan,loai_may,so_truc) values(machine,'Gia công - Sơn','Phay CNC',3);
  select d.ngay,k.ca,h.tu into strict shift from (values(test_day),(test_day-1)) d(ngay)
    cross join (values('Ca ngày'),('Ca đêm')) k(ca)
    cross join lateral gc_khung_ca(d.ngay,k.ca) h
    where now()>=h.tu and now()<h.den and not gc_ca_da_ket(d.ngay,k.ca);
  insert into cd_tram_hien_tai(id_tram,ngay,ca,cong_doan,ten_tram,ma_sp)
    values(machine,shift.ngay,shift.ca,'Gia Công',machine,model);
  select * into strict q from ipqc_gc_queue_v2() where ma_may=machine;
  if q.trang_thai<>'cho_hang' or q.due_at is not null then raise exception 'Chờ hàng đang bị tính hạn'; end if;
  rejected:=false;
  begin perform ipqc_gc_start(machine,model,null,null,'dinh_ky'); exception when raise_exception then rejected:=true; end;
  if not rejected then raise exception 'Bắt đầu kiểm định kỳ khi chưa chạy'; end if;
  insert into gc_tem_buoc(tag_no,ma_sp,ma_may,loai_may,buoc,tong_buoc,id_tram,sl_vao,bat_dau)
    values(marker,model,machine,'phay_3_truc',1,1,machine,4,now()-interval '6 minutes');
  select * into strict q from ipqc_gc_queue_v2() where ma_may=machine;
  if q.buoc<>1 or q.trang_thai<>'chay' or q.due_at is null or not q.ngoai_ke_hoach then raise exception 'Máy chạy ngoài kế hoạch không được theo dõi'; end if;
  insert into gc_su_co(ma_may,id_tram,ngay,ca,ma_sp,loai_su_co,gio_phat_sinh,gio_tro_lai,van_de)
    values(machine,machine,shift.ngay,shift.ca,model,'D1',now()-interval '4 minutes',now()-interval '2 minutes','QA dừng sản xuất');
  if ipqc_gc_eligible_time(machine,model,now()-interval '6 minutes',now())<>interval '4 minutes'
    then raise exception 'Thời gian đủ điều kiện chưa trừ dừng sản xuất'; end if;
  insert into gc_su_co(ma_may,id_tram,ngay,ca,ma_sp,loai_su_co,gio_phat_sinh,van_de)
    values(machine,machine,shift.ngay,shift.ca,model,'D1',now()-interval '1 minute','QA dừng sản xuất') returning id into sc;
  select * into strict q from ipqc_gc_queue_v2() where ma_may=machine;
  if q.trang_thai<>'dung' or q.due_at is not null then raise exception 'Dừng sản xuất đang bị tính hạn'; end if;
  update gc_su_co set gio_tro_lai=now() where id=sc;
  insert into gc_su_co(ma_may,id_tram,ngay,ca,ma_sp,loai_su_co,gio_phat_sinh,van_de)
    values(machine,machine,shift.ngay,shift.ca,model,'B2 — Sự cố CL phôi đầu vào',now()-interval '1 minute','QA QC phôi') returning id into sc;
  select * into strict q from ipqc_gc_queue_v2() where ma_may=machine;
  if q.trang_thai<>'cho_qc' or q.check_type<>'sau_su_co' or q.incident_id is distinct from sc then
    raise exception 'Sự cố chất lượng phôi B2 bị xếp vào dừng sản xuất'; end if;
  update gc_su_co set huy_luc=now() where id=sc;

  result:=ipqc_gc_luu_tieu_chuan(jsonb_build_object('ma_sp',model,'phien_ban','A','buoc_gia_cong','OP 1','ma_ban_ve','QA',
    'ngay_hieu_luc',(test_day-1)::text,'dung_sai_co_dau',true,
    'muc',jsonb_build_array(
     '{"no_hien_thi":"Ø-A/1","muc_no":-1,"hang_muc":"PIN","kieu":"so","danh_nghia":0,"dung_sai_tren":0,"dung_sai_duoi":-0.3,"da_xac_nhan":true,"co_mau":2}'::jsonb,
     '{"no_hien_thi":"B.2","muc_no":-2,"hang_muc":"Lỗ","kieu":"so","danh_nghia":1,"dung_sai_tren":0.2,"dung_sai_duoi":-0.2,"da_xac_nhan":true,"co_mau":2}'::jsonb
    )));
  rev:=(result->>'id')::bigint;
  select muc_no into strict first_no from ipqc_btk_muc where id_btk=rev and no_hien_thi='Ø-A/1';
  if first_no<1 then raise exception 'Ký hiệu được dùng sai như ID'; end if;
  result:=ipqc_gc_luu_tieu_chuan(jsonb_build_object('ma_sp',model,'phien_ban','A','buoc_gia_cong','OP 1','ma_ban_ve','QA',
    'id_nguon',rev,'ngay_hieu_luc',(test_day-1)::text,'dung_sai_co_dau',true,
    'muc',jsonb_build_array(jsonb_build_object('no_hien_thi','Ø-A sửa','muc_no',first_no,'hang_muc','PIN','kieu','so',
      'danh_nghia',0,'dung_sai_tren',0,'dung_sai_duoi',-0.3,'da_xac_nhan',true,'co_mau',2),
      jsonb_build_object('no_hien_thi','B.2','muc_no',-2,'hang_muc','Lỗ','kieu','so','danh_nghia',1,
      'dung_sai_tren',0.2,'dung_sai_duoi',-0.2,'da_xac_nhan',true,'co_mau',2))));
  if not exists(select 1 from ipqc_btk_muc where id_btk=rev and no_hien_thi='Ø-A sửa' and muc_no=first_no) then
    raise exception 'Đổi No làm đổi ID nội bộ'; end if;
  update ipqc_btk set trang_thai='da_duyet',dang_dung=true where id=rev;

  result:=ipqc_duc_luu_bang_tuan_kiem(model,jsonb_build_object('phien_ban','A','muc',jsonb_build_array(
    '{"no_hien_thi":"LOT-A/2","muc_no":-1,"hang_muc":"Lotmark","kieu":"okng","tieu_chuan":"Rõ"}'::jsonb)),true);
  release_cast:=(result->>'id')::bigint;
  if not exists(select 1 from ipqc_btk_muc where id_btk=release_cast and no_hien_thi='LOT-A/2' and muc_no>0)
    then raise exception 'Ký hiệu Đúc chưa được lưu'; end if;

  perform set_config('role','authenticated',true);
  perform set_config('request.jwt.claim.sub',admin_id::text,true);
  if not ipqc_gc_active_account() then raise exception 'Admin đang hoạt động bị từ chối'; end if;
  sid:=ipqc_gc_start(machine,model,1,null,'dinh_ky');
  if ipqc_gc_read_draft(sid)->>'id' is distinct from sid::text then raise exception 'Admin không mở được phiên vừa tạo'; end if;
  if has_column_privilege('authenticated','public.ipqc_gc_inspection','draft_data','select')
    or has_function_privilege('anon','public.ipqc_gc_read_draft(uuid)','execute') then
    raise exception 'Bản nháp bị mở rộng quyền đọc ngoài RPC'; end if;
  perform set_config('request.jwt.claim.sub',helper::text,true);
  if not ipqc_gc_active_account() or ipqc_gc_start(machine,model,1,null,'dinh_ky')<>sid then
    raise exception 'Tài khoản MES thứ hai không tiếp tục được phiên Admin'; end if;
  if ipqc_gc_session_standard(sid)->'btk'->>'id'<>rev::text then raise exception 'Sai tiêu chuẩn'; end if;
  if ipqc_gc_save_draft(sid,0,'{"note":"1"}')<>1 then raise exception 'Chưa lưu bản nháp'; end if;
  perform set_config('request.jwt.claim.sub',admin_id::text,true);
  if ipqc_gc_start(machine,model,1,null,'dinh_ky')<>sid then raise exception 'Tạo trùng phiên'; end if;
  if not ipqc_gc_open_access(sid::text) or ipqc_gc_read_draft(sid)->'draft_data'->>'note' is distinct from '1' then
    raise exception 'Không đọc được bản nháp của phiên người khác'; end if;
  rejected:=false;
  begin perform ipqc_gc_save_draft(sid,0,'{"note":"2"}'); exception when serialization_failure then rejected:=true; end;
  if not rejected then raise exception 'Cho phép ghi đè bản nháp'; end if;
  if ipqc_gc_save_draft(sid,1,'{"note":"2"}')<>2 then raise exception 'Chưa cập nhật bản nháp'; end if;
  rejected:=false;
  begin perform ipqc_gc_finish_shared(sid,2,'{"appearance":{},"handling":"AUTO"}'); exception when raise_exception then rejected:=true; end;
  if not rejected then raise exception 'Chấp nhận kết luận khi chưa kiểm'; end if;

  sample_results:=jsonb_build_array(jsonb_build_object('muc_no',first_no,'mau',2,'gia_tri','0.2','ma_cvt','CVT-QA'));
  payload:=jsonb_build_object('measurement',jsonb_build_object('id_btk',rev,'kq',sample_results),'appearance',
    '{"1":{"mark":"NG","codes":["GC01"],"note":"QA","photos":[]}}'::jsonb,'handling','AUTO');
  if ipqc_gc_finish_shared(sid,2,payload)<>'NG' or ipqc_gc_finish_shared(sid,2,payload)<>'NG' then
    raise exception 'Sai kết luận tự động hoặc không lưu lặp an toàn'; end if;
  select i.id_lan into strict report_id from ipqc_gc_inspection i where i.id=sid and i.id_su_co is not null
    and i.so_shot_kiem is null and i.dieu_kien_may is null and i.pcs_ng is null;
  if (select count(*) from ipqc_gc_kq where id_lan=report_id)<>1 or not exists(
      select 1 from ipqc_gc_kq where id_lan=report_id and mau=2 and gia_tri=0.2 and not dat and ma_cvt='CVT-QA')
    then raise exception 'Mất kết quả đo một phần hoặc ghi kết quả ô chưa kiểm'; end if;
  if (select count(distinct actor_id) from ipqc_gc_session_history h where h.session_id=sid)<>2
    then raise exception 'Không lưu lịch sử nhiều người'; end if;
  select * into strict q from ipqc_gc_queue_v2() where ma_may=machine;
  if q.trang_thai<>'cho_qc' or q.check_type<>'sau_su_co' then raise exception 'Bỏ sót máy dừng do chất lượng'; end if;
  if jsonb_array_length(ipqc_gc_ng_history(machine,model,1))<>1 then raise exception 'Không tìm thấy lịch sử NG đúng công đoạn'; end if;
  followup:=ipqc_gc_start(machine,model,1,q.due_at,'sau_su_co');
  payload:=jsonb_build_object('appearance','{"1":{"mark":"OK","codes":[],"note":"","photos":[]}}'::jsonb,'handling','AUTO',
    'recurrence',jsonb_build_object(sid||':size:'||first_no,'khong_tai_phat'));
  rejected:=false;
  begin perform ipqc_gc_finish_shared(followup,0,payload); exception when raise_exception then rejected:=true; end;
  if not rejected then raise exception 'Xác nhận không tái phát với hạng mục chưa đo'; end if;
  payload:=payload||jsonb_build_object('recurrence',jsonb_build_object(sid||':defect:GC01','khong_tai_phat'));
  if ipqc_gc_finish_shared(followup,0,payload)<>'OK' then raise exception 'Kết luận ngoại quan sai'; end if;
  if not exists(select 1 from ipqc_gc_session_history h where h.session_id=followup and h.action='finish'
    and h.after_data->'recurrence' ? (sid||':defect:GC01')) then
    raise exception 'Xác nhận tái phát không được lưu theo kết quả ngoại quan'; end if;
end $check$;
select 'PASS authenticated Admin start, actual production clock, non-quality pauses, shared draft, audit, partial NG, and recurrence' result;
rollback;
