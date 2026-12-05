-- T449 (05/12/2026): IPQC kiểm sau sự cố OK → CHỈ tự đóng sự cố khi trưởng ca đã bấm "▶ Chạy lại"
-- (sự cố nằm ở duc_su_co_cho_ipqc — duc_su_co_cho_ipqc_quet, T445, giữ nguyên).
-- Chưa bấm Chạy lại → sự cố còn mở, trưởng ca bấm "✓ Xong" mới đóng (giờ trở lại do trưởng ca ghi).
-- Trước đây F1 tự đóng khi IPQC OK (T299 phần 5) dù máy chưa chạy lại → tắt.
-- Giữ chữ ký hàm vì duc_submit_ipqc_check vẫn gọi. Chạy được nhiều lần.
create or replace function public.duc_close_f1_incident_if_open(p_id_dong text, p_nguoi_kiem text)
returns boolean
language plpgsql security definer
set search_path to 'public'
as $function$
begin
  return false;   -- T449: không tự đóng; trưởng ca bấm ✓ Xong
end;
$function$;
revoke execute on function public.duc_close_f1_incident_if_open(text, text) from public, anon, authenticated;
