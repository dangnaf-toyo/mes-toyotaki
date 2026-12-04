-- T442b — Chuyển KH Đúc tuần 30/11/2026 (kiểu cũ: máy + mã + SL ngày + số ca) sang theo ca.
-- Mỗi máy–ngày: mã đã có SL ngày hôm trước (đang chạy dở) xếp trước, còn lại theo thứ tự dòng;
-- rót vào Ca ngày tới đủ ceil(KH ngày / số ca) rồi sang Ca đêm. Phương án 2 ca 12h.
-- Sao lưu: t442b_sao_luu_plan / t442b_sao_luu_so_ca.
create table if not exists t442b_sao_luu_plan as select * from duc_khsx_tuan_plan where tuan_bat_dau = '2026-11-30';
create table if not exists t442b_sao_luu_so_ca as select * from duc_khsx_tuan_so_ca where tuan_bat_dau <= '2026-11-30';
revoke all on t442b_sao_luu_plan, t442b_sao_luu_so_ca from anon, authenticated;

do $$
declare
  v_tuan date := '2026-11-30';
  v_cols text[] := array['t2','t3','t4','t5','t6','t7','cn'];
  i int; m text; v_ngay date; v_tong numeric; v_soca int; v_cap numeric; v_c int; v_dung numeric;
  it record; v_con numeric; v_lay numeric; v_tt int;
begin
  if exists (select 1 from duc_khsx_ca where ngay between v_tuan and v_tuan + 6) then
    raise exception 'Tuần đã có KH theo ca — không chuyển lại';
  end if;
  for i in 0..6 loop
    v_ngay := v_tuan + i;
    for m in select distinct ma_may from t442b_sao_luu_plan loop
      execute format('select coalesce(sum(%I),0) from t442b_sao_luu_plan where ma_may = $1', v_cols[i+1]) into v_tong using m;
      continue when v_tong <= 0;
      execute format('select %I from t442b_sao_luu_so_ca where ma_may = $1 order by tuan_bat_dau desc limit 1', v_cols[i+1]) into v_soca using m;
      v_soca := least(2, greatest(1, coalesce(v_soca, 2)));
      v_cap := ceil(v_tong / v_soca); v_c := 1; v_dung := 0;
      insert into duc_khsx_pa_may (ngay, ma_may, phuong_an_ca, updated_by) values (v_ngay, m, '2 ca 12h', 'Chuyển KH cũ (T442b)');
      for it in execute format(
        'select id, ma_sp, split_part(coalesce(so_khuon,''''), '','', 1) khuon, coalesce(ghi_chu,'''') ghi_chu, %I::numeric sl, %s prev
           from t442b_sao_luu_plan where ma_may = $1 and coalesce(%I,0) > 0
          order by prev desc, id',
        v_cols[i+1], case when i = 0 then '0' else '(coalesce(' || v_cols[i] || ',0) > 0)::int' end, v_cols[i+1]) using m
      loop
        v_con := it.sl;
        while v_con > 0 loop
          v_lay := case when v_c = v_soca then v_con else least(v_con, v_cap - v_dung) end;
          if v_lay > 0 then
            select count(*) + 1 into v_tt from duc_khsx_ca where ngay = v_ngay and ma_may = m and ca_so = v_c;
            if v_tt > 3 then
              update duc_khsx_ca set so_luong = so_luong + v_lay where ngay = v_ngay and ma_may = m and ca_so = v_c and thu_tu = 3;
            else
              insert into duc_khsx_ca (ngay, ma_may, ca_so, thu_tu, ma_sp, so_khuon, so_luong, ghi_chu, updated_by)
              values (v_ngay, m, v_c, v_tt, it.ma_sp, trim(it.khuon), v_lay, it.ghi_chu, 'Chuyển KH cũ (T442b)');
            end if;
            v_con := v_con - v_lay; v_dung := v_dung + v_lay;
          end if;
          if v_con > 0 then v_c := v_c + 1; v_dung := 0; end if;
        end loop;
      end loop;
    end loop;
  end loop;
  perform duc_khsx_dong_bo_tuan(v_tuan);
  insert into khsx_thay_doi_log (tuan_bat_dau, cong_doan, loai_su_kien, vi_tri, gia_tri_cu, gia_tri_moi, ly_do, nguoi_thuc_hien)
  values (v_tuan, 'Đúc', 'sua', 'Chuyển KH cũ sang theo ca (T442b)', '', '', 'Chuyển định dạng, không đổi số lượng', 'Claude (theo yêu cầu QLSX)');
end $$;
