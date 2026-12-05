-- T459: Bavia tách tem — tem cuối được ghép từ NHIỀU tem khác cùng Line (trước T368 chỉ 1 tem bù).
-- Thêm tham số p_ds_bu bigint[] (id bavia_line_nguon, lấy theo thứ tự); p_id_bu giữ để trang cũ còn gọi được.
-- Chạy lại được.

drop function if exists public.bavia_tach_tem(text, bigint, numeric, int, bigint);
drop function if exists public.bavia_tach_tem(text, bigint, numeric, int, bigint, bigint[]);

create or replace function public.bavia_tach_tem(p_id_tram text, p_id bigint, p_sl numeric, p_so_tem integer default 1,
  p_id_bu bigint default null, p_ds_bu bigint[] default null)
returns jsonb
language plpgsql
security definer
set search_path to 'public'
as $function$
declare
  v_line cd_tram_hien_tai%rowtype;
  v_n bavia_line_nguon%rowtype;
  v_nb bavia_line_nguon%rowtype;
  v_me duc_tem%rowtype;
  v_bu duc_tem%rowtype;
  v_info jsonb;
  v_so int := coalesce(p_so_tem, 1);
  v_tong numeric;
  v_con_a numeric;
  v_can numeric := 0;
  v_thieu numeric;
  v_lay_a numeric;
  v_lay_b numeric;
  v_dem int;
  v_con text;
  v_ds text[] := '{}';
  v_ghep text;
  v_ids bigint[];
  v_bu_tag text[] := '{}';
  v_bu_lay numeric[] := '{}';
  v_k int;
  v_user text := duc_su_co_nguoi_hien_tai();
  v_now timestamptz := now();
begin
  if auth.uid() is null then return jsonb_build_object('ok', false, 'error', 'Cần đăng nhập'); end if;
  if p_sl is null or p_sl <= 0 or p_sl <> trunc(p_sl) then
    return jsonb_build_object('ok', false, 'error', 'SL mỗi tem phải là số nguyên > 0');
  end if;
  if v_so < 1 or v_so > 20 then return jsonb_build_object('ok', false, 'error', 'Số tem từ 1 đến 20'); end if;
  v_tong := p_sl * v_so;
  select * into v_line from cd_tram_hien_tai where id_tram = p_id_tram and cong_doan = 'Bavia';
  if not found then return jsonb_build_object('ok', false, 'error', 'Line chưa được mở trong ca này'); end if;
  if bavia_loi_ca_khong_mo(v_line.ngay, v_line.ca) is not null then
    return jsonb_build_object('ok', false, 'error', bavia_loi_ca_khong_mo(v_line.ngay, v_line.ca));
  end if;
  if exists (select 1 from bavia_ket_ca where ngay = v_line.ngay and ca = v_line.ca) then
    return jsonb_build_object('ok', false, 'error', 'Ca này đã kết ca, không ghi thêm được');
  end if;
  if coalesce(v_line.nguoi_thao_tac, '') = '' then
    return jsonb_build_object('ok', false, 'error', v_line.ten_tram || ' chưa gán người thao tác');
  end if;
  if coalesce(v_line.nguoi_kiem_tra, '') = '' then
    return jsonb_build_object('ok', false, 'error', v_line.ten_tram || ' chưa có người kiểm tra. Trưởng ca chọn ở Line.');
  end if;
  v_info := bavia_thong_tin_ma(v_line.ma_sp);
  if not (v_info->>'ok')::boolean then return v_info; end if;
  if (v_info->>'dang')::int <> 2 then
    return jsonb_build_object('ok', false, 'error', 'Mã đóng gói xuất hàng không tách tem. Dùng Đóng thùng · In tem.');
  end if;

  select * into v_n from bavia_line_nguon where id = p_id and bo_luc is null for update;
  if not found or v_n.ten_line <> v_line.ten_tram then
    return jsonb_build_object('ok', false, 'error', 'Tem này không còn khai báo ở ' || v_line.ten_tram);
  end if;
  select * into v_me from duc_tem where tag_no = v_n.tag_no for update;
  if v_me.ma_sp is distinct from v_line.ma_sp then
    return jsonb_build_object('ok', false, 'error', 'Tem ' || v_me.tag_no || ' khác mã đang chạy');
  end if;
  if duc_tem_id_ncp_cach_ly(v_me.tag_no) is not null then
    return jsonb_build_object('ok', false, 'error', 'Tem ' || v_me.tag_no || ' đang bị cách ly theo phiếu NCP '
      || duc_tem_id_ncp_cach_ly(v_me.tag_no) || '. Báo QC.');
  end if;
  if exists (select 1 from bavia_hang_test where tag_no = v_me.tag_no and ket_thuc_luc is null) then
    return jsonb_build_object('ok', false, 'error', 'Tem ' || v_me.tag_no || ' còn hàng đang test. Kết thúc test trước.');
  end if;
  v_con_a := coalesce(v_me.so_luong, 0);

  v_ids := array(select x from unnest(coalesce(p_ds_bu, case when p_id_bu is not null then array[p_id_bu] end)) x where x is not null);
  if coalesce(cardinality(v_ids), 0) = 0 then
    if v_con_a < v_tong then
      return jsonb_build_object('ok', false, 'error', 'Tem ' || v_me.tag_no || ' chỉ còn ' || v_con_a
        || ' pcs, không đủ ' || v_so || ' × ' || p_sl);
    end if;
  else
    if cardinality(v_ids) > 10 then return jsonb_build_object('ok', false, 'error', 'Ghép tối đa 10 tem'); end if;
    if (select count(distinct x) from unnest(v_ids) x) <> cardinality(v_ids) then
      return jsonb_build_object('ok', false, 'error', 'Chọn trùng tem ghép');
    end if;
    if p_id = any(v_ids) then return jsonb_build_object('ok', false, 'error', 'Chọn tem ghép khác tem đang tách'); end if;
    v_can := v_tong - v_con_a;
    if v_can <= 0 then
      return jsonb_build_object('ok', false, 'error', 'Tem ' || v_me.tag_no || ' còn đủ ' || v_con_a || ' pcs, không cần ghép');
    end if;
    if v_can >= p_sl then
      return jsonb_build_object('ok', false, 'error', 'Chỉ ghép tem cuối. Tem ' || v_me.tag_no || ' còn ' || v_con_a
        || ' pcs: tách tối đa ' || (floor(v_con_a / p_sl)::int + 1) || ' tem (tem cuối ghép)');
    end if;
    v_thieu := v_can;
    for v_k in 1..cardinality(v_ids) loop
      select * into v_nb from bavia_line_nguon where id = v_ids[v_k] and bo_luc is null for update;
      if not found or v_nb.ten_line <> v_line.ten_tram then
        return jsonb_build_object('ok', false, 'error', 'Tem ghép không còn khai báo ở ' || v_line.ten_tram);
      end if;
      select * into v_bu from duc_tem where tag_no = v_nb.tag_no for update;
      if v_bu.tag_no = v_me.tag_no or v_bu.tag_no = any(v_bu_tag) then
        return jsonb_build_object('ok', false, 'error', 'Chọn trùng tem ghép ' || v_bu.tag_no);
      end if;
      if v_bu.ma_sp is distinct from v_line.ma_sp then
        return jsonb_build_object('ok', false, 'error', 'Tem ghép ' || v_bu.tag_no || ' khác mã đang chạy');
      end if;
      if duc_tem_id_ncp_cach_ly(v_bu.tag_no) is not null then
        return jsonb_build_object('ok', false, 'error', 'Tem ' || v_bu.tag_no || ' đang bị cách ly theo phiếu NCP '
          || duc_tem_id_ncp_cach_ly(v_bu.tag_no) || '. Báo QC.');
      end if;
      if exists (select 1 from bavia_hang_test where tag_no = v_bu.tag_no and ket_thuc_luc is null) then
        return jsonb_build_object('ok', false, 'error', 'Tem ' || v_bu.tag_no || ' còn hàng đang test. Kết thúc test trước.');
      end if;
      if v_thieu <= 0 then
        return jsonb_build_object('ok', false, 'error', 'Đã đủ trước tem ' || v_bu.tag_no || ', bỏ tem này ra');
      end if;
      if coalesce(v_bu.so_luong, 0) <= 0 then
        return jsonb_build_object('ok', false, 'error', 'Tem ' || v_bu.tag_no || ' đã hết hàng');
      end if;
      v_bu_tag := v_bu_tag || v_bu.tag_no;
      v_bu_lay := v_bu_lay || least(v_bu.so_luong, v_thieu);
      v_thieu := v_thieu - least(v_bu.so_luong, v_thieu);
    end loop;
    if v_thieu > 0 then
      return jsonb_build_object('ok', false, 'error', 'Các tem ghép chỉ đủ ' || (v_can - v_thieu)
        || ' pcs, còn thiếu ' || v_thieu || '. Thêm tem.');
    end if;
  end if;

  select count(*) into v_dem from duc_tem_tach where tag_no_cha = v_me.tag_no;
  for i in 1..v_so loop
    loop
      if v_dem >= 26 then
        raise exception 'Tem % đã tách quá 26 tem con', v_me.tag_no;
      end if;
      v_con := v_me.tag_no || '-' || chr(65 + v_dem);
      v_dem := v_dem + 1;
      exit when not exists (select 1 from duc_tem where tag_no = v_con);
    end loop;

    v_lay_a := least(p_sl, v_con_a - (i - 1) * p_sl);
    v_lay_b := p_sl - v_lay_a;
    v_ghep := case when v_lay_b > 0
      then 'Ghép ở Bavia: ' || v_me.tag_no || ' ' || v_lay_a
        || (select string_agg(' + ' || t || ' ' || l, '' order by o)
            from unnest(v_bu_tag, v_bu_lay) with ordinality u(t, l, o))
      else 'Tách ở Bavia từ ' || v_me.tag_no end;

    insert into duc_tem (tag_no, ten_sp, ma_sp, so_luong, ngay, lot, so_khuon, nguyen_lieu,
      may_duc_chi_thi, ghi_chu, ngay_gio_in, ngay_gio_ghi_nhan, so_khuon_tt, so_luong_tt, may_tt,
      nguoi_tt, trang_thai, ghi_chu_sl)
    values (v_con, v_me.ten_sp, v_me.ma_sp, p_sl, v_me.ngay, v_me.lot, v_me.so_khuon, v_me.nguyen_lieu,
      v_me.may_duc_chi_thi, v_me.ghi_chu, v_now, coalesce(v_me.ngay_gio_ghi_nhan, v_me.ngay_gio_in), v_me.so_khuon_tt,
      null, v_me.may_tt, v_line.nguoi_thao_tac, 'Đã làm Bavia' /* T367 */,
      v_ghep || ' · ' || v_line.ten_tram || ' · ' || v_line.ca || ' ' || to_char(v_line.ngay, 'DD/MM'));
    update duc_tem set so_luong = so_luong - v_lay_a where tag_no = v_me.tag_no;
    insert into duc_tem_tach (tag_no_cha, tag_no_con, so_luong_con, ly_do, nguoi_thao_tac)
    values (v_me.tag_no, v_con, v_lay_a, 'Bavia tách tem ' || v_line.ten_tram || case when v_lay_b > 0 then ' (ghép)' else '' end, v_user);
    insert into duc_tem_nvl_lot (tag_no, nvl_tag_no, nguoi_gan)
    select v_con, nvl_tag_no, v_user from duc_tem_nvl_lot where tag_no = v_me.tag_no
    on conflict do nothing;
    if v_lay_b > 0 then
      for v_k in 1..cardinality(v_bu_tag) loop
        update duc_tem set so_luong = so_luong - v_bu_lay[v_k] where tag_no = v_bu_tag[v_k];
        insert into cd_tem_nguon (tag_no_moi, tag_no_nguon, so_luong_lay) values (v_con, v_bu_tag[v_k], v_bu_lay[v_k]);
        insert into duc_tem_nvl_lot (tag_no, nvl_tag_no, nguoi_gan)
        select v_con, nvl_tag_no, v_user from duc_tem_nvl_lot where tag_no = v_bu_tag[v_k]
        on conflict do nothing;
      end loop;
    end if;
    insert into bavia_thung (tag_tp, ten_line, id_tram, ngay, ca, ma_sp, so_luong, dang, nguoi_lam, nguoi_kiem, nguoi_ghi, nguoi_uid, nguoi_phun_bi, thoi_diem)
    values (v_con, v_line.ten_tram, v_line.id_tram, v_line.ngay, v_line.ca, v_line.ma_sp, p_sl, 3,
      v_line.nguoi_thao_tac, v_line.nguoi_kiem_tra, v_user, auth.uid(), v_line.nguoi_phun_bi, v_now);
    v_ds := v_ds || v_con;
  end loop;

  perform cd_tram_nhap_sanluong(v_line.id_tram, v_tong, 0, null, v_user);
  return jsonb_build_object('ok', true, 'tem_me', v_me.tag_no, 'tem_con', to_jsonb(v_ds), 'so_luong', p_sl,
    'con', v_con_a - (v_tong - v_can),
    'tem_bu', nullif(array_to_string(v_bu_tag, ', '), ''), 'lay_bu', v_can,
    'ds_bu', (select coalesce(jsonb_agg(jsonb_build_object('tag_no', t, 'lay', l) order by o), '[]'::jsonb)
              from unnest(v_bu_tag, v_bu_lay) with ordinality u(t, l, o)),
    'buoc_sau', v_info->>'buoc_sau');
end $function$;

revoke execute on function public.bavia_tach_tem(text, bigint, numeric, int, bigint, bigint[]) from public, anon;
grant execute on function public.bavia_tach_tem(text, bigint, numeric, int, bigint, bigint[]) to authenticated;
