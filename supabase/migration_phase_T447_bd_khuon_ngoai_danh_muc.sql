-- T447: duc_khuon_ds_trang_thai_bd chỉ đọc khuôn trong duc_shot_khuon → khuôn chỉ khai
-- ở master_products.so_khuon (vd TES #1) không trả về, lệnh "Cho phép chạy tạm" đã lưu
-- nhưng màn hình vẫn chặn. Lấy thêm khuôn từ master_products.so_khuon và khuôn đang có
-- lệnh cho phép tạm còn hiệu lực.
CREATE OR REPLACE FUNCTION public.duc_khuon_ds_trang_thai_bd()
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO 'public'
AS $function$
  select jsonb_build_object(
    'bat', coalesce((select gia_tri = 'true'::jsonb from duc_cau_hinh where khoa = 'chan_khuon_chua_bd_dat'), false),
    'khuon', coalesce(jsonb_object_agg(k.ma_khuon, jsonb_build_object(
      'ket_luan', b.o_ket_luan, 'ngay', b.o_ngay, 'loai', b.o_loai, 'id_checksheet', b.o_id_checksheet,
      'cho_phep_tam', (select jsonb_build_object('id', p.id, 'ma_may', p.ma_may, 'ly_do', p.ly_do, 'nguoi', p.nguoi,
                                                 'thoi_diem', p.thoi_diem, 'het_han', p.het_han)
                       from duc_khuon_cho_phep_tam p
                       where p.ma_khuon = k.ma_khuon and p.huy_luc is null and p.da_dung_luc is null and p.het_han > now()
                       order by p.thoi_diem desc limit 1),
      'may_gan_day', (select coalesce(jsonb_agg(distinct m), '[]'::jsonb) from (
          select c.ma_may m from duc_ca_hien_tai c where trim(c.so_khuon) = k.ma_khuon
          union select t.may_duc_chi_thi from duc_tem t where trim(t.so_khuon) = k.ma_khuon and t.ngay >= current_date - 1
          union select s.ma_may from duc_su_co_log s where trim(s.so_khuon) = k.ma_khuon and s.ngay >= current_date - 1) mm
        where m is not null),
      'cs_dang_lam', (select jsonb_build_object('id', cs.id, 'id_kh', cs.id_ke_hoach, 'ngay', cs.ngay_thuc_hien, 'tuan', kh.tuan_bat_dau)
                      from duc_khuon_checksheet cs
                      left join duc_khuon_bd_kh_tuan kh on kh.id = cs.id_ke_hoach
                      where trim(cs.ma_khuon) = k.ma_khuon and cs.trang_thai <> 'hoan_thanh'
                      order by cs.id desc limit 1),
      'kh_chua_cs', (select jsonb_build_object('id', kh.id, 'ngay', kh.ngay, 'tuan', kh.tuan_bat_dau,
                                               'loai', kh.loai, 'nguoi', kh.nguoi_phu_trach)
                     from duc_khuon_bd_kh_tuan kh
                     where trim(kh.ma_khuon) = k.ma_khuon
                       and not exists (select 1 from duc_khuon_checksheet cs
                                       where cs.id_ke_hoach = kh.id and cs.trang_thai = 'hoan_thanh')
                     order by (kh.ngay > current_date), abs(kh.ngay - current_date) limit 1)
    )), '{}'::jsonb))
  from (
    select trim(ma_khuon) as ma_khuon from duc_shot_khuon where coalesce(trim(ma_khuon), '') <> ''
    union
    select trim(x) from master_products mp, regexp_split_to_table(coalesce(mp.so_khuon, ''), '[,;]') x
    where trim(x) <> ''
    union
    select trim(ma_khuon) from duc_khuon_cho_phep_tam
    where huy_luc is null and da_dung_luc is null and het_han > now() and coalesce(trim(ma_khuon), '') <> ''
  ) k
  cross join lateral duc_khuon_bd_gan_nhat(k.ma_khuon) b;
$function$;
