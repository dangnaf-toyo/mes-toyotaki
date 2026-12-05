-- STAGING only. Two isolated staffing roles and the fixture ticket are rolled back.
begin;
do $test$
declare responder uuid:=gen_random_uuid(); outsider uuid:=gen_random_uuid();
  key text:='QA-NCP-'||left(gen_random_uuid()::text,8); person text:='QA-'||left(responder::text,8);
  prior timestamptz:=now()-interval '1 minute'; newer timestamptz; payload jsonb; result jsonb; rejected boolean;
begin
  insert into auth.users(id,email) values(responder,responder||'@example.invalid'),(outsider,outsider||'@example.invalid');
  insert into user_roles(user_id,role,email,username,full_name) values
    (responder,'nhan_vien_oqc',responder||'@example.invalid',person,person),
    (outsider,'truong_ca',outsider||'@example.invalid','QA-'||left(outsider::text,8),'QA ngoài phiếu')
    on conflict(user_id) do update set role=excluded.role,full_name=excluded.full_name,username=excluded.username;

  insert into duc_ncp(id_ncp,trang_thai,rc_trang_thai_duyet,nguoi_mo_uid,nguoi_dam_nhiem_doi_sach,last_updated_at)
    values(key,'dang_sua','nhap',responder,person,prior) returning last_updated_at into prior;
  payload:=jsonb_build_object('p_id_ncp',key,'p_nguoi_dam_nhiem_doi_sach',person,'p_nguyen_nhan_phat_sinh','QA',
    'p_doi_sach_ps_tam_thoi',jsonb_build_array(jsonb_build_object('noi_dung','QA đối sách','id_doi_sach',gen_random_uuid())));
  perform set_config('role','authenticated',true);
  perform set_config('request.jwt.claim.sub',outsider::text,true);
  rejected:=false;
  begin perform ncp_legacy_plan_save(payload,prior); exception when insufficient_privilege then rejected:=true; end;
  if not rejected then raise exception 'Người ngoài phiếu lưu được đối sách'; end if;
  rejected:=false;
  begin perform duc_ncp_submit_root_cause_for_approval(key,null); exception when insufficient_privilege then rejected:=true; end;
  if not rejected then raise exception 'Vai trò ngoài phiếu gọi được RPC gửi duyệt cũ'; end if;

  perform set_config('request.jwt.claim.sub',responder::text,true);
  result:=ncp_legacy_plan_save(payload,prior);
  if not coalesce((result->>'ok')::boolean,false) then raise exception 'Không lưu được nháp đã phân công: %',result; end if;
  newer:=(result->>'last_updated_at')::timestamptz;
  if (select rc_trang_thai_duyet from duc_ncp where id_ncp=key) is distinct from 'nhap' then
    raise exception 'Lưu nháp làm thay đổi trạng thái duyệt';
  end if;
  rejected:=false;
  begin perform ncp_legacy_submit_countermeasures(key,newer-interval '1 second'); exception when serialization_failure then rejected:=true; end;
  if not rejected then raise exception 'Cho phép gửi duyệt từ phiên bản phiếu cũ'; end if;
  result:=ncp_legacy_submit_countermeasures(key,newer);
  if not coalesce((result->>'ok')::boolean,false) then raise exception 'Người được phân công không gửi được: %',result; end if;
  if (select rc_trang_thai_duyet from duc_ncp where id_ncp=key) is distinct from 'cho_duyet' then
    raise exception 'Phiếu không chuyển trạng thái sau khi chủ động gửi';
  end if;
end $test$;
select 'PASS NCP legacy: scope, independent draft/submit and stale review version' result;
rollback;
