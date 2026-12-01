-- T412: Màn IPQC tải hàng đợi bằng 1 lượt gọi (trước đây 4 lượt nối tiếp, ~6 truy vấn).
-- Gộp: trạng thái tạm dừng, dòng ca hiện tại, báo cáo ca KHỚP ngày/ca đang chạy (không tải cả bảng),
-- checkpoint chờ kiểm, định kỳ đến hạn, định kỳ theo KHSX, sự cố đã giao QC, phiên đang kiểm.
-- SECURITY INVOKER: RLS áp dụng như khi trang tự đọc từng bảng (không mở rộng quyền).
create or replace function public.duc_ipqc_hang_doi()
returns jsonb
language sql
stable
security invoker
set search_path = public
as $$
  with cp as (
    select * from duc_ipqc_checkpoint where trang_thai = 'cho_kiem'
  ), ids as (
    select distinct x as id_su_co
    from cp, lateral unnest(array[cp.id_su_co_goc] || coalesce(cp.id_su_co_kem, '{}'::text[])) x
    where x is not null
  )
  select jsonb_build_object(
    'tam_dung', (select to_jsonb(t) from (
        select thoi_diem_ket_thuc, thoi_diem_bat_dau, nguoi_ket_thuc, nguoi_bat_dau
        from duc_ipqc_tam_dung order by id desc limit 1) t),
    'ca_hien_tai', coalesce((select jsonb_agg(to_jsonb(t)) from (
        select id_dong, ma_may, row_seq, khuon_kep_voi, nhom_khuon, ngay, ca, open_gio_phat_sinh
        from duc_ca_hien_tai) t), '[]'::jsonb),
    'bao_cao_ca', coalesce((select jsonb_agg(to_jsonb(t)) from (
        select distinct b.ngay, b.ca from duc_bao_cao_ca b
        where exists (select 1 from duc_ca_hien_tai c where c.ngay = b.ngay and c.ca = b.ca)) t), '[]'::jsonb),
    'checkpoint', coalesce((select jsonb_agg(to_jsonb(cp) order by cp.id_checkpoint) from cp), '[]'::jsonb),
    'dinh_ky', coalesce((select jsonb_agg(to_jsonb(t)) from duc_get_ipqc_periodic_due() t), '[]'::jsonb),
    'kh', coalesce((select jsonb_agg(to_jsonb(t)) from duc_get_ipqc_kh_due() t), '[]'::jsonb),
    'giao_qc', coalesce((select jsonb_agg(to_jsonb(t) order by t.thoi_diem) from (
        select g.id_su_co, g.thoi_diem from duc_su_co_giao_qc g
        where g.id_su_co in (select id_su_co from ids)) t), '[]'::jsonb),
    'phien', coalesce((select jsonb_agg(to_jsonb(t)) from duc_ipqc_phien_dang_kiem() t), '[]'::jsonb)
  );
$$;

revoke execute on function public.duc_ipqc_hang_doi() from public, anon;
grant execute on function public.duc_ipqc_hang_doi() to authenticated;
