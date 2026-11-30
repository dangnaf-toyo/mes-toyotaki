-- ============================================================================
-- S5 — Phân tách Vai trò: đổi tên cột vai_tro → chuc_danh trong master_employees,
--      thêm cột user_id liên kết tuỳ chọn với auth.users.
--
-- Mục tiêu: làm rõ sự khác biệt giữa
--   • chuc_danh (Lớp 1) — chức danh sản xuất thực tế của nhân viên nhà máy
--     (không nhất thiết phải có tài khoản phần mềm)
--   • user_roles.role (Lớp 2) — quyền truy cập hệ thống của tài khoản đăng nhập
--
-- Idempotent: an toàn chạy lại nhiều lần.
-- ============================================================================

-- (1) Đổi tên cột vai_tro → chuc_danh -----------------------------------------
do $$
begin
  if exists (
    select 1 from information_schema.columns
    where table_schema = 'public'
      and table_name   = 'master_employees'
      and column_name  = 'vai_tro'
  ) then
    alter table public.master_employees rename column vai_tro to chuc_danh;
    raise notice 'Đã đổi tên cột vai_tro → chuc_danh';
  else
    raise notice 'Cột chuc_danh đã tồn tại, bỏ qua bước rename.';
  end if;
end $$;

-- (2) Đổi tên constraint check cho khớp tên cột mới ---------------------------
alter table public.master_employees
  drop constraint if exists master_employees_vai_tro_check;

alter table public.master_employees
  drop constraint if exists master_employees_chuc_danh_check;

alter table public.master_employees
  add constraint master_employees_chuc_danh_check
  check (chuc_danh in (
    'nhan_vien', 'truong_ca', 'pho_ca',
    'ipqc', 'oqc', 'iqc',
    'bao_duong_khuon', 'thong_ke', 'kho'
  ));

-- (3) Cập nhật schema_duc gốc (nếu chạy lại trên DB mới) ----------------------
-- schema_duc.sql tạo bảng với constraint cũ — migration này sẽ override.
-- Không cần sửa file schema_duc.sql vì migration luôn chạy sau schema.

-- (4) Thêm cột user_id — liên kết tuỳ chọn nhân viên ↔ tài khoản auth ---------
alter table public.master_employees
  add column if not exists user_id uuid references auth.users(id) on delete set null;

-- Mỗi nhân viên chỉ liên kết 1 tài khoản (NULL = chưa có / không cần tài khoản)
create unique index if not exists master_employees_user_id_key
  on public.master_employees(user_id)
  where user_id is not null;

-- (5) Cập nhật schema_duc.sql (comment lịch sử — không cần chạy lại) ----------
-- Cột chuc_danh thay thế vai_tro kể từ migration S5.
-- Giá trị hợp lệ: nhan_vien | truong_ca | pho_ca | ipqc | oqc | iqc |
--                 bao_duong_khuon | thong_ke | kho

-- Kiểm tra kết quả
-- select ten_nhan_vien, chuc_danh, bo_phan, line_may, user_id
-- from public.master_employees
-- order by ten_nhan_vien;
