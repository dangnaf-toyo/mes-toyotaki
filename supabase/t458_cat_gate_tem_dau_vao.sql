-- T458 (05/12/2026): Cắt gate 8001/8002 đọc cả TEM ĐẦU VÀO (tem Đúc từ máy đúc)
-- và TEM ĐẦU RA (tem cắt gate in trước) — giống Đánh bóng Kẽm.
--
-- 1) cd_khai_bao_nguon_dang_dung: công đoạn 'Cắt gate' nhận tem Đúc còn ở 'Đúc'
--    (không cần Chuyển công đoạn — máy cắt gate đứng cạnh máy đúc). Chặn: tem
--    đầu ra của máy cắt gate, tem chưa ghi nhận (Chờ sản xuất), tem bị cách ly NCP.
-- 2) duc_ghi_nhan_tem_kanban: tem của máy cắt gate → trừ số lượng (kể cả thùng lẻ)
--    vào tem Đúc đang dùng ở 'Cắt gate' cùng mã SP, theo thứ tự đã quét;
--    ghi cd_tem_nguon (truy xuất nguồn gốc). Không đủ → không ghi nhận.
-- Các công đoạn khác + Đúc Kẽm giữ nguyên. Chạy lại được.

-- ── 1) Khai báo tem nguồn ────────────────────────────────────────────────────
create or replace function public.cd_khai_bao_nguon_dang_dung(p_tag_no text, p_cong_doan text, p_nguoi text)
 returns jsonb
 language plpgsql
 security definer
 set search_path to 'public'
as $function$
declare
  v_tem duc_tem%rowtype;
  v_vi_tri text;
  v_truoc boolean;
  v_ncp text;
begin
  if p_tag_no is null or trim(p_tag_no) = '' then
    return jsonb_build_object('ok', false, 'error', 'Thiếu Tag No');
  end if;
  if p_cong_doan is null or trim(p_cong_doan) = '' then
    return jsonb_build_object('ok', false, 'error', 'Thiếu công đoạn');
  end if;
  if trim(p_tag_no) ~* '^(TP|GC)' then
    return jsonb_build_object('ok', false, 'error',
      'Tem thành phẩm không dùng làm nguồn được — hãy đọc đúng tem của công đoạn ĐÚC');
  end if;

  select * into v_tem from duc_tem where tag_no = trim(p_tag_no) for update;
  if not found then
    return jsonb_build_object('ok', false, 'error', 'Không tìm thấy tem ' || p_tag_no);
  end if;
  if coalesce(v_tem.so_luong, 0) <= 0 then
    return jsonb_build_object('ok', false, 'error',
      'Tem ' || p_tag_no || ' đã dùng hết — không thể khai báo lại', 'da_het', true);
  end if;

  v_vi_tri := cd_vi_tri_tem(v_tem.tag_no);

  if trim(p_cong_doan) = 'Cắt gate' then
    -- T458: tem đầu vào cắt gate = tem Đúc của máy đúc, còn ở Đúc.
    if coalesce(v_tem.may_duc_chi_thi, '') ilike 'Cắt gate%' then
      return jsonb_build_object('ok', false, 'error',
        'Tem ' || p_tag_no || ' là tem ĐẦU RA của máy cắt gate — tem đầu vào phải là tem Đúc');
    end if;
    if v_tem.trang_thai in ('Chờ sản xuất', 'Chờ đóng gói TP', 'Hủy') then
      return jsonb_build_object('ok', false, 'error',
        'Tem ' || p_tag_no || ' chưa ghi nhận sản lượng Đúc (' || v_tem.trang_thai || ') — không dùng làm đầu vào được');
    end if;
    v_ncp := duc_tem_id_ncp_cach_ly(v_tem.tag_no);
    if v_ncp is not null then
      return jsonb_build_object('ok', false, 'error',
        'Tem ' || p_tag_no || ' đang bị cách ly theo NCP ' || v_ncp, 'hold', true);
    end if;
    if v_vi_tri is distinct from 'Đúc' and v_vi_tri is distinct from 'Cắt gate' then
      return jsonb_build_object('ok', false, 'error',
        'Tem ' || p_tag_no || ' đã chuyển tới ' || v_vi_tri || ' — không dùng làm đầu vào cắt gate được');
    end if;
  elsif v_vi_tri is distinct from trim(p_cong_doan) then
    return jsonb_build_object('ok', false, 'error',
      'Tem ' || p_tag_no || ' chưa được Chuyển công đoạn tới ' || p_cong_doan
      || coalesce(' — hiện đang ở ' || v_vi_tri, ' — chưa chuyển tới đâu'));
  end if;

  v_truoc := v_tem.thoi_diem_bat_dau_dung is not null and v_tem.cong_doan_dang_dung = trim(p_cong_doan);
  update duc_tem set thoi_diem_bat_dau_dung = coalesce(thoi_diem_bat_dau_dung, now()),
    cong_doan_dang_dung = trim(p_cong_doan)
  where tag_no = v_tem.tag_no
  returning * into v_tem;

  return jsonb_build_object(
    'ok', true, 'tag_no', v_tem.tag_no, 'ma_sp', v_tem.ma_sp, 'ten_sp', v_tem.ten_sp,
    'so_luong_con_lai', v_tem.so_luong,
    'da_khai_bao_truoc_do', v_truoc
  );
end $function$;

-- ── 2) Ghi nhận tem đầu ra (Kanban Đúc Kẽm + cắt gate) ───────────────────────
create or replace function public.duc_ghi_nhan_tem_kanban(p_tag_no text, p_may_tt text, p_nguoi_tt text, p_so_luong numeric default null)
 returns jsonb
 language plpgsql
 security definer
 set search_path to 'public'
as $function$
declare v_tem public.duc_tem%rowtype; v_may text; v_ncp text; v_sl numeric;
  v_nhom_tem text; v_nhom_may text;
  v_cat_gate boolean; v_co numeric; v_need numeric; v_take numeric; v_src record;
  v_used jsonb := '[]'::jsonb; v_het jsonb := '[]'::jsonb;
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

  -- T458: cắt gate trừ vào tem Đúc đầu vào đang dùng (cùng mã SP, thứ tự đã quét).
  v_cat_gate := coalesce(v_tem.may_duc_chi_thi, '') ilike 'Cắt gate%' or coalesce(v_may, '') ilike 'Cắt gate%';
  if v_cat_gate then
    select coalesce(sum(so_luong), 0) into v_co from public.duc_tem
     where ma_sp = v_tem.ma_sp and cong_doan_dang_dung = 'Cắt gate'
       and thoi_diem_bat_dau_dung is not null and so_luong > 0 and tag_no <> v_tem.tag_no;
    if v_co < v_sl then
      return jsonb_build_object('ok', false, 'thieu_nguon', true, 'error',
        'Tem Đúc đầu vào chưa đủ: còn ' || v_co || '/' || v_sl || ' pcs mã ' || v_tem.ma_sp
        || ' — quét tem Đúc của thùng đang cắt gate trước, rồi quét lại tem này');
    end if;
    v_need := v_sl;
    for v_src in
      select tag_no, so_luong from public.duc_tem
       where ma_sp = v_tem.ma_sp and cong_doan_dang_dung = 'Cắt gate'
         and thoi_diem_bat_dau_dung is not null and so_luong > 0 and tag_no <> v_tem.tag_no
       order by thoi_diem_bat_dau_dung, tag_no
       for update
    loop
      exit when v_need <= 0;
      v_take := least(v_need, v_src.so_luong);
      update public.duc_tem set so_luong = so_luong - v_take where tag_no = v_src.tag_no;
      insert into public.cd_tem_nguon (tag_no_moi, tag_no_nguon, so_luong_lay)
      values (v_tem.tag_no, v_src.tag_no, v_take)
      on conflict (tag_no_moi, tag_no_nguon) do update set so_luong_lay = cd_tem_nguon.so_luong_lay + excluded.so_luong_lay;
      v_used := v_used || jsonb_build_array(jsonb_build_object('tag_no', v_src.tag_no, 'so_luong_lay', v_take));
      if v_src.so_luong - v_take <= 0 then v_het := v_het || jsonb_build_array(v_src.tag_no); end if;
      v_need := v_need - v_take;
    end loop;
  end if;

  update public.duc_tem set so_luong = v_sl, so_luong_tt = v_sl, so_khuon_tt = coalesce(so_khuon_tt, so_khuon),
    may_tt = v_may, nguoi_tt = p_nguoi_tt, ngay_gio_ghi_nhan = now(), ngay_gio_xuat = now(),
    trang_thai = 'Đã sản xuất', ghi_chu_sl = 'Đã ghi nhận Kanban' where tag_no = v_tem.tag_no;
  return jsonb_build_object('ok', true, 'tag_no', v_tem.tag_no, 'ma_sp', v_tem.ma_sp,
    'ten_sp', v_tem.ten_sp, 'so_luong', v_sl, 'so_luong_tem', v_tem.so_luong, 'so_thung_stt', v_tem.so_thung_stt,
    'may_tt', v_may, 'doi_may', v_may is distinct from v_tem.may_duc_chi_thi, 'ngay_gio_ghi_nhan', now(),
    'nguon', v_used, 'nguon_vua_het', v_het);
end;
$function$;

revoke all on function public.duc_ghi_nhan_tem_kanban(text, text, text, numeric) from public, anon;
grant execute on function public.duc_ghi_nhan_tem_kanban(text, text, text, numeric) to authenticated, service_role;
