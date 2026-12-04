-- T445 (04/12/2026): sự cố Đúc không còn treo nhiều ngày (điều tra 04/12: 45 ngày có 7 sự cố phải dùng
-- quyền admin đóng; DC 11 / Cắt gate 8002 mở 1,5–2 ngày trong khi máy vẫn chạy vượt KH → ~122 giờ dừng ảo).
--
-- A. "▶ Chạy lại": sự cố cần IPQC đã GIAO MẪU, đang chờ IPQC → trưởng ca bấm Chạy lại: giờ dừng ghi vào
--    duc_su_co_log tới lúc chạy lại (báo cáo / OEE đúng ngay), sự cố chuyển sang bảng duc_su_co_cho_ipqc.
--    IPQC kiểm OK / Cảnh báo → tự đóng ('ok'); NG → khép 'ng' (IPQC tự mở sự cố F1 mới nếu máy không có
--    sự cố khác — duc_submit_ipqc_check). Admin / QC Manager / QLBP Thiết bị đóng vượt được ('vuot').
-- B. Nhắc tăng dần khi mẫu đã giao mà IPQC chưa kiểm: 30' IPQC → 60' QC Manager + Trưởng ca → 120' GĐSX,
--    từ 2 giờ trở đi mỗi giờ nhắc lại IPQC + QC Manager.
-- C. Phiếu kiểm sau sự cố bị mất (bị đóng tồn đọng / hết hiệu lực / nằm ở dòng ca cũ) khi sự cố còn chờ
--    → tự tạo lại / chuyển sang dòng đang chạy (duc_ipqc_giu_checkpoint_su_co, cron 10 phút).
-- D. Sự cố cần IPQC mở quá 2 giờ chưa giao QC → nhắc Trưởng ca + QLBP Đúc mỗi 2 giờ; sự cố mở từ ca trước mà
--    ca này đã có sản lượng → nhắc "Giao QC rồi ▶ Chạy lại".
-- E. duc_su_co_ghi_log_theo_ca: giờ trở lại rơi vào ca trước ca của dòng → neo chuỗi ca đúng ca chứa giờ đó
--    (trước đây các ca giữa bị cộng nguyên ca dừng).
-- Chạy được nhiều lần. Chạy theo 4 phần (mỗi phần 1 lượt).

-- ═══════════════════════════ PHẦN 1 ═══════════════════════════
create table if not exists public.duc_su_co_cho_ipqc (
  id_su_co        text primary key,
  ma_may          text not null,
  ma_sp           text,
  id_dong         text,
  loai_su_co      text,
  van_de          text,
  dam_nhiem       text,
  gio_phat_sinh   timestamptz not null,
  gio_chay_lai    timestamptz not null,
  id_ban_ghi_cuoi text,
  nguoi_chay_lai  text,
  nguoi_uid       uuid,
  tao_luc         timestamptz not null default now(),
  trang_thai      text not null default 'cho' check (trang_thai in ('cho', 'ok', 'ng', 'vuot')),
  dong_luc        timestamptz,
  ket_qua_ipqc    text,
  luc_ipqc        timestamptz,
  nguoi_dong      text,
  ghi_chu_dong    text
);
create index if not exists duc_su_co_cho_ipqc_cho on public.duc_su_co_cho_ipqc (ma_may) where trang_thai = 'cho';
alter table public.duc_su_co_cho_ipqc enable row level security;
drop policy if exists duc_su_co_cho_ipqc_doc on public.duc_su_co_cho_ipqc;
create policy duc_su_co_cho_ipqc_doc on public.duc_su_co_cho_ipqc for select to authenticated using (true);
revoke all on public.duc_su_co_cho_ipqc from public, anon, authenticated;
grant select on public.duc_su_co_cho_ipqc to authenticated;

alter table public.duc_su_co_nhat_ky drop constraint if exists duc_su_co_nhat_ky_su_kien_check;
alter table public.duc_su_co_nhat_ky add constraint duc_su_co_nhat_ky_su_kien_check check (su_kien = any (array[
  'mo', 'cap_nhat', 'chuyen_ca', 'dong', 'sua_sau_dong', 'xoa', 'giao_qc', 'tu_choi_dong', 'ipqc_ng', 'chay_lai', 'ipqc_tao_lai']));

-- Sự cố "còn mở" gồm cả sự cố đã chạy lại, đang chờ IPQC (phiếu kiểm không bị dọn mồ côi).
create or replace function public.duc_su_co_con_mo(p_id_su_co text)
returns boolean language sql stable security definer set search_path = public as $$
  select p_id_su_co is not null and (
    exists (select 1 from duc_ca_hien_tai c where c.open_id_su_co = p_id_su_co)
    or exists (select 1 from duc_su_co_mo_them t where t.id_su_co = p_id_su_co)
    or exists (select 1 from duc_su_co_cho_ipqc q where q.id_su_co = p_id_su_co and q.trang_thai = 'cho'));
$$;

-- E: neo chuỗi ca vào ca chứa giờ trở lại.
create or replace function public.duc_su_co_ghi_log_theo_ca(p_id_dong text, p_gio_tro_lai timestamptz, p_noi_dung text, p_dam_nhiem text, p_truong_ca text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_cht record; v_seg record; v_tong_seg int; v_hien int; v_idx int := 0;
  v_ids text[] := '{}'; v_tong_phut int := 0; v_last text; v_id text; v_nd text; v_ksx boolean; v_id_su_co text; v_phut int;
  v_ngay date; v_ca text; v_win jsonb; v_prev jsonb; v_guard int := 0;
begin
  select ngay, ca, phuong_an_ca, ma_may, ma_sp, ten_sp, so_khuon, open_loai_su_co, open_gio_phat_sinh, open_van_de, open_id_su_co
  into v_cht from public.duc_ca_hien_tai where id_dong = p_id_dong;
  if not found or v_cht.open_gio_phat_sinh is null then raise exception 'Dòng % không có sự cố đang mở', p_id_dong; end if;
  v_id_su_co := coalesce(v_cht.open_id_su_co, public.duc_make_id_su_co(v_cht.ma_may, v_cht.open_gio_phat_sinh));

  -- T445: giờ trở lại thuộc ca trước (vd "Chạy lại" chọn giờ của ca trước) → lùi mốc cuối về đúng ca đó.
  v_ngay := v_cht.ngay; v_ca := v_cht.ca;
  loop
    v_win := public.duc_get_shift_window(v_ngay, v_cht.phuong_an_ca, v_ca);
    exit when v_win is null or p_gio_tro_lai > (v_win->>'start')::timestamptz
           or v_cht.open_gio_phat_sinh >= (v_win->>'start')::timestamptz;
    v_prev := public.duc_get_prev_shift(v_ngay, v_ca, v_cht.phuong_an_ca);
    exit when v_prev is null;
    v_ngay := (v_prev->>'ngay')::date; v_ca := v_prev->>'ca';
    v_guard := v_guard + 1;
    exit when v_guard > 20;
  end loop;

  -- Số phần sẽ ghi (bỏ phần giữa rơi vào ca không SX — R14)
  select count(*), count(*) filter (where not (public.duc_ca_khong_sx(s.ngay, v_cht.ma_may) and rn < cnt))
  into v_tong_seg, v_hien
  from (select s.*, row_number() over (order by s.seg_start) rn, count(*) over () cnt
        from public.duc_split_incident_by_shift(v_cht.open_gio_phat_sinh, p_gio_tro_lai, v_cht.phuong_an_ca, v_ngay, v_ca) s) s;

  for v_seg in
    select s.*, row_number() over (order by s.seg_start) rn
    from public.duc_split_incident_by_shift(v_cht.open_gio_phat_sinh, p_gio_tro_lai, v_cht.phuong_an_ca, v_ngay, v_ca) s
    order by s.seg_start
  loop
    v_ksx := public.duc_ca_khong_sx(v_seg.ngay, v_cht.ma_may);
    if v_ksx and v_seg.rn < v_tong_seg then continue; end if;   -- R14: ca không SX ở giữa → bỏ
    v_idx := v_idx + 1;
    v_id := public.duc_next_id_ban_ghi(public.duc_make_id_dong(v_seg.ngay, v_seg.ca, v_cht.ma_may, v_cht.ma_sp));   -- R9
    v_nd := coalesce(p_noi_dung, '');
    if v_hien > 1 then
      v_nd := v_nd || E'\n[Phần ' || v_idx || '/' || v_hien || ' — ' || v_seg.ca || ' ' || to_char(v_seg.ngay, 'DD/MM/YYYY')
        || case when v_idx = v_hien then ', xử lý xong]' else ', chuyển tiếp ca sau]' end;
    end if;
    v_phut := v_seg.phut;
    if v_ksx then
      v_phut := 0;
      v_nd := v_nd || E'\n[Ca không sản xuất theo KHSX tuần — không tính giờ dừng máy]';
    end if;
    insert into public.duc_su_co_log (
      id_ban_ghi, ngay, ca, tuan_sx, ma_may, ma_sp, ten_sp, so_khuon, loai_su_co,
      gio_phat_sinh, gio_tro_lai, thoi_gian_dung_phut, van_de, noi_dung_xu_ly,
      dam_nhiem, ghi_chu, truong_ca, thoi_diem_luu, van_de_edited, id_su_co
    ) values (
      v_id, v_seg.ngay, v_seg.ca, public.duc_iso_week(v_seg.ngay), v_cht.ma_may, v_cht.ma_sp, v_cht.ten_sp, v_cht.so_khuon,
      v_cht.open_loai_su_co, v_seg.seg_start, v_seg.seg_end, v_phut,
      v_cht.open_van_de, v_nd, coalesce(p_dam_nhiem, ''), '', coalesce(p_truong_ca, ''), now(), 'No', v_id_su_co
    );
    v_ids := array_append(v_ids, v_id);
    v_tong_phut := v_tong_phut + v_phut;
    v_last := v_id;
  end loop;
  return jsonb_build_object('ids', to_jsonb(v_ids), 'tong_phut', v_tong_phut, 'last_id', v_last, 'id_su_co', v_id_su_co);
end $$;
revoke execute on function public.duc_su_co_ghi_log_theo_ca(text, timestamptz, text, text, text) from public, anon, authenticated;

-- ═══════════════════════════ PHẦN 2 ═══════════════════════════
-- A: Máy chạy lại khi đang chờ IPQC kiểm mẫu đã giao.
create or replace function public.duc_su_co_chay_lai(p_id_dong text, p_id_su_co text, p_gio timestamptz, p_ghi_chu text, p_truong_ca text, p_user text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  c record; v_chinh text; v_xuong text; v_ipqc jsonb; v_giao timestamptz; v_kq_sau text; v_ct text; v_loi jsonb;
  v_nd text; v_kq jsonb; v_gio timestamptz := coalesce(p_gio, now()); v_nguoi text;
begin
  if auth.uid() is null then return jsonb_build_object('ok', false, 'error', 'Cần đăng nhập'); end if;
  select open_id_su_co into v_chinh from duc_ca_hien_tai where id_dong = p_id_dong;
  if not found then return jsonb_build_object('ok', false, 'error', 'Không tìm thấy dòng ca — tải lại trang.'); end if;
  if p_id_su_co is not null and p_id_su_co <> coalesce(v_chinh, '') then
    v_xuong := duc_su_co_doi_cho(p_id_dong, p_id_su_co);
    if v_xuong is null then return jsonb_build_object('ok', false, 'error', 'Không tìm thấy sự cố ' || p_id_su_co || ' đang mở — tải lại trang.'); end if;
  end if;

  select * into c from duc_ca_hien_tai where id_dong = p_id_dong for update;
  if c.open_gio_phat_sinh is null or c.open_id_su_co is null then
    v_loi := jsonb_build_object('ok', false, 'error', 'Dòng này không có sự cố đang mở — tải lại trang.');
  elsif v_gio < c.open_gio_phat_sinh then
    v_loi := jsonb_build_object('ok', false, 'error', 'Giờ chạy lại phải sau giờ phát sinh ('
      || to_char(c.open_gio_phat_sinh at time zone 'Asia/Ho_Chi_Minh', 'HH24:MI DD/MM') || ').');
  elsif v_gio > now() + interval '1 minute' then
    v_loi := jsonb_build_object('ok', false, 'error', 'Giờ chạy lại không được ở tương lai.');
  else
    v_ipqc := duc_ipqc_trang_thai_su_co(p_id_dong);
    select max(thoi_diem) into v_giao from duc_su_co_giao_qc where id_su_co = c.open_id_su_co;
    if not coalesce((v_ipqc->>'can_ipqc')::boolean, false) then
      v_loi := jsonb_build_object('ok', false, 'error', 'Sự cố này không cần IPQC — bấm "✓ Xong" để đóng.');
    elsif coalesce((v_ipqc->>'ok')::boolean, false) then
      v_loi := jsonb_build_object('ok', false, 'error', 'IPQC đã kiểm đạt — bấm "✓ Xong" để đóng.');
    elsif v_giao is null then
      v_loi := jsonb_build_object('ok', false, 'chan_giao_qc', true,
        'error', '⛔ Chưa giao mẫu cho QC — xử lý xong, lấy mẫu, bấm "Giao QC" rồi mới bấm "Chạy lại".');
    else
      select k.ket_qua into v_kq_sau from duc_ipqc_kiem_cua_su_co(c.ma_may, c.open_gio_phat_sinh, c.open_id_su_co, c.open_loai_su_co) k
       where k.luc > v_giao order by k.luc desc limit 1;
      if v_kq_sau is not null then
        v_loi := jsonb_build_object('ok', false, 'error', 'IPQC kiểm ' || v_kq_sau || ' sau lần giao gần nhất — xử lý tiếp, bấm "Giao lại" rồi mới chạy lại.');
      elsif left(coalesce(c.open_loai_su_co, ''), 2) in ('A2', 'B1', 'F1') then
        v_ct := duc_khuon_ct_kiem('xlbt', c.open_id_su_co, 'dong');
        if v_ct is not null then v_loi := jsonb_build_object('ok', false, 'chan_ct', true, 'error', v_ct); end if;
      end if;
      if v_loi is null and (coalesce(trim(c.open_noi_dung_xu_ly), '') = '' or coalesce(trim(c.open_dam_nhiem), '') = '') then
        v_loi := jsonb_build_object('ok', false, 'error', '⛔ Chưa có nội dung xử lý / người đảm nhiệm — bấm "Sửa" nhập trước.');
      end if;
    end if;
  end if;
  if v_loi is not null then
    if v_xuong is not null then perform duc_su_co_doi_cho(p_id_dong, v_xuong); end if;
    return v_loi;
  end if;

  v_nguoi := coalesce(nullif(duc_su_co_nguoi_hien_tai(), ''), nullif(p_user, ''), nullif(p_truong_ca, ''), '');
  v_nd := coalesce(c.open_noi_dung_xu_ly, '');
  if nullif(trim(coalesce(p_ghi_chu, '')), '') is not null then v_nd := v_nd || E'\n[BS] ' || trim(p_ghi_chu); end if;
  v_nd := v_nd || E'\n[Máy chạy lại lúc ' || to_char(v_gio at time zone 'Asia/Ho_Chi_Minh', 'HH24:MI DD/MM')
    || ' khi chờ IPQC kiểm mẫu giao lúc ' || to_char(v_giao at time zone 'Asia/Ho_Chi_Minh', 'HH24:MI DD/MM')
    || coalesce(' — ' || nullif(v_nguoi, ''), '') || '. Sự cố đóng khi IPQC kiểm OK / Cảnh báo]';

  v_kq := duc_su_co_ghi_log_theo_ca(p_id_dong, v_gio, v_nd, c.open_dam_nhiem, p_truong_ca);

  insert into duc_su_co_cho_ipqc (id_su_co, ma_may, ma_sp, id_dong, loai_su_co, van_de, dam_nhiem,
    gio_phat_sinh, gio_chay_lai, id_ban_ghi_cuoi, nguoi_chay_lai, nguoi_uid)
  values (c.open_id_su_co, c.ma_may, c.ma_sp, p_id_dong, c.open_loai_su_co, c.open_van_de, c.open_dam_nhiem,
    c.open_gio_phat_sinh, v_gio, v_kq->>'last_id', v_nguoi, auth.uid())
  on conflict (id_su_co) do update set
    ma_may = excluded.ma_may, ma_sp = excluded.ma_sp, id_dong = excluded.id_dong, loai_su_co = excluded.loai_su_co,
    van_de = excluded.van_de, dam_nhiem = excluded.dam_nhiem, gio_phat_sinh = excluded.gio_phat_sinh,
    gio_chay_lai = excluded.gio_chay_lai, id_ban_ghi_cuoi = excluded.id_ban_ghi_cuoi, nguoi_chay_lai = excluded.nguoi_chay_lai,
    nguoi_uid = excluded.nguoi_uid, tao_luc = now(), trang_thai = 'cho', dong_luc = null, ket_qua_ipqc = null,
    luc_ipqc = null, nguoi_dong = null, ghi_chu_dong = null;

  insert into duc_su_co_nhat_ky (id_su_co, su_kien, id_dong, ngay, ca, du_lieu, nguoi, nguoi_uid, nguon)
  values (c.open_id_su_co, 'chay_lai', p_id_dong, c.ngay, c.ca,
          jsonb_build_object('gio_chay_lai', v_gio, 'giao_qc', v_giao, 'phut_dung', v_kq->'tong_phut', 'id_ban_ghi', v_kq->'ids'),
          v_nguoi, auth.uid(), '/rpc/duc_su_co_chay_lai');

  perform set_config('duc.nk_bo_qua', '1', true);   -- không ghi 'dong' — sự cố còn chờ IPQC
  perform duc_clear_incident_open(p_id_dong, coalesce(nullif(p_truong_ca, ''), nullif(p_user, ''), 'system'));
  perform set_config('duc.nk_bo_qua', '', true);
  perform cv_pd_xong('sc_chua_giao:' || c.open_id_su_co || ':', true);

  return jsonb_build_object('ok', true, 'id_su_co', c.open_id_su_co, 'gio_chay_lai', v_gio,
    'thoi_gian_dung_phut', (v_kq->>'tong_phut')::int, 'id_ban_ghi_list', v_kq->'ids');
end $$;
revoke execute on function public.duc_su_co_chay_lai(text, text, timestamptz, text, text, text) from public, anon;
grant execute on function public.duc_su_co_chay_lai(text, text, timestamptz, text, text, text) to authenticated;

-- ═══════════════════════════ PHẦN 3 ═══════════════════════════
-- Trigger nhật ký log: bỏ qua ghi chú hệ thống (duc.nk_log_bo_qua = '1').
create or replace function public.duc_su_co_nk_log()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  v_diff jsonb;
  v_r duc_su_co_log;
begin
  if coalesce(current_setting('duc.nk_log_bo_qua', true), '') = '1' then return null; end if;   -- T445
  if tg_op = 'DELETE' then v_r := old; else v_r := new; end if;
  if v_r.id_su_co is null then return null; end if;
  if tg_op = 'UPDATE' then
    select jsonb_object_agg(k, jsonb_build_object('cu', o, 'moi', n)) into v_diff
    from (values
      ('loai', to_jsonb(old.loai_su_co), to_jsonb(new.loai_su_co)),
      ('gio_phat_sinh', to_jsonb(old.gio_phat_sinh), to_jsonb(new.gio_phat_sinh)),
      ('gio_tro_lai', to_jsonb(old.gio_tro_lai), to_jsonb(new.gio_tro_lai)),
      ('van_de', to_jsonb(old.van_de), to_jsonb(new.van_de)),
      ('noi_dung_xu_ly', to_jsonb(old.noi_dung_xu_ly), to_jsonb(new.noi_dung_xu_ly)),
      ('dam_nhiem', to_jsonb(old.dam_nhiem), to_jsonb(new.dam_nhiem))
    ) t(k, o, n) where o is distinct from n;
    if v_diff is null then return null; end if;
  end if;
  insert into duc_su_co_nhat_ky (id_su_co, su_kien, ngay, ca, du_lieu, thay_doi, nguoi, nguoi_uid, nguon)
  values (v_r.id_su_co, case when tg_op = 'DELETE' then 'xoa' else 'sua_sau_dong' end, v_r.ngay, v_r.ca,
          to_jsonb(v_r), v_diff, duc_su_co_nguoi_hien_tai(), auth.uid(),
          coalesce(nullif(current_setting('request.path', true), ''), 'sql'));
  return null;
exception when others then
  raise warning 'duc_su_co_nk_log: %', sqlerrm;
  return null;
end $$;

-- Quét sự cố chờ IPQC: có kết quả sau lần giao gần nhất → đóng.
create or replace function public.duc_su_co_cho_ipqc_quet(p_ma_may text default null)
returns integer language plpgsql security definer set search_path = public as $$
declare q record; v_giao timestamptz; v_kq text; v_luc timestamptz; v_cp text; v_ng text; v_note text; v_tt text; v_n int := 0;
begin
  for q in select * from duc_su_co_cho_ipqc where trang_thai = 'cho' and (p_ma_may is null or ma_may = p_ma_may)
           for update skip locked loop
    begin
      select max(thoi_diem) into v_giao from duc_su_co_giao_qc where id_su_co = q.id_su_co;
      select k.ket_qua, k.luc, k.id_checkpoint, k.nguoi_kiem into v_kq, v_luc, v_cp, v_ng
        from duc_ipqc_kiem_cua_su_co(q.ma_may, q.gio_phat_sinh, q.id_su_co, q.loai_su_co) k
       where v_giao is null or k.luc > v_giao
       order by k.luc desc limit 1;
      continue when v_kq is null;
      if v_kq in ('OK', 'CANH_BAO') then
        v_tt := 'ok';
        v_note := '[IPQC ' || case v_kq when 'OK' then 'OK' else 'Cảnh báo' end || ' lúc '
          || to_char(v_luc at time zone 'Asia/Ho_Chi_Minh', 'HH24:MI DD/MM') || coalesce(' — ' || nullif(v_ng, ''), '') || ' → đóng sự cố]';
      else
        v_tt := 'ng';
        v_note := '[IPQC kiểm NG lúc ' || to_char(v_luc at time zone 'Asia/Ho_Chi_Minh', 'HH24:MI DD/MM')
          || coalesce(' — ' || nullif(v_ng, ''), '') || ' → khép sự cố này; NG xử lý tiếp ở sự cố đang mở của máy (IPQC tự mở F1)]';
      end if;
      update duc_su_co_cho_ipqc set trang_thai = v_tt, dong_luc = now(), ket_qua_ipqc = v_kq, luc_ipqc = v_luc,
        nguoi_dong = v_ng, ghi_chu_dong = v_note where id_su_co = q.id_su_co;
      if q.id_ban_ghi_cuoi is not null then
        perform set_config('duc.nk_log_bo_qua', '1', true);   -- ghi chú hệ thống, không phải "sửa sau khi đóng"
        update duc_su_co_log set noi_dung_xu_ly = concat_ws(E'\n', nullif(noi_dung_xu_ly, ''), v_note) where id_ban_ghi = q.id_ban_ghi_cuoi;
        perform set_config('duc.nk_log_bo_qua', '', true);
      end if;
      insert into duc_su_co_nhat_ky (id_su_co, su_kien, id_dong, du_lieu, nguoi, nguon)
      values (q.id_su_co, 'dong', q.id_dong,
              jsonb_build_object('tu', 'cho_ipqc', 'ket_qua_ipqc', v_kq, 'luc_ipqc', v_luc, 'id_checkpoint', v_cp, 'gio_chay_lai', q.gio_chay_lai),
              coalesce(v_ng, 'IPQC'), 'duc_su_co_cho_ipqc_quet');
      perform cv_pd_xong('giao_qc:' || q.ma_may || ':' || q.id_su_co, true);
      v_n := v_n + 1;
    exception when others then
      raise warning 'duc_su_co_cho_ipqc_quet %: %', q.id_su_co, sqlerrm;
    end;
  end loop;
  return v_n;
end $$;
revoke execute on function public.duc_su_co_cho_ipqc_quet(text) from public, anon, authenticated;

create or replace function public.duc_su_co_cho_ipqc_trg()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if exists (select 1 from duc_su_co_cho_ipqc where trang_thai = 'cho' and ma_may = new.ma_may) then
    perform duc_su_co_cho_ipqc_quet(new.ma_may);
  end if;
  return null;
exception when others then
  raise warning 'duc_su_co_cho_ipqc_trg: %', sqlerrm;
  return null;
end $$;
revoke execute on function public.duc_su_co_cho_ipqc_trg() from public, anon, authenticated;
drop trigger if exists duc_su_co_cho_ipqc_trg on public.duc_ipqc_checkpoint;
create trigger duc_su_co_cho_ipqc_trg
  after insert or update of trang_thai, ket_qua, thoi_diem_kiem_thuc_te on public.duc_ipqc_checkpoint
  for each row when (new.trang_thai = 'da_kiem')
  execute function public.duc_su_co_cho_ipqc_trg();

-- Quyền đóng vượt (giống duc_su_co_dieu_kien_dong.duoc_vuot).
create or replace function public.duc_su_co_quyen_vuot()
returns boolean language sql stable security definer set search_path = public as $$
  select public.has_role('admin', 'qc_manager')
      or exists (select 1 from public.user_roles ur where ur.user_id = auth.uid() and ur.role = 'quan_ly_bo_phan'
                 and 'Thiết bị' = any(coalesce(ur.bo_phan_phu_trach, '{}')));
$$;
revoke execute on function public.duc_su_co_quyen_vuot() from public, anon;
grant execute on function public.duc_su_co_quyen_vuot() to authenticated;

create or replace function public.duc_su_co_cho_ipqc_dong_vuot(p_id_su_co text, p_ly_do text, p_user text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare q record; v_nguoi text; v_note text;
begin
  if auth.uid() is null then return jsonb_build_object('ok', false, 'error', 'Cần đăng nhập'); end if;
  if not duc_su_co_quyen_vuot() then
    return jsonb_build_object('ok', false, 'error', 'Chỉ admin / QC Manager / QLBP Thiết bị được đóng khi IPQC chưa kiểm.');
  end if;
  if coalesce(trim(p_ly_do), '') = '' then return jsonb_build_object('ok', false, 'error', 'Nhập lý do đóng.'); end if;
  select * into q from duc_su_co_cho_ipqc where id_su_co = p_id_su_co and trang_thai = 'cho' for update;
  if not found then return jsonb_build_object('ok', false, 'error', 'Sự cố ' || coalesce(p_id_su_co, '') || ' không còn chờ IPQC — tải lại trang.'); end if;
  v_nguoi := coalesce(nullif(duc_su_co_nguoi_hien_tai(), ''), nullif(p_user, ''), 'admin');
  v_note := '[Đóng khi IPQC chưa kiểm — ' || v_nguoi || ': ' || trim(p_ly_do) || ']';
  update duc_su_co_cho_ipqc set trang_thai = 'vuot', dong_luc = now(), nguoi_dong = v_nguoi, ghi_chu_dong = v_note where id_su_co = p_id_su_co;
  if q.id_ban_ghi_cuoi is not null then
    perform set_config('duc.nk_log_bo_qua', '1', true);
    update duc_su_co_log set noi_dung_xu_ly = concat_ws(E'\n', nullif(noi_dung_xu_ly, ''), v_note) where id_ban_ghi = q.id_ban_ghi_cuoi;
    perform set_config('duc.nk_log_bo_qua', '', true);
  end if;
  insert into duc_su_co_nhat_ky (id_su_co, su_kien, id_dong, du_lieu, nguoi, nguoi_uid, nguon)
  values (p_id_su_co, 'dong', q.id_dong, jsonb_build_object('tu', 'cho_ipqc', 'vuot', true, 'ly_do', trim(p_ly_do)),
          v_nguoi, auth.uid(), '/rpc/duc_su_co_cho_ipqc_dong_vuot');
  perform duc_ipqc_go_su_co(p_id_su_co, '[T445: sự cố ' || p_id_su_co || ' đóng vượt khi IPQC chưa kiểm — tự hết hiệu lực]');
  perform cv_pd_xong('giao_qc:' || q.ma_may || ':' || p_id_su_co, true);
  return jsonb_build_object('ok', true);
end $$;
revoke execute on function public.duc_su_co_cho_ipqc_dong_vuot(text, text, text) from public, anon;
grant execute on function public.duc_su_co_cho_ipqc_dong_vuot(text, text, text) to authenticated;

-- Danh sách sự cố đã chạy lại, đang chờ IPQC (bảng điều khiển Đúc / mobile).
create or replace function public.duc_su_co_cho_ipqc_ds()
returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'duoc_vuot', duc_su_co_quyen_vuot(),
    'ds', coalesce((select jsonb_agg(jsonb_build_object(
        'id_su_co', q.id_su_co, 'ma_may', q.ma_may, 'ma_sp', q.ma_sp, 'loai', q.loai_su_co, 'van_de', q.van_de,
        'dam_nhiem', q.dam_nhiem, 'gio_phat_sinh', q.gio_phat_sinh, 'gio_chay_lai', q.gio_chay_lai,
        'nguoi_chay_lai', q.nguoi_chay_lai, 'giao', g.giao, 'lan', g.lan) order by q.gio_chay_lai)
      from duc_su_co_cho_ipqc q
      cross join lateral (select max(thoi_diem) giao, count(*) lan from duc_su_co_giao_qc where id_su_co = q.id_su_co) g
      where q.trang_thai = 'cho'), '[]'::jsonb));
$$;
revoke execute on function public.duc_su_co_cho_ipqc_ds() from public, anon;
grant execute on function public.duc_su_co_cho_ipqc_ds() to authenticated;

-- ═══════════════════════════ PHẦN 4 ═══════════════════════════
-- C: giữ phiếu kiểm sau sự cố cho mọi sự cố đã giao QC mà IPQC chưa kiểm.
create or replace function public.duc_ipqc_giu_checkpoint_su_co()
returns integer language plpgsql security definer set search_path = public as $$
declare r record; v_dong text; v_sp text; v_cp text; v_cp_dong text; v_res jsonb; v_n int := 0;
begin
  for r in
    with mo as (
      select c.ma_may, c.id_dong, c.ma_sp, c.open_id_su_co id, c.open_loai_su_co loai, c.open_gio_phat_sinh gio
        from duc_ca_hien_tai c where c.open_id_su_co is not null and c.open_gio_phat_sinh is not null
      union all
      select c.ma_may, c.id_dong, c.ma_sp, t.id_su_co, t.loai_su_co, t.gio_phat_sinh
        from duc_su_co_mo_them t join duc_ca_hien_tai c on c.id_dong = t.id_dong where t.id_su_co is not null
      union all
      select q.ma_may, null, q.ma_sp, q.id_su_co, q.loai_su_co, q.gio_phat_sinh from duc_su_co_cho_ipqc q where q.trang_thai = 'cho'
    )
    select mo.*, g.giao from mo
      cross join lateral (select max(thoi_diem) giao from duc_su_co_giao_qc where id_su_co = mo.id) g
     where g.giao is not null and g.giao < now() - interval '5 minutes'
  loop
    begin
      if exists (select 1 from duc_ipqc_kiem_cua_su_co(r.ma_may, r.gio, r.id, r.loai) k where k.luc > r.giao) then continue; end if;
      v_dong := r.id_dong;
      if v_dong is null then   -- sự cố đã chạy lại: dòng đang chạy của máy, cùng mã SP
        select c.id_dong into v_dong from duc_ca_hien_tai c
         where c.ma_may = r.ma_may and c.ma_sp = r.ma_sp order by c.row_seq desc nulls last limit 1;
        continue when v_dong is null;
      end if;
      select cp.id_checkpoint, cp.id_dong into v_cp, v_cp_dong from duc_ipqc_checkpoint cp
       where cp.trang_thai = 'cho_kiem' and cp.loai_kiem in ('sau_su_co', 'doi_khuon')
         and (cp.id_su_co_goc = r.id or r.id = any(cp.id_su_co_kem))
       order by cp.thoi_diem_tao limit 1;
      if v_cp is not null then
        if v_cp_dong is distinct from v_dong then
          v_n := v_n + duc_ipqc_chuyen_checkpoint(array[v_cp], v_dong);
        end if;
        continue;
      end if;
      v_res := duc_request_ipqc_check(v_dong, 'sau_su_co', r.id, r.giao);
      if coalesce((v_res->>'ok')::boolean, false) then
        v_n := v_n + 1;
        insert into duc_su_co_nhat_ky (id_su_co, su_kien, id_dong, du_lieu, nguoi, nguon)
        values (r.id, 'ipqc_tao_lai', v_dong, jsonb_build_object('id_checkpoint', v_res->>'id_checkpoint', 'giao_qc', r.giao),
                'Hệ thống', 'duc_ipqc_giu_checkpoint_su_co');
      end if;
    exception when others then
      raise warning 'duc_ipqc_giu_checkpoint_su_co %: %', r.id, sqlerrm;
    end;
  end loop;
  return v_n;
end $$;
revoke execute on function public.duc_ipqc_giu_checkpoint_su_co() from public, anon, authenticated;

-- B: nhắc tăng dần khi mẫu đã giao mà IPQC chưa kiểm.
create or replace function public.duc_ipqc_nhac_cham()
returns integer language plpgsql security definer set search_path = public as $$
declare s record; v_n int := 0; v_phut int; v_khoa text; v_nd text; v_td record; v_cho text;
begin
  select * into v_td from duc_ipqc_tam_dung order by id desc limit 1;
  if found and v_td.thoi_diem_bat_dau is null then return 0; end if;
  for s in
    with mo as (
      select c.ma_may, c.open_id_su_co id, c.open_loai_su_co loai, c.open_gio_phat_sinh gio, false chay
        from duc_ca_hien_tai c where c.open_id_su_co is not null and c.open_gio_phat_sinh is not null
      union all
      select c.ma_may, t.id_su_co, t.loai_su_co, t.gio_phat_sinh, false
        from duc_su_co_mo_them t join duc_ca_hien_tai c on c.id_dong = t.id_dong where t.id_su_co is not null
      union all
      select q.ma_may, q.id_su_co, q.loai_su_co, q.gio_phat_sinh, true from duc_su_co_cho_ipqc q where q.trang_thai = 'cho'
    )
    select mo.*, g.giao, g.lan from mo
      cross join lateral (select max(thoi_diem) giao, count(*) lan from duc_su_co_giao_qc where id_su_co = mo.id) g
     where g.giao is not null and g.giao < now() - interval '30 minutes'
  loop
    if exists (select 1 from duc_ipqc_kiem_cua_su_co(s.ma_may, s.gio, s.id, s.loai) k where k.luc > s.giao) then continue; end if;
    v_phut := floor(extract(epoch from now() - s.giao) / 60);
    v_khoa := 'giao_qc:' || s.ma_may || ':' || s.id || ':cham:' || to_char(s.giao at time zone 'UTC', 'YYYYMMDDHH24MISS');
    v_cho := case when v_phut >= 120 then (v_phut / 60) || ' giờ ' || (v_phut % 60) || ' phút' else v_phut || ' phút' end;
    v_nd := '⏰ Máy ' || s.ma_may || ' đã giao mẫu sau sự cố ' || coalesce(left(s.loai, 2), '') || ' (' || s.id || ') lúc '
            || to_char(s.giao at time zone 'Asia/Ho_Chi_Minh', 'HH24:MI DD/MM')
            || case when s.lan > 1 then ' (lần ' || s.lan || ')' else '' end
            || ' — đã ' || v_cho || ' IPQC chưa kiểm'
            || case when s.chay then ' (máy đang chạy, chờ kết quả).' else ', máy chưa được chạy lại.' end;
    -- Mức 1 (30'): IPQC
    if not exists (select 1 from cv_thong_bao where khoa = v_khoa || ':ipqc') then
      v_n := v_n + cv_pd_gui(cv_pd_ds_role(array['ipqc']), 'ipqc', 'giao_mau_cham', v_khoa || ':ipqc', 'ipqc.html', v_nd, true);
    end if;
    -- Mức 2 (60'): QC Manager + Trưởng ca (giữ khoá cũ)
    if v_phut >= 60 and not exists (select 1 from cv_thong_bao where khoa in (v_khoa || ':qc', v_khoa || ':tc')) then
      v_n := v_n + cv_pd_gui(cv_pd_ds_role(array['qc_manager']), 'ipqc', 'giao_mau_cham', v_khoa || ':qc', 'ipqc.html', v_nd, true);
      v_n := v_n + cv_pd_gui(cv_pd_ds_role(array['truong_ca']), 'ipqc', 'giao_mau_cham', v_khoa || ':tc', 'duc-dashboard.html', v_nd, true);
    end if;
    -- Mức 3 (120'): GĐSX
    if v_phut >= 120 and not exists (select 1 from cv_thong_bao where khoa = v_khoa || ':gd') then
      v_n := v_n + cv_pd_gui(cv_pd_ds_role(array['giam_doc_sx']), 'ipqc', 'giao_mau_cham', v_khoa || ':gd', 'ipqc.html', v_nd, false);
    end if;
    -- Từ 2 giờ: mỗi giờ nhắc lại IPQC + QC Manager
    if v_phut >= 120 and not exists (select 1 from cv_thong_bao where khoa = v_khoa || ':h' || (v_phut / 60)) then
      v_n := v_n + cv_pd_gui(cv_pd_ds_role(array['ipqc', 'qc_manager']), 'ipqc', 'giao_mau_cham', v_khoa || ':h' || (v_phut / 60), 'ipqc.html', v_nd, true);
    end if;
  end loop;
  return v_n;
end $$;
revoke execute on function public.duc_ipqc_nhac_cham() from public, anon, authenticated;

-- D: nhắc giao QC / bấm Chạy lại.
create or replace function public.duc_su_co_nhac_giao_qc()
returns integer language plpgsql security definer set search_path = public as $$
declare r record; v_n int := 0; v_khoa text; v_nd text; v_gio int; v_san boolean; v_giao timestamptz; v_kq_sau text;
        v_nguoi uuid[] := cv_pd_ds_role(array['truong_ca']) || cv_pd_ds_role(array['quan_ly_bo_phan'], 'Đúc');
begin
  for r in
    with mo as (
      select c.id_dong, c.ma_may, c.tt_ca, c.sp_start_time, c.open_id_su_co id, c.open_loai_su_co loai, c.open_van_de vd, c.open_gio_phat_sinh gio
        from duc_ca_hien_tai c where c.open_id_su_co is not null and c.open_gio_phat_sinh is not null
      union all
      select c.id_dong, c.ma_may, c.tt_ca, c.sp_start_time, t.id_su_co, t.loai_su_co, t.van_de, t.gio_phat_sinh
        from duc_su_co_mo_them t join duc_ca_hien_tai c on c.id_dong = t.id_dong where t.id_su_co is not null
    )
    select * from mo where mo.gio >= duc_moc_giao_qc()
  loop
    begin
      continue when not duc_su_co_can_ipqc(r.loai, r.vd);
      continue when coalesce((duc_ipqc_trang_thai_su_co_ts(r.ma_may, r.loai, r.gio, r.id)->>'ok')::boolean, false);
      v_gio := floor(extract(epoch from now() - r.gio) / 3600);
      v_san := coalesce(r.tt_ca, 0) > 0 and r.sp_start_time is not null and r.gio < r.sp_start_time;
      select max(thoi_diem) into v_giao from duc_su_co_giao_qc where id_su_co = r.id;
      if v_giao is null then
        continue when r.gio > now() - interval '2 hours';
        v_khoa := 'sc_chua_giao:' || r.id || ':' || (v_gio / 2);
        continue when exists (select 1 from cv_thong_bao where khoa = v_khoa);
        v_nd := '📦 Máy ' || r.ma_may || ' — sự cố ' || coalesce(left(r.loai, 2), '') || ' (' || r.id || ') mở ' || v_gio
          || ' giờ, chưa giao mẫu cho QC'
          || case when v_san then '; ca này đã có ' || round(r.tt_ca)::int || ' sp — máy đã chạy thì bấm "Giao QC" rồi "▶ Chạy lại" để ngừng tính dừng máy.'
                  else '. Xử lý xong thì lấy mẫu, bấm "Giao QC".' end;
        v_n := v_n + cv_pd_gui(v_nguoi, 'su_co', 'chua_giao_qc', v_khoa, 'duc-dashboard.html', v_nd, false);
      elsif v_san then
        select k.ket_qua into v_kq_sau from duc_ipqc_kiem_cua_su_co(r.ma_may, r.gio, r.id, r.loai) k where k.luc > v_giao limit 1;
        continue when v_kq_sau is not null;
        v_khoa := 'sc_chua_giao:' || r.id || ':chay:' || r.id_dong;
        continue when exists (select 1 from cv_thong_bao where khoa = v_khoa);
        v_nd := '▶ Máy ' || r.ma_may || ' — sự cố ' || coalesce(left(r.loai, 2), '') || ' (' || r.id || ') đã giao QC, ca này đã có '
          || round(r.tt_ca)::int || ' sp nhưng sự cố vẫn tính dừng máy — bấm "▶ Chạy lại" trên bảng điều khiển Đúc.';
        v_n := v_n + cv_pd_gui(v_nguoi, 'su_co', 'chua_giao_qc', v_khoa, 'duc-dashboard.html', v_nd, false);
      end if;
    exception when others then
      raise warning 'duc_su_co_nhac_giao_qc %: %', r.id, sqlerrm;
    end;
  end loop;
  return v_n;
end $$;
revoke execute on function public.duc_su_co_nhac_giao_qc() from public, anon, authenticated;

select cron.schedule('duc_ipqc_nhac_cham', '*/10 * * * *',
  'select public.duc_ipqc_nhac_cham(); select public.duc_ipqc_don_checkpoint_mo_coi(); select public.duc_ipqc_continue_quet_treo(); select public.duc_ipqc_doi_khuon_ca_moi(); select public.duc_su_co_cho_ipqc_quet(); select public.duc_ipqc_giu_checkpoint_su_co(); select public.duc_su_co_nhac_giao_qc();');
