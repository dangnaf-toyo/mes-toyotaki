-- T433: thu gọn master_sp_quy_trinh → "CT công đoạn"
-- Đường đi công đoạn lấy ở master_products.quy_trinh_cong_doan (không khai lại thứ tự).
-- CT Đúc + cav ở master_products; máy chạy mã nào ở master_machines.ma_sp_dung.
-- Bảng chỉ còn: mỗi (mã, công đoạn, bước) → CT, người/máy, NG %, máy riêng cho OP (khi Gia Công nhiều OP).
-- Chạy lại được. Chạy 02/12/2026 trên staging + prod (bảng đang 0 dòng ở cả 2).
alter table master_sp_quy_trinh drop constraint if exists master_sp_quy_trinh_ma_sp_thu_tu_key;
alter table master_sp_quy_trinh drop column if exists thu_tu;
alter table master_sp_quy_trinh drop column if exists loai_may;
alter table master_sp_quy_trinh drop column if exists ghi_chu;
update master_sp_quy_trinh set buoc = '' where buoc is null;
alter table master_sp_quy_trinh alter column buoc set default '';
alter table master_sp_quy_trinh alter column buoc set not null;
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'master_sp_quy_trinh_ma_cd_buoc_key') then
    alter table master_sp_quy_trinh add constraint master_sp_quy_trinh_ma_cd_buoc_key unique (ma_sp, cong_doan, buoc);
  end if;
end $$;
comment on table master_sp_quy_trinh is 'T433: CT công đoạn theo mã — đường đi ở master_products.quy_trinh_cong_doan, máy ở master_machines.ma_sp_dung; may_duoc_chay chỉ dùng khi Gia Công nhiều OP';
