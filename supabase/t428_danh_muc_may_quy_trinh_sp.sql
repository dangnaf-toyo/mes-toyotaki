-- T428 (02/12/2026): Danh mục máy tách nhóm (Đúc / Dập·cắt gate / Gia công / Khác)
-- + Quy trình sản phẩm theo công đoạn (CT, máy được chạy, người/máy, NG)
-- + cấu hình năng lực dùng chung toàn xưởng.
-- Chạy cả 2 DB: prod fgghikpzcxjqzahfiiil, staging jcjbleugnclzsghfpmvk.

-- ── T428a: master_machines thêm nhóm máy + thông số Đúc/Dập ─────────────────
alter table master_machines
  add column if not exists nhom_may text,
  add column if not exists luc_tan numeric,          -- Đúc: lực kẹp; Dập: lực dập (tấn)
  add column if not exists kim_loai text,            -- Đúc: Nhôm / Kẽm
  add column if not exists piston_mm numeric,        -- Đúc: đường kính piston (mm)
  add column if not exists luong_rot_kg numeric,     -- Đúc: lượng rót tối đa (kg)
  add column if not exists van_hanh text;            -- Đúc: Robot / Thủ công

update master_machines set nhom_may = case
    when loai_may in ('Toshiba DC350J','UBE 850E','Đúc kẽm','Đúc nhôm') or ma_may ~ '^(DC |Kẽm )' then 'duc'
    when loai_may ilike 'Dập%' or ma_may ilike 'Dập%' or ma_may ilike 'Cắt gate%' then 'dap'
    when loai_may in ('Phay CNC','Tiện CNC','Chuốt') then 'gia_cong'
    else 'khac' end
where nhom_may is null;

update master_machines set luc_tan = 350, kim_loai = 'Nhôm' where loai_may = 'Toshiba DC350J' and luc_tan is null;
update master_machines set luc_tan = 850, kim_loai = 'Nhôm' where loai_may = 'UBE 850E' and luc_tan is null;
update master_machines set luc_tan = 160, kim_loai = 'Kẽm' where ma_may = 'Kẽm 160T' and luc_tan is null;
update master_machines set luc_tan = 190, kim_loai = 'Kẽm' where ma_may = 'Kẽm 190T' and luc_tan is null;
update master_machines set luc_tan = 50 where loai_may = 'Dập 50Ton' and luc_tan is null;

alter table master_machines alter column nhom_may set default 'khac';
update master_machines set nhom_may = 'khac' where nhom_may is null;
alter table master_machines alter column nhom_may set not null;
alter table master_machines drop constraint if exists master_machines_nhom_may_chk;
alter table master_machines add constraint master_machines_nhom_may_chk
  check (nhom_may in ('duc','dap','gia_cong','khac'));

-- ── T428b: quy trình sản phẩm theo công đoạn ────────────────────────────────
-- Mỗi dòng = 1 bước. Gia công có thể nhiều bước (OP10, OP20…), mỗi bước có CT riêng.
-- Bước có máy (may_duoc_chay hoặc loai_may) → ct_s = giây máy/sp, nguoi_moi_may = người đứng 1 máy.
-- Bước thủ công (không máy) → ct_s = giây công/sp.
-- Đúc: ct_s để trống → lấy master_products.cycle_time_s (giây/sp, đã tính cavity).
create table if not exists master_sp_quy_trinh (
  id bigint generated always as identity primary key,
  ma_sp text not null references master_products(ma_sp) on update cascade on delete cascade,
  thu_tu int not null,
  cong_doan text not null,
  buoc text,
  loai_may text,
  may_duoc_chay text[],
  ct_s numeric check (ct_s is null or ct_s > 0),
  nguoi_moi_may numeric check (nguoi_moi_may is null or nguoi_moi_may >= 0),
  ty_le_ng numeric check (ty_le_ng is null or (ty_le_ng >= 0 and ty_le_ng < 100)),
  ghi_chu text,
  updated_at timestamptz not null default now(),
  unique (ma_sp, thu_tu)
);
create index if not exists master_sp_quy_trinh_cd_idx on master_sp_quy_trinh (cong_doan);

alter table master_sp_quy_trinh enable row level security;
drop policy if exists "public read" on master_sp_quy_trinh;
create policy "public read" on master_sp_quy_trinh for select using (true);
drop policy if exists "admin insert master_sp_quy_trinh" on master_sp_quy_trinh;
create policy "admin insert master_sp_quy_trinh" on master_sp_quy_trinh for insert with check (has_role(variadic array['admin']));
drop policy if exists "admin update master_sp_quy_trinh" on master_sp_quy_trinh;
create policy "admin update master_sp_quy_trinh" on master_sp_quy_trinh for update using (has_role(variadic array['admin'])) with check (has_role(variadic array['admin']));
drop policy if exists "admin delete master_sp_quy_trinh" on master_sp_quy_trinh;
create policy "admin delete master_sp_quy_trinh" on master_sp_quy_trinh for delete using (has_role(variadic array['admin']));

-- ── T428c: cấu hình năng lực — số ca riêng theo công đoạn ───────────────────
-- so_ca_cd = {"Sơn": 1, ...}; công đoạn không có → dùng so_ca_ngay.
-- Số máy hiện có nay đếm từ master_machines (các cột so_may_* cũ không dùng nữa).
alter table cnc_capacity_config add column if not exists so_ca_cd jsonb;
