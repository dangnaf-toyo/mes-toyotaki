-- =============================================================================
-- T425b (02/12/2026): thay danh sách LOẠI cứng ['A1','A2','A3','B1','B2','C3','E1','F1'] bằng
-- duc_su_co_can_ipqc(loai, van_de) ở 5 hàm. Chạy SAU T425a. Prod + staging.
-- =============================================================================

-- 1) Trạng thái IPQC của 1 sự cố (dùng bởi đóng sự cố, điều kiện đóng, đóng F1, sửa/xoá).
create or replace function public.duc_ipqc_trang_thai_su_co_ts(p_ma_may text, p_loai text, p_gio timestamp with time zone, p_id_su_co text)
 returns jsonb
 language plpgsql
 stable security definer
 set search_path to 'public'
as $function$
declare v_kq text; v_luc timestamptz; v_cp text; v_sc text; v_ng text;
begin
  if p_gio is null or not duc_su_co_can_ipqc(p_loai, duc_su_co_van_de(p_id_su_co)) then
    return jsonb_build_object('can_ipqc', false, 'ok', true);
  end if;
  select k.ket_qua, k.luc, k.id_checkpoint, k.id_su_co_kiem, k.nguoi_kiem into v_kq, v_luc, v_cp, v_sc, v_ng
    from duc_ipqc_kiem_cua_su_co(p_ma_may, p_gio, p_id_su_co, p_loai) k
   order by k.luc desc limit 1;
  return jsonb_build_object('can_ipqc', true, 'ok', coalesce(v_kq in ('OK', 'CANH_BAO'), false),
                            'ket_qua', v_kq, 'id_su_co', p_id_su_co, 'luc', v_luc,
                            'id_checkpoint', v_cp, 'id_su_co_kiem', v_sc, 'nguoi_kiem', v_ng);
end $function$;

-- 2) Tạo check point: sự cố không cần IPQC → không tạo (trước đây mở sự cố loại nào cũng tạo).
create or replace function public.duc_request_ipqc_check(p_id_dong text, p_loai_kiem text, p_id_su_co_goc text default null::text, p_moc_cho_override timestamp with time zone default null::timestamp with time zone)
 returns jsonb
 language plpgsql
 security definer
as $function$
declare
  v_cht record;
  v_dup int;
  v_id text;
  v_goc text;
  v_n int := 1;
  v_han_kiem timestamptz;
  v_last_check timestamptz;
  v_cho record;
begin
  select ma_may, ma_sp, ngay, ca, phuong_an_ca into v_cht from duc_ca_hien_tai where id_dong = p_id_dong;
  if not found then return jsonb_build_object('ok', false, 'reason', 'khong_tim_thay_dong'); end if;
  if v_cht.ma_sp is null or v_cht.ma_sp = '' then return jsonb_build_object('ok', false, 'reason', 'dong_khong_co_sp'); end if;

  -- T425: chỉ sự cố có vấn đề cần IPQC (danh mục duc_su_co_mau.can_ipqc) mới có check point.
  if p_loai_kiem = 'sau_su_co' and p_id_su_co_goc is not null
     and not duc_su_co_can_ipqc(
           coalesce(duc_su_co_loai_dang_mo(p_id_su_co_goc),
                    (select l.loai_su_co from duc_su_co_log l where l.id_su_co = p_id_su_co_goc order by l.thoi_diem_luu desc limit 1)),
           duc_su_co_van_de(p_id_su_co_goc)) then
    return jsonb_build_object('ok', false, 'reason', 'khong_can_ipqc');
  end if;

  -- T399: dòng đã có check point sau sự cố / đổi khuôn đang chờ → gộp sự cố mới vào check point đó.
  if p_loai_kiem = 'sau_su_co' and p_id_su_co_goc is not null then
    select id_checkpoint, loai_kiem, id_su_co_goc, id_su_co_kem into v_cho
      from duc_ipqc_checkpoint
     where id_dong = p_id_dong and trang_thai = 'cho_kiem' and loai_kiem in ('sau_su_co', 'doi_khuon')
     order by thoi_diem_tao limit 1 for update;
    if found then
      if v_cho.id_su_co_goc = p_id_su_co_goc or p_id_su_co_goc = any(v_cho.id_su_co_kem) then
        return jsonb_build_object('ok', false, 'reason', 'da_co_checkpoint_cho_kiem', 'id_checkpoint', v_cho.id_checkpoint);
      end if;
      if v_cho.loai_kiem = 'sau_su_co' and v_cho.id_su_co_goc is null then
        update duc_ipqc_checkpoint set id_su_co_goc = p_id_su_co_goc where id_checkpoint = v_cho.id_checkpoint;
      else
        update duc_ipqc_checkpoint set id_su_co_kem = array_append(id_su_co_kem, p_id_su_co_goc) where id_checkpoint = v_cho.id_checkpoint;
      end if;
      return jsonb_build_object('ok', true, 'gop', true, 'id_checkpoint', v_cho.id_checkpoint);
    end if;
  end if;

  select count(*) into v_dup from duc_ipqc_checkpoint
    where id_dong = p_id_dong and loai_kiem = p_loai_kiem and trang_thai = 'cho_kiem';
  if v_dup > 0 then return jsonb_build_object('ok', false, 'reason', 'da_co_checkpoint_cho_kiem'); end if;

  -- Sự cố / đổi khuôn / sau thay đổi (T307) ưu tiên hơn định kỳ: nuốt luôn checkpoint 'dinh_ky'
  -- đang chờ của cùng dòng (thường là dòng định kỳ IPQC bấm vào rồi bỏ dở).
  if p_loai_kiem in ('sau_su_co', 'doi_khuon', 'sau_thay_doi') then
    update duc_ipqc_checkpoint
      set trang_thai = 'het_hieu_luc'
      where id_dong = p_id_dong and loai_kiem = 'dinh_ky' and trang_thai = 'cho_kiem';
  end if;

  -- Mốc bắt đầu tính "trễ": không bao giờ lùi trước lần kiểm HOÀN THÀNH gần
  -- nhất của chính dòng này (kiểm sự cố / đổi khuôn cũng là kiểm định kỳ).
  select max(thoi_diem_kiem_thuc_te) into v_last_check
    from duc_ipqc_checkpoint
    where id_dong = p_id_dong and trang_thai = 'da_kiem';

  v_han_kiem := coalesce(p_moc_cho_override, now());
  if v_last_check is not null and v_han_kiem < v_last_check then
    v_han_kiem := v_last_check;
  end if;
  if v_han_kiem > now() then
    v_han_kiem := now();
  end if;

  v_goc := 'IPQC_' || to_char(now() at time zone 'Asia/Ho_Chi_Minh', 'DDMMYYYY_HH24MISS')
    || '_' || duc_normalize_name(v_cht.ma_may) || '_' || p_loai_kiem;
  v_id := v_goc;
  -- T328: nhiều dòng cùng máy trong cùng 1 giây (khuôn nhiều mã) → thêm đuôi _2, _3...
  while exists (select 1 from duc_ipqc_checkpoint where id_checkpoint = v_id) loop
    v_n := v_n + 1;
    v_id := v_goc || '_' || v_n;
  end loop;

  insert into duc_ipqc_checkpoint (
    id_checkpoint, id_dong, ma_may, ma_sp, ngay, ca, phuong_an_ca, loai_kiem,
    id_su_co_goc, thoi_diem_tao, han_kiem, trang_thai
  ) values (
    v_id, p_id_dong, v_cht.ma_may, v_cht.ma_sp, v_cht.ngay, v_cht.ca, v_cht.phuong_an_ca,
    p_loai_kiem, p_id_su_co_goc, now(), v_han_kiem, 'cho_kiem'
  );

  return jsonb_build_object('ok', true, 'id_checkpoint', v_id);
end;
$function$;

-- 3) Sửa sự cố đang mở: chặn đổi sang vấn đề không cần IPQC khi chưa OK; đổi xong thì
--    gỡ check point (hết cần) hoặc tạo check point (mới cần).
create or replace function public.duc_edit_open_incident(p_id_dong text, p_loai text, p_gio_phat_sinh timestamp with time zone, p_van_de text, p_noi_dung_xu_ly text, p_dam_nhiem text, p_user text)
 returns jsonb
 language plpgsql
 security definer
as $function$
declare v_row record; v_new_version bigint; v_now timestamptz := now(); v_can_cu boolean; v_can_moi boolean;
begin
  select * into v_row from duc_ca_hien_tai where id_dong = p_id_dong;
  if not found then return jsonb_build_object('ok', false, 'error', 'Không tìm thấy dòng: ' || p_id_dong); end if;
  if v_row.open_gio_phat_sinh is null then return jsonb_build_object('ok', false, 'error', 'Dòng này không có sự cố đang mở để sửa'); end if;
  if p_gio_phat_sinh is not null and p_gio_phat_sinh > now() + interval '1 minute' then
    return jsonb_build_object('ok', false, 'error', 'Giờ phát sinh không được ở tương lai');
  end if;

  v_can_cu := duc_su_co_can_ipqc(v_row.open_loai_su_co, v_row.open_van_de);
  v_can_moi := duc_su_co_can_ipqc(coalesce(p_loai, v_row.open_loai_su_co), coalesce(p_van_de, v_row.open_van_de));

  -- T170/T425: không cho đổi sự cố cần IPQC (chưa OK) sang loại / vấn đề không cần IPQC, trừ QC Manager / admin
  if v_can_cu and not v_can_moi
     and not (duc_ipqc_trang_thai_su_co(p_id_dong)->>'ok')::boolean and not public.has_role('admin', 'qc_manager') then
    return jsonb_build_object('ok', false, 'error',
      '⛔ Sự cố đang mở bắt buộc IPQC OK / Cảnh báo — không đổi sang loại / vấn đề không cần IPQC khi chưa có kết quả OK / Cảnh báo. Nếu chọn nhầm, nhờ QC Manager / admin sửa.');
  end if;

  v_new_version := coalesce(v_row.version, 0) + 1;
  update duc_ca_hien_tai set
    open_loai_su_co = coalesce(p_loai, open_loai_su_co),
    open_gio_phat_sinh = coalesce(p_gio_phat_sinh, open_gio_phat_sinh),
    open_van_de = coalesce(p_van_de, open_van_de),
    open_noi_dung_xu_ly = coalesce(p_noi_dung_xu_ly, open_noi_dung_xu_ly),
    open_dam_nhiem = coalesce(p_dam_nhiem, open_dam_nhiem),
    version = v_new_version, last_updated_by = p_user, last_updated_at = v_now
  where id_dong = p_id_dong;

  if v_row.open_id_su_co is not null and v_can_cu <> v_can_moi then
    begin
      if v_can_moi then
        perform duc_request_ipqc_check(p_id_dong, 'sau_su_co', v_row.open_id_su_co, coalesce(p_gio_phat_sinh, v_row.open_gio_phat_sinh));
      else
        perform duc_ipqc_go_su_co(v_row.open_id_su_co,
          '[T425: sự cố ' || v_row.open_id_su_co || ' đổi sang vấn đề không cần IPQC — tự hết hiệu lực]');
      end if;
    exception when others then raise warning 'T425 cập nhật check point lỗi (bỏ qua): %', sqlerrm;
    end;
  end if;

  return jsonb_build_object('ok', true, 'version', v_new_version);
end;
$function$;

-- 4) Giao QC: chỉ sự cố có vấn đề cần IPQC.
create or replace function public.duc_giao_qc_x(p_id_dong text, p_id_su_co text, p_user text, p_noi_dung text default null::text, p_dam_nhiem text default null::text)
 returns jsonb
 language plpgsql
 security definer
 set search_path to 'public'
as $function$
declare
  c record; v_id text; v_loai text; v_gio timestamptz; v_chinh boolean; v_xl text; v_dn text; v_vd text;
  v_lan_cuoi timestamptz; v_kq_sau text; v_lan int; v_now timestamptz := now(); v_ct_loi text;
  v_nd text := nullif(trim(coalesce(p_noi_dung, '')), ''); v_dn_moi text := nullif(trim(coalesce(p_dam_nhiem, '')), '');
begin
  if auth.uid() is null then return jsonb_build_object('ok', false, 'error', 'Cần đăng nhập'); end if;
  select * into c from duc_ca_hien_tai where id_dong = p_id_dong;
  if not found or c.open_gio_phat_sinh is null then
    return jsonb_build_object('ok', false, 'error', 'Dòng này không có sự cố đang mở — tải lại trang.');
  end if;
  v_chinh := p_id_su_co is null or p_id_su_co = coalesce(c.open_id_su_co, '');
  if v_chinh then
    v_id := c.open_id_su_co; v_loai := c.open_loai_su_co; v_gio := c.open_gio_phat_sinh;
    v_xl := c.open_noi_dung_xu_ly; v_dn := c.open_dam_nhiem; v_vd := c.open_van_de;
  else
    select id_su_co, loai_su_co, gio_phat_sinh, noi_dung_xu_ly, dam_nhiem, van_de into v_id, v_loai, v_gio, v_xl, v_dn, v_vd
      from duc_su_co_mo_them where id_dong = p_id_dong and id_su_co = p_id_su_co;
    if not found then return jsonb_build_object('ok', false, 'error', 'Không tìm thấy sự cố ' || p_id_su_co || ' đang mở — tải lại trang.'); end if;
  end if;
  if v_id is null then return jsonb_build_object('ok', false, 'error', 'Sự cố chưa có mã nên chưa giao QC được.'); end if;
  if not duc_su_co_can_ipqc(v_loai, v_vd) then
    return jsonb_build_object('ok', false, 'error', 'Vấn đề này không cần IPQC xác nhận — bấm "Xong" để đóng.');
  end if;

  if left(coalesce(v_loai, ''), 2) in ('A2', 'B1', 'F1') then
    v_ct_loi := duc_khuon_ct_kiem('xlbt', v_id, 'giao_qc');
    if v_ct_loi is not null then return jsonb_build_object('ok', false, 'chan_ct', true, 'error', v_ct_loi); end if;
  end if;

  select max(thoi_diem) into v_lan_cuoi from duc_su_co_giao_qc where id_su_co = v_id;
  if v_lan_cuoi is not null then
    select k.ket_qua into v_kq_sau from duc_ipqc_kiem_cua_su_co(c.ma_may, v_gio, v_id) k
     where k.luc > v_lan_cuoi order by k.luc desc limit 1;
    if v_kq_sau is null then
      return jsonb_build_object('ok', false, 'error', 'Đã giao QC lúc '
        || to_char(v_lan_cuoi at time zone 'Asia/Ho_Chi_Minh', 'HH24:MI') || ' — đang chờ IPQC kiểm.');
    end if;
    if v_kq_sau in ('OK', 'CANH_BAO') then
      return jsonb_build_object('ok', false, 'error', 'IPQC đã kiểm đạt (' || v_kq_sau || ') — bấm "Xong" để kết thúc sự cố.');
    end if;
  end if;

  if v_nd is not null or (v_dn_moi is not null and coalesce(trim(v_dn), '') = '') then
    v_xl := concat_ws(E'\n', nullif(trim(coalesce(v_xl, '')), ''), v_nd);
    v_dn := coalesce(nullif(trim(coalesce(v_dn, '')), ''), v_dn_moi);
    if v_chinh then
      update duc_ca_hien_tai set open_noi_dung_xu_ly = v_xl, open_dam_nhiem = v_dn where id_dong = p_id_dong;
    else
      update duc_su_co_mo_them set noi_dung_xu_ly = v_xl, dam_nhiem = v_dn where id_dong = p_id_dong and id_su_co = v_id;
    end if;
  end if;
  if coalesce(trim(v_xl), '') = '' or coalesce(trim(v_dn), '') = '' then
    return jsonb_build_object('ok', false,
      'thieu_xu_ly', coalesce(trim(v_xl), '') = '', 'thieu_dam_nhiem', coalesce(trim(v_dn), '') = '',
      'error', '⛔ Chưa có ' || concat_ws(' và ',
        case when coalesce(trim(v_xl), '') = '' then 'nội dung xử lý' end,
        case when coalesce(trim(v_dn), '') = '' then 'người đảm nhiệm' end) || ' — nhập trước khi giao QC.');
  end if;

  insert into duc_su_co_giao_qc (id_su_co, id_dong, ma_may, thoi_diem, nguoi, nguoi_uid)
  values (v_id, p_id_dong, c.ma_may, v_now, coalesce(nullif(duc_su_co_nguoi_hien_tai(), ''), p_user, ''), auth.uid());
  select count(*) into v_lan from duc_su_co_giao_qc where id_su_co = v_id;

  insert into duc_su_co_nhat_ky (id_su_co, su_kien, id_dong, ngay, ca, du_lieu, nguoi, nguoi_uid, nguon)
  values (v_id, 'giao_qc', p_id_dong, c.ngay, c.ca, jsonb_build_object('lan', v_lan, 'loai', v_loai),
          coalesce(nullif(duc_su_co_nguoi_hien_tai(), ''), p_user, ''), auth.uid(), '/rpc/duc_giao_qc_x');

  begin
    perform cv_pd_gui(cv_pd_ds_role(array['ipqc']), 'ipqc', 'giao_mau', 'giao_qc:' || c.ma_may || ':' || v_id, 'ipqc.html',
      '📦 Máy ' || c.ma_may || ' đã hoàn thành mẫu sau sự cố ' || coalesce(v_loai, '') ||
      case when v_lan > 1 then ' (giao lại lần ' || v_lan || ')' else '' end || ' — mời IPQC đến máy kiểm ngay.', true);
  exception when others then raise warning 'duc_giao_qc_x thông báo: %', sqlerrm;
  end;

  begin
    perform duc_request_ipqc_check(p_id_dong, 'sau_su_co', v_id, null);   -- T399: tự gộp nếu đã có check point chờ
  exception when unique_violation then null;
  end;

  return jsonb_build_object('ok', true, 'id_su_co', v_id, 'thoi_diem', v_now, 'lan', v_lan);
end $function$;

-- 5) Sửa sự cố đã đóng: chặn giờ trở lại sớm hơn IPQC OK chỉ khi vấn đề cần IPQC (thay đúng 1 điều kiện).
do $$
declare d text;
begin
  d := pg_get_functiondef('public.duc_edit_incident(text,text,timestamptz,timestamptz,text,text,text,text,text)'::regprocedure);
  d := replace(d,
    $x$left(coalesce(nullif(p_loai_su_co, ''), v_row.loai_su_co, ''), 2) = any(array['A1','A2','A3','B1','B2','C3','E1','F1'])$x$,
    $x$duc_su_co_can_ipqc(coalesce(nullif(p_loai_su_co, ''), v_row.loai_su_co), coalesce(p_van_de, v_row.van_de))$x$);
  if position('duc_su_co_can_ipqc' in d) = 0 then raise exception 'T425: không tìm thấy điều kiện cần thay trong duc_edit_incident'; end if;
  execute d;
end $$;

-- 6) Check point "sau sự cố" ĐANG CHỜ mà mọi sự cố trong đó không cần IPQC → hết hiệu lực.
update public.duc_ipqc_checkpoint cp
   set trang_thai = 'het_hieu_luc',
       ghi_chu = concat_ws(E'\n', nullif(cp.ghi_chu, ''), '[T425: sự cố không cần IPQC theo danh mục — tự hết hiệu lực]')
 where cp.trang_thai = 'cho_kiem' and cp.loai_kiem = 'sau_su_co' and cp.id_su_co_goc is not null
   and not exists (select 1 from duc_ipqc_inspection_session ss where ss.checkpoint_id = cp.id_checkpoint and ss.completed_at is null)
   and not exists (
     select 1 from unnest(array[cp.id_su_co_goc] || cp.id_su_co_kem) s(id)
      where s.id is not null and duc_su_co_can_ipqc(
              coalesce(duc_su_co_loai_dang_mo(s.id),
                       (select l.loai_su_co from duc_su_co_log l where l.id_su_co = s.id order by l.thoi_diem_luu desc limit 1)),
              duc_su_co_van_de(s.id)));
