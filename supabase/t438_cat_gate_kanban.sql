-- T438 (04/12/2026): Cắt gate 8001/8002 — in tem trước theo KH (Kanban), đầy thùng
-- trưởng ca quét tem bằng điện thoại để ghi nhận sản lượng (bỏ cách 1 tem gộp/ngày).
--
-- 1) duc_tao_lo_kanban: máy nhóm 'dap' (Dập · cắt gate) lấy SL/thùng từ
--    master_products.sl_thung_cong_doan->>'Cắt gate'; chưa khai thì báo, không tạo.
-- 2) duc_ghi_nhan_tem_kanban: thêm p_so_luong (thùng lẻ, tuỳ chọn, 0 < x <= SL tem);
--    chặn ghi tem cắt gate vào máy đúc và ngược lại (so nhom_may).
-- 3) Quy trình TTI-MOT-04/05 thêm bước "Dập gate & cắt gate" nếu còn thiếu.
-- Chạy lại được.

-- ── 1) Tạo lô tem ────────────────────────────────────────────────────────────
create or replace function public.duc_tao_lo_kanban(p_ma_may text, p_ma_sp text, p_ngay date, p_ca text, p_so_thung integer, p_sl_thung numeric, p_sl_thung_cuoi numeric, p_so_khuon text, p_nguyen_lieu text, p_nguoi text)
 returns jsonb
 language plpgsql
 security definer
as $function$
declare
  v_ten_sp text;
  v_so_khuon text;
  v_nguyen_lieu text;
  v_sl_chuan numeric;
  v_sl_cd jsonb;
  v_sl_thung numeric;
  v_lo text;
  v_tag text;
  v_sl numeric;
  v_tems jsonb := '[]'::jsonb;
  i int;
  v_loai_sp text;
  v_cat_gate boolean;
begin
  if p_ma_may is null or trim(p_ma_may) = '' then
    return jsonb_build_object('ok', false, 'error', 'Thiếu mã máy');
  end if;
  if p_ma_sp is null or trim(p_ma_sp) = '' then
    return jsonb_build_object('ok', false, 'error', 'Thiếu mã SP');
  end if;
  if p_ngay is null then
    return jsonb_build_object('ok', false, 'error', 'Thiếu ngày chỉ thị');
  end if;
  if coalesce(p_so_thung, 0) < 1 then
    return jsonb_build_object('ok', false, 'error', 'Số thùng phải >= 1');
  end if;
  if p_so_thung > 500 then
    return jsonb_build_object('ok', false, 'error', 'Tối đa 500 tem/lô');
  end if;

  select ten_sp, so_khuon, nguyen_lieu, sl_dong_goi_chuan, sl_thung_cong_doan
    into v_ten_sp, v_so_khuon, v_nguyen_lieu, v_sl_chuan, v_sl_cd
  from master_products where ma_sp = p_ma_sp;
  if not found then
    return jsonb_build_object('ok', false, 'error', 'Mã SP không có trong danh mục: ' || p_ma_sp);
  end if;

  -- T438: máy cắt gate → SL/thùng riêng của bước cắt gate.
  select coalesce(nhom_may = 'dap', false) into v_cat_gate from master_machines where ma_may = p_ma_may;
  if coalesce(v_cat_gate, false) then
    v_sl_thung := nullif((v_sl_cd ->> 'Cắt gate')::numeric, 0);
    if v_sl_thung is null or v_sl_thung <= 0 then
      return jsonb_build_object('ok', false, 'error',
        'Mã SP ' || p_ma_sp || ' chưa khai SL/thùng "Cắt gate" trong Quản lý danh mục › Sản phẩm');
    end if;
  else
    v_sl_thung := coalesce(nullif(v_sl_chuan, 0), nullif(p_sl_thung, 0));
    if v_sl_thung is null or v_sl_thung <= 0 then
      return jsonb_build_object('ok', false, 'error',
        'Mã SP ' || p_ma_sp || ' chưa có "SL đóng gói chuẩn" trong Quản lý danh mục — cập nhật trước khi tạo lô Kanban');
    end if;
  end if;

  v_so_khuon := coalesce(nullif(trim(p_so_khuon), ''), v_so_khuon, '');
  v_nguyen_lieu := coalesce(nullif(trim(p_nguyen_lieu), ''), v_nguyen_lieu, '');
  v_loai_sp := case when p_ma_sp ilike 'D-%' or v_ten_sp ilike '%phát triển%' then 'phattrien' else 'hangloat' end;

  v_lo := 'LK' || to_char(now() at time zone 'Asia/Ho_Chi_Minh', 'YYYYMMDDHH24MISS')
          || '_' || regexp_replace(p_ma_may, '\s+', '', 'g');

  for i in 1..p_so_thung loop
    v_tag := duc_next_tag_no(v_loai_sp);
    if i = p_so_thung and coalesce(p_sl_thung_cuoi, 0) > 0 then
      v_sl := p_sl_thung_cuoi;
    else
      v_sl := v_sl_thung;
    end if;

    insert into duc_tem (
      tag_no, ten_sp, ma_sp, so_luong, ngay, lot, so_khuon, nguyen_lieu,
      may_duc_chi_thi, ghi_chu, ngay_gio_in, so_khuon_tt, so_luong_tt, may_tt,
      nguoi_tt, ngay_gio_xuat, nguoi_nhan, trang_thai, ghi_chu2, ng, ghi_chu_sl,
      id_lo_chi_thi, so_thung_stt, ngay_gio_ghi_nhan
    ) values (
      v_tag, v_ten_sp, p_ma_sp, v_sl, p_ngay, p_ngay::text, v_so_khuon, v_nguyen_lieu,
      p_ma_may, 'Kanban chỉ thị ngày ' || to_char(p_ngay, 'DD/MM/YYYY') || ' — thùng ' || i || '/' || p_so_thung,
      now(), v_so_khuon, null, null,
      null, null, null, 'Chờ sản xuất', null, null, 'Chờ ghi nhận Kanban',
      v_lo, i, null
    );

    v_tems := v_tems || jsonb_build_array(jsonb_build_object(
      'tag_no', v_tag, 'ma_sp', p_ma_sp, 'ten_sp', v_ten_sp, 'so_luong', v_sl,
      'so_khuon', v_so_khuon, 'nguyen_lieu', v_nguyen_lieu, 'may_duc_chi_thi', p_ma_may,
      'ngay', p_ngay, 'so_thung_stt', i, 'tong_so_thung', p_so_thung
    ));
  end loop;

  return jsonb_build_object('ok', true, 'id_lo_chi_thi', v_lo, 'so_tem', p_so_thung, 'tems', v_tems);
end;
$function$;

-- ── 2) Ghi nhận khi quét ─────────────────────────────────────────────────────
drop function if exists public.duc_ghi_nhan_tem_kanban(text, text, text);

create or replace function public.duc_ghi_nhan_tem_kanban(p_tag_no text, p_may_tt text, p_nguoi_tt text, p_so_luong numeric default null)
 returns jsonb
 language plpgsql
 security definer
 set search_path to 'public'
as $function$
declare v_tem public.duc_tem%rowtype; v_may text; v_ncp text; v_sl numeric;
  v_nhom_tem text; v_nhom_may text;
begin
  if p_tag_no is null or trim(p_tag_no) = '' then return jsonb_build_object('ok', false, 'error', 'Thiếu Tag No'); end if;
  select * into v_tem from public.duc_tem where tag_no = trim(p_tag_no) for update;
  if not found then return jsonb_build_object('ok', false, 'error', 'Không tìm thấy tem ' || p_tag_no); end if;
  v_ncp := public.duc_tem_id_ncp_cach_ly(v_tem.tag_no);
  if v_ncp is not null then
    return jsonb_build_object('ok', false, 'error', 'Tem/LOT đang bị cách ly theo NCP ' || v_ncp || ', không được ghi nhận sản xuất', 'id_ncp', v_ncp, 'hold', true);
  end if;
  if v_tem.id_lo_chi_thi is null then return jsonb_build_object('ok', false, 'error', 'Tem ' || p_tag_no || ' không phải tem chỉ thị Kanban'); end if;
  if v_tem.trang_thai = 'Hủy' then return jsonb_build_object('ok', false, 'error', 'Tem ' || p_tag_no || ' đã bị hủy'); end if;
  if v_tem.trang_thai <> 'Chờ sản xuất' or v_tem.ngay_gio_ghi_nhan is not null then
    return jsonb_build_object('ok', false, 'error', 'Tem ' || p_tag_no || ' đã được ghi nhận lúc ' ||
      to_char(v_tem.ngay_gio_ghi_nhan at time zone 'Asia/Ho_Chi_Minh', 'HH24:MI DD/MM') || ' bởi ' || coalesce(v_tem.nguoi_tt, '(không rõ)'), 'da_ghi_nhan', true);
  end if;
  v_may := coalesce(nullif(trim(p_may_tt), ''), v_tem.may_duc_chi_thi);

  -- T438: tem cắt gate chỉ ghi vào máy cắt gate, tem đúc chỉ ghi vào máy đúc.
  select coalesce(nhom_may, 'duc') into v_nhom_tem from public.master_machines where ma_may = v_tem.may_duc_chi_thi;
  select coalesce(nhom_may, 'duc') into v_nhom_may from public.master_machines where ma_may = v_may;
  if (coalesce(v_nhom_tem, 'duc') = 'dap') <> (coalesce(v_nhom_may, 'duc') = 'dap') then
    return jsonb_build_object('ok', false, 'error', 'Tem của máy ' || coalesce(v_tem.may_duc_chi_thi, '?')
      || ' không ghi nhận vào máy ' || v_may || ' được (khác loại máy)');
  end if;

  -- T438: thùng lẻ — SL thật nhỏ hơn SL in trên tem.
  v_sl := v_tem.so_luong;
  if p_so_luong is not null then
    if p_so_luong <= 0 or p_so_luong > v_tem.so_luong then
      return jsonb_build_object('ok', false, 'error', 'SL thùng lẻ phải từ 1 đến ' || v_tem.so_luong);
    end if;
    v_sl := p_so_luong;
  end if;

  update public.duc_tem set so_luong = v_sl, so_luong_tt = v_sl, so_khuon_tt = coalesce(so_khuon_tt, so_khuon),
    may_tt = v_may, nguoi_tt = p_nguoi_tt, ngay_gio_ghi_nhan = now(), ngay_gio_xuat = now(),
    trang_thai = 'Đã sản xuất', ghi_chu_sl = 'Đã ghi nhận Kanban' where tag_no = v_tem.tag_no;
  return jsonb_build_object('ok', true, 'tag_no', v_tem.tag_no, 'ma_sp', v_tem.ma_sp,
    'ten_sp', v_tem.ten_sp, 'so_luong', v_sl, 'so_luong_tem', v_tem.so_luong, 'so_thung_stt', v_tem.so_thung_stt,
    'may_tt', v_may, 'doi_may', v_may is distinct from v_tem.may_duc_chi_thi, 'ngay_gio_ghi_nhan', now());
end;
$function$;

revoke all on function public.duc_ghi_nhan_tem_kanban(text, text, text, numeric) from public, anon;
grant execute on function public.duc_ghi_nhan_tem_kanban(text, text, text, numeric) to authenticated, service_role;

-- ── 2b) In tay (Đúc · in khi xong) không cho máy cắt gate ────────────────────
create or replace function public.duc_ghi_tem(p_loai_sp text, p_ten_sp text, p_ma_sp text, p_so_luong numeric, p_ngay date, p_lot text, p_so_khuon text, p_nguyen_lieu text, p_may_duc text, p_ghi_chu text, p_ngay_gio_in timestamp with time zone, p_nguoi_tt text)
 returns text
 language plpgsql
 security definer
as $function$
declare
  v_tag_no text;
begin
  if exists (select 1 from master_products where ma_sp = p_ma_sp and chi_thi_kanban) then
    raise exception 'Mã % chỉ thị sản xuất bằng Kanban — không in tem thủ công. Quét QR tem chỉ thị Kanban để ghi nhận sản lượng.', p_ma_sp
      using errcode = 'P0001';
  end if;
  -- T438: máy cắt gate ghi nhận theo thùng (tem in trước theo KH, quét khi đầy thùng).
  if exists (select 1 from master_machines where ma_may = p_may_duc and nhom_may = 'dap') then
    raise exception 'Máy % in tem ở mục "Đúc · Theo KH" rồi quét khi đầy thùng — không in tay.', p_may_duc
      using errcode = 'P0001';
  end if;

  v_tag_no := duc_next_tag_no(p_loai_sp);
  insert into duc_tem (
    tag_no, ten_sp, ma_sp, so_luong, ngay, lot, so_khuon, nguyen_lieu,
    may_duc_chi_thi, ghi_chu, ngay_gio_in, so_khuon_tt, so_luong_tt, may_tt,
    nguoi_tt, ngay_gio_xuat, nguoi_nhan, trang_thai, ghi_chu2, ng, ghi_chu_sl
  ) values (
    v_tag_no, p_ten_sp, p_ma_sp, p_so_luong, p_ngay, coalesce(p_lot, p_ngay::text), p_so_khuon, p_nguyen_lieu,
    p_may_duc, p_ghi_chu, p_ngay_gio_in, p_so_khuon, p_so_luong, p_may_duc,
    p_nguoi_tt, null, null, 'Đã đúc', null, null, 'Chờ chốt sản lượng'
  );
  return v_tag_no;
end;
$function$;

-- ── 3) Quy trình có bước cắt gate ────────────────────────────────────────────
update public.master_products
   set quy_trinh_cong_doan = regexp_replace(quy_trinh_cong_doan, '^Đúc,', 'Đúc,Dập gate & cắt gate,')
 where ma_sp in ('TTI-MOT-04', 'TTI-MOT-05')
   and quy_trinh_cong_doan like 'Đúc,%'
   and quy_trinh_cong_doan not like '%Dập gate & cắt gate%';

-- ── 4) Máy cắt gate bật cờ Kanban (bảng điều khiển Đúc hiện "📥 Kanban: đã quét/đã in") ──
update public.master_machines set kanban = true
 where ma_may ilike 'Cắt gate%' and coalesce(kanban, false) = false;
