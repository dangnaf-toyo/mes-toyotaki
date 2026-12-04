-- T439 (04/12/2026): Tách sản lượng CẮT GATE khỏi sản lượng ĐÚC.
--
-- Máy "Cắt gate 8001/8002" cắt gate hàng đã đúc ở DC 11/DC 8 → trước đây tt_ca của
-- máy cắt gate bị cộng vào tổng Đúc (đếm 2 lần TTI-MOT-04/05). Đưa máy cắt gate vào
-- cùng quy ước với máy "Dập …" (T346): tính riêng, không cộng tổng Đúc.
--
-- 1) duc_la_may_dap(): thêm tên "Cắt gate …" → tự áp dụng cho duc_end_shift (tong_*_dap),
--    forecast_thuc_te_duc, duc_cho_dap (Chờ dập/cắt gate), duc_dung_khong_ro_ca.
-- 2) Sửa số các báo cáo kết ca ĐÃ CÓ (duc_bao_cao_ca): chuyển KH/TT/NG của máy cắt gate
--    từ tong_*_ca sang tong_*_dap, tính lại tỷ lệ hoàn thành, số máy có KH/đạt KH.
--    Sao lưu trước vào t439_bcc_sao_luu. OEE/phút dừng của ca cũ GIỮ NGUYÊN.
-- Chạy lại được (bước 2 chỉ chạy cho ca chưa có trong bảng sao lưu).

-- ── 1) Nhận diện máy tính riêng ─────────────────────────────────────────────
create or replace function public.duc_la_may_dap(p_ma_may text)
 returns boolean
 language sql
 immutable
 set search_path to 'public'
as $function$ select coalesce(trim(p_ma_may), '') ilike 'Dập %' or coalesce(trim(p_ma_may), '') ilike 'Cắt gate%' $function$;

-- ── 2) Sửa báo cáo kết ca cũ ────────────────────────────────────────────────
create table if not exists public.t439_bcc_sao_luu as
  select * from public.duc_bao_cao_ca where false;
alter table public.t439_bcc_sao_luu enable row level security;
revoke all on public.t439_bcc_sao_luu from anon, authenticated;

with cg as (
  select ngay, ca, sum(coalesce(kh_ca, 0)) kh, sum(coalesce(tt_ca, 0)) tt, sum(coalesce(so_luong_ng, 0)) ng
  from public.duc_lich_su_san_xuat
  where ma_may ilike 'Cắt gate%' and ma_sp is not null and ma_sp <> '' and kh_ca is not null
  group by ngay, ca
),
can_sua as (
  select b.* from public.duc_bao_cao_ca b join cg using (ngay, ca)
  where not exists (select 1 from public.t439_bcc_sao_luu s where s.ngay = b.ngay and s.ca = b.ca)
)
insert into public.t439_bcc_sao_luu select * from can_sua;

with cg as (
  select ngay, ca, sum(coalesce(kh_ca, 0)) kh, sum(coalesce(tt_ca, 0)) tt, sum(coalesce(so_luong_ng, 0)) ng
  from public.duc_lich_su_san_xuat
  where ma_may ilike 'Cắt gate%' and ma_sp is not null and ma_sp <> '' and kh_ca is not null
  group by ngay, ca
),
may as (
  select ngay, ca, count(*) n_may, count(*) filter (where dat) n_dat
  from (select ngay, ca, ma_may, bool_and(coalesce(tt_ca, 0) >= coalesce(kh_ca, 0)) dat
        from public.duc_lich_su_san_xuat
        where ma_may ilike 'Cắt gate%' and ma_sp is not null and ma_sp <> '' and kh_ca is not null
        group by ngay, ca, ma_may) x
  group by ngay, ca
),
sl as (  -- ca đã sao lưu nhưng CHƯA sửa (tong_tt_ca còn bằng bản sao lưu)
  select s.ngay, s.ca from public.t439_bcc_sao_luu s join public.duc_bao_cao_ca b using (ngay, ca)
  where b.tong_tt_ca is not distinct from s.tong_tt_ca and b.tong_kh_ca is not distinct from s.tong_kh_ca
    and b.tong_kh_dap is not distinct from s.tong_kh_dap
)
update public.duc_bao_cao_ca b set
  tong_kh_ca  = coalesce(b.tong_kh_ca, 0) - cg.kh,
  tong_tt_ca  = coalesce(b.tong_tt_ca, 0) - cg.tt,
  tong_ng_ca  = coalesce(b.tong_ng_ca, 0) - cg.ng,
  tong_kh_dap = coalesce(b.tong_kh_dap, 0) + cg.kh,
  tong_tt_dap = coalesce(b.tong_tt_dap, 0) + cg.tt,
  tong_ng_dap = coalesce(b.tong_ng_dap, 0) + cg.ng,
  ty_le_hoan_thanh_ca = case when coalesce(b.tong_kh_ca, 0) - cg.kh > 0
                             then (coalesce(b.tong_tt_ca, 0) - cg.tt)::numeric / (coalesce(b.tong_kh_ca, 0) - cg.kh) else 0 end,
  so_may_co_kh = greatest(0, coalesce(b.so_may_co_kh, 0) - coalesce(may.n_may, 0)),
  so_may_hoan_thanh_kh = greatest(0, coalesce(b.so_may_hoan_thanh_kh, 0) - coalesce(may.n_dat, 0))
from cg
join sl using (ngay, ca)
left join may using (ngay, ca)
where b.ngay = cg.ngay and b.ca = cg.ca;
