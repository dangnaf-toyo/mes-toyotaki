-- T416: Danh mục nhân sự thêm cột TỔ (to_sx). bo_phan GIỮ NGUYÊN (bavia-dashboard,
-- gia-cong-dashboard, ghi-nhan-tem... đang lọc theo bo_phan).
alter table public.master_employees add column if not exists to_sx text;

-- Điền sẵn từ dữ liệu cũ: bo_phan đang là tên tổ thì tổ = bo_phan;
-- người Đúc có chức danh bảo dưỡng khuôn → tổ Bảo dưỡng khuôn.
update public.master_employees set to_sx = 'Bảo dưỡng khuôn'
 where to_sx is null and bo_phan = 'Đúc' and chuc_danh = 'bao_duong_khuon';
update public.master_employees set to_sx = bo_phan
 where to_sx is null and bo_phan in ('Đúc','Bavia','Đánh bóng','Gia Công','Cắt viền','Đánh bóng Kẽm','Sơn','IQC','IPQC','OQC');
