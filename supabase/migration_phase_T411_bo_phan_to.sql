-- T411 — Bộ phận gồm các TỔ:
--   Đúc = Đúc + Bảo dưỡng khuôn; Bavia - Đánh bóng = Bavia + Đánh bóng;
--   Gia công - Sơn = Gia Công (CNC) + Cắt viền + Đánh bóng Kẽm + Sơn; QC = IQC + IPQC + OQC.
-- OQC không còn là bộ phận riêng (bỏ khỏi danh sách phiếu cấp NVL / phân quyền tài liệu).
-- user_roles.bo_phan_phu_trach lưu theo TỔ; 'QC' cũ giữ hợp lệ (bp_cong_doan('QC') vẫn gồm nó).
begin;

alter table public.user_roles drop constraint if exists user_roles_bo_phan_phu_trach_check;
alter table public.user_roles add constraint user_roles_bo_phan_phu_trach_check check (
  bo_phan_phu_trach is null or bo_phan_phu_trach <@ array[
    'Đúc', 'Bảo dưỡng khuôn', 'Bavia', 'Đánh bóng', 'Gia Công', 'Cắt viền', 'Đánh bóng Kẽm', 'Sơn',
    'QC', 'IQC', 'IPQC', 'OQC', 'Kỹ thuật', 'Thiết bị']::text[]);

create or replace function public.bp_cong_doan(p text)
 returns text[] language sql immutable set search_path = public as $$
  select case replace(coalesce(p, ''), '–', '-')
    when 'Đúc'               then array['Đúc', 'Bảo dưỡng khuôn']
    when 'Gia công - Sơn'    then array['Gia Công', 'Cắt viền', 'Đánh bóng Kẽm', 'Sơn']
    when 'Bavia - Đánh bóng' then array['Bavia', 'Đánh bóng']
    when 'QC'                then array['QC', 'IQC', 'IPQC', 'OQC']
    else array[p] end;
$$;

create or replace function public.nvl_pdc_ds_bo_phan()
 returns text[] language sql immutable as $$
  select array['Đúc', 'Bavia - Đánh bóng', 'Gia công - Sơn', 'Kỹ thuật', 'QC', 'Thiết bị'];
$$;

-- Dữ liệu cũ ghi bộ phận 'OQC' → 'QC'
update nvl_phieu_cap        set bo_phan = 'QC' where bo_phan = 'OQC';
update document_permissions set bo_phan = 'QC' where bo_phan = 'OQC';
update dcr_confirmations    set bo_phan = 'QC' where bo_phan = 'OQC';

-- Tài khoản ghi 'QC' chung → chia tổ: IPQC → tổ IPQC; IQC → tổ IQC; QC manager → cả 3 tổ.
update user_roles set bo_phan_phu_trach = array(select distinct x from unnest(array_remove(bo_phan_phu_trach, 'QC') ||
         case role when 'ipqc' then array['IPQC'] when 'iqc' then array['IQC'] else array['IQC', 'IPQC', 'OQC'] end) x order by 1)
 where 'QC' = any(bo_phan_phu_trach);

commit;
