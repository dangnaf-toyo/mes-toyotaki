-- T417 (02/12/2026): chuông báo mẫu IPQC (shared/ipqc-bao-mau.js) nghe lần giao mẫu mới qua Realtime
-- thay vì chỉ hỏi 15 giây/lần. Bảng chỉ cấp SELECT cho authenticated → Realtime chỉ gửi tới người đã đăng nhập.
-- Đã chạy: staging jcjbleugnclzsghfpmvk + prod fgghikpzcxjqzahfiiil.
alter publication supabase_realtime add table public.duc_su_co_giao_qc;
-- Hoàn tác: alter publication supabase_realtime drop table public.duc_su_co_giao_qc;
