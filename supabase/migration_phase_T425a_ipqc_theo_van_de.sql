-- =============================================================================
-- T425a (02/12/2026): Sự cố Đúc — CẦN IPQC hay không tính theo VẤN ĐỀ (danh mục duc_su_co_mau),
-- không còn theo LOẠI. Nguồn: Excel "Danh_sach_su_co_thuong_gap_Duc_2026-12-02.xlsx", cột U.
--   * duc_su_co_mau.can_ipqc (mặc định true) — sửa ở Quản lý danh mục › Sự cố Đúc.
--   * duc_su_co_can_ipqc(loai, van_de):
--       - vấn đề khớp ≥1 nút trong danh mục của loại đó → cần nếu CÓ ÍT NHẤT 1 nút khớp cần IPQC;
--       - không khớp nút nào (tự gõ) → cần nếu loại đó có ít nhất 1 vấn đề cần IPQC (an toàn);
--       - loại không có trong danh mục (E1...) → theo danh sách loại cũ.
--   * Trước đây mở sự cố LOẠI NÀO cũng tạo check point "sau sự cố" (duc_open_incident không kiểm loại).
--     Nay duc_request_ipqc_check bỏ qua sự cố không cần IPQC → không sinh check point.
-- Chạy: prod (fgghikpzcxjqzahfiiil) + staging (jcjbleugnclzsghfpmvk).
-- =============================================================================

alter table public.duc_su_co_mau add column if not exists can_ipqc boolean not null default true;

update public.duc_su_co_mau set can_ipqc = (ma not in (
  'CL-13',
  'A2-03','A2-06','A2-09',
  'A1-01','A1-02','A1-03','A1-04','A1-05','A1-06','A1-07','A1-10','A1-11','A1-12','A1-13','A1-14',
  'A3-01','A3-02',
  'B2-01',
  'C1-03',
  'C2-01','C2-02',
  'C3-02',
  'D2-01','D2-02',
  'E2-01','E2-02',
  'E3-01','E3-02'));

create or replace function public.duc_su_co_can_ipqc(p_loai text, p_van_de text)
returns boolean language sql stable security definer set search_path to 'public' as $$
  with l as (select upper(left(trim(coalesce(p_loai, '')), 2)) ma),
  ds as (select m.van_de, m.can_ipqc from duc_su_co_mau m, l
          where m.hieu_luc and l.ma = any(m.loai)),
  khop as (select can_ipqc from ds
            where coalesce(p_van_de, '') <> ''
              and position(lower(normalize(ds.van_de, NFC)) in lower(normalize(p_van_de, NFC))) > 0)
  select case
    when (select ma from l) = '' then false
    when exists (select 1 from khop) then (select bool_or(can_ipqc) from khop)
    when exists (select 1 from ds) then (select bool_or(can_ipqc) from ds)
    else (select ma from l) = any(array['A1','A2','A3','B1','B2','C3','E1','F1'])
  end;
$$;
revoke execute on function public.duc_su_co_can_ipqc(text, text) from public, anon, authenticated;

-- Vấn đề của 1 sự cố (đang mở chính / mở thêm / đã đóng).
create or replace function public.duc_su_co_van_de(p_id_su_co text)
returns text language sql stable security definer set search_path to 'public' as $$
  select case when p_id_su_co is null then null else coalesce(
    (select c.open_van_de from duc_ca_hien_tai c where c.open_id_su_co = p_id_su_co limit 1),
    (select t.van_de from duc_su_co_mo_them t where t.id_su_co = p_id_su_co limit 1),
    (select l.van_de from duc_su_co_log l where l.id_su_co = p_id_su_co order by l.thoi_diem_luu desc limit 1)) end;
$$;
revoke execute on function public.duc_su_co_van_de(text) from public, anon, authenticated;

-- Gỡ 1 sự cố khỏi check point "sau sự cố" đang chờ (sự cố đổi sang vấn đề không cần IPQC).
create or replace function public.duc_ipqc_go_su_co(p_id_su_co text, p_ly_do text)
returns void language plpgsql security definer set search_path to 'public' as $$
begin
  if p_id_su_co is null then return; end if;
  update duc_ipqc_checkpoint set id_su_co_kem = array_remove(id_su_co_kem, p_id_su_co)
   where trang_thai = 'cho_kiem' and p_id_su_co = any(id_su_co_kem);
  update duc_ipqc_checkpoint set id_su_co_goc = id_su_co_kem[1], id_su_co_kem = id_su_co_kem[2:]
   where trang_thai = 'cho_kiem' and loai_kiem = 'sau_su_co' and id_su_co_goc = p_id_su_co
     and cardinality(id_su_co_kem) > 0;
  update duc_ipqc_checkpoint
     set trang_thai = 'het_hieu_luc',
         ghi_chu = concat_ws(E'\n', nullif(ghi_chu, ''), p_ly_do)
   where trang_thai = 'cho_kiem' and loai_kiem = 'sau_su_co' and id_su_co_goc = p_id_su_co
     and cardinality(id_su_co_kem) = 0;
end $$;
revoke execute on function public.duc_ipqc_go_su_co(text, text) from public, anon, authenticated;
