-- T448: IPQC kiểm NG → thông báo ở ô sự cố có nút "Tiếp nhận".
-- Bấm → mở form Thêm sự cố (F1, vấn đề = nội dung IPQC báo); Trưởng ca điền nội dung xử lý,
-- người đảm nhiệm → mở sự cố F1 như các sự cố khác (giờ phát sinh = giờ trong form, mặc định lúc bấm)
-- và đánh dấu thông báo đã xử lý (gắn id_su_co). Chạy lại được.
create or replace function public.duc_ipqc_ng_tiep_nhan(
  p_id bigint, p_id_dong text, p_loai text, p_gio_phat_sinh timestamptz,
  p_van_de text, p_noi_dung_xu_ly text, p_dam_nhiem text, p_user text)
returns jsonb
language plpgsql
security definer
set search_path to 'public'
as $$
declare
  n record; v_may text; v_open jsonb;
  v_nguoi text := coalesce(nullif(duc_su_co_nguoi_hien_tai(), ''), nullif(trim(p_user), ''), '');
begin
  if auth.uid() is null then return jsonb_build_object('ok', false, 'error', 'Chưa đăng nhập'); end if;
  if left(trim(coalesce(p_loai, '')), 2) <> 'F1' then return jsonb_build_object('ok', false, 'error', 'Sự cố tiếp nhận từ IPQC phải là F1'); end if;
  if trim(coalesce(p_noi_dung_xu_ly, '')) = '' then return jsonb_build_object('ok', false, 'error', 'Nhập nội dung xử lý'); end if;
  if trim(coalesce(p_dam_nhiem, '')) = '' then return jsonb_build_object('ok', false, 'error', 'Nhập người xử lý'); end if;

  select * into n from duc_ipqc_ng_cho_xn where id = p_id for update;
  if not found then return jsonb_build_object('ok', false, 'error', 'Không tìm thấy thông báo — tải lại trang'); end if;
  if n.trang_thai <> 'cho' then return jsonb_build_object('ok', false, 'error', 'Thông báo này đã được xử lý'); end if;

  select ma_may into v_may from duc_ca_hien_tai where id_dong = p_id_dong;
  if v_may is distinct from n.ma_may then
    return jsonb_build_object('ok', false, 'error', 'Dòng sản xuất không thuộc máy ' || n.ma_may || ' — tải lại trang');
  end if;

  v_open := duc_open_incident(p_id_dong, p_loai, p_gio_phat_sinh, p_van_de, p_noi_dung_xu_ly, p_dam_nhiem, p_user);
  if not coalesce((v_open->>'ok')::boolean, false) then return v_open; end if;

  update duc_ipqc_ng_cho_xn set trang_thai = 'da_xn', xu_ly_luc = now(), xu_ly_boi = v_nguoi,
    id_su_co = v_open->>'id_su_co', ghi_chu = 'Trưởng ca tiếp nhận'
  where id = p_id;
  return v_open;
end $$;
revoke execute on function public.duc_ipqc_ng_tiep_nhan(bigint, text, text, timestamptz, text, text, text, text) from public, anon;
grant execute on function public.duc_ipqc_ng_tiep_nhan(bigint, text, text, timestamptz, text, text, text, text) to authenticated;
