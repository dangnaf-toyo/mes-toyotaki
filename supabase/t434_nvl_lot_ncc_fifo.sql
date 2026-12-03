-- ============================================================================
-- T434 — Kho NVL: Lot NCC trên từng tem + FIFO nhôm/kẽm theo MẺ NẤU (lot NCC)
-- * In tem: mỗi tem có Lot NCC (nvl_tem.lot_ncc, cột đã có từ T353).
--   Nhóm kim_loai (nhôm/kẽm thỏi) BẮT BUỘC có lot; nhóm khác không bắt buộc.
-- * FIFO nhóm kim_loai: so số lot (khoá tự nhiên: dãy số so theo giá trị,
--   VD 'A9' < 'A10'); lot nhỏ hơn = mẻ cũ hơn. Cùng lot = ngang nhau.
--   Tem không có lot (hoặc nhóm khác) vẫn so theo ngày nhập như cũ.
-- * Xuất nhôm/kẽm mà còn mẻ cũ hơn chưa xuất (không nằm trong lượt xuất này)
--   → bắt nhập lý do; lưu vào nvl_fifo_ngoai_le (ai, lúc nào, lot nào).
-- Chạy: staging + prod, chia 4 phần theo dấu ── PHẦN.
-- ============================================================================

-- ── PHẦN 1: khoá so lot + hàm lõi tìm pallet cũ hơn + bảng ngoại lệ ─────────
create or replace function public.nvl_lot_khoa(p text)
returns text language sql immutable set search_path to 'public' as $$
  select coalesce(string_agg(case when r.m[1] ~ '^[0-9]+$' then lpad(r.m[1], 20, '0') else upper(r.m[1]) end, '' order by r.o), '')
  from regexp_matches(coalesce(trim(p), ''), '([0-9]+|[^0-9]+)', 'g') with ordinality as r(m, o)
$$;

create or replace function public.nvl_fifo_cu_hon(p_tag_no text, p_bo_qua text[] default '{}')
returns table(tag_no text, ma_nvl text, lot_ncc text, ngay_nhap date, so_luong numeric, don_vi text, theo_lot boolean)
language sql stable set search_path to 'public' as $$
  with x as (
    select t.tag_no, t.ma_nvl, t.lot_ncc, t.ngay_nhap,
           (m.nhom_vat_tu = 'kim_loai' and nullif(trim(t.lot_ncc), '') is not null) as theo_lot
    from nvl_tem t left join nvl_materials m on m.ma_nvl = t.ma_nvl
    where t.tag_no = p_tag_no
  )
  select t.tag_no, t.ma_nvl, t.lot_ncc, t.ngay_nhap, t.so_luong, t.don_vi, x.theo_lot
  from x join nvl_tem t on t.ma_nvl = x.ma_nvl
  where t.trang_thai = 'Đã nhập kho' and t.tag_no <> x.tag_no
    and not (t.tag_no = any(coalesce(p_bo_qua, '{}'::text[])))
    and case when x.theo_lot and nullif(trim(t.lot_ncc), '') is not null
             then public.nvl_lot_khoa(t.lot_ncc) < public.nvl_lot_khoa(x.lot_ncc)
             else t.ngay_nhap < x.ngay_nhap end
  order by public.nvl_lot_khoa(coalesce(t.lot_ncc, '')), t.ngay_nhap, t.tag_no
$$;
revoke execute on function public.nvl_fifo_cu_hon(text, text[]) from public, anon;
grant execute on function public.nvl_fifo_cu_hon(text, text[]) to authenticated;

create table if not exists public.nvl_fifo_ngoai_le (
  id bigserial primary key,
  ts timestamptz not null default now(),
  tag_no text not null,
  ma_nvl text not null,
  lot_ncc text,
  lot_cu_nhat text,
  so_pallet_cu int not null default 0,
  ly_do text not null,
  nguoi text,
  bo_phan_nhan text,
  phieu_cap_id bigint
);
alter table public.nvl_fifo_ngoai_le enable row level security;
drop policy if exists nvl_fifo_ngoai_le_doc on public.nvl_fifo_ngoai_le;
create policy nvl_fifo_ngoai_le_doc on public.nvl_fifo_ngoai_le for select to authenticated using (true);
revoke insert, update, delete on public.nvl_fifo_ngoai_le from anon, authenticated;

-- ── PHẦN 2: nvl_check_fifo trả thêm lot + cờ theo lot (giữ chữ ký cũ) ───────
create or replace function public.nvl_check_fifo(p_tag_no text)
returns jsonb language plpgsql stable set search_path to 'public' as $$
declare
  v_target record;
  v_theo_lot boolean;
  v_older jsonb;
begin
  select t.*, (m.nhom_vat_tu = 'kim_loai' and nullif(trim(t.lot_ncc), '') is not null) as theo_lot
    into v_target
  from nvl_tem t left join nvl_materials m on m.ma_nvl = t.ma_nvl where t.tag_no = p_tag_no;
  if not found then return jsonb_build_object('ok', false, 'error', 'Không tìm thấy tem: ' || p_tag_no); end if;

  select coalesce(jsonb_agg(jsonb_build_object(
    'tagNo', c.tag_no, 'material', c.ma_nvl, 'lot', c.lot_ncc, 'ngayNhap', c.ngay_nhap, 'soLuong', c.so_luong, 'donVi', c.don_vi
  )), '[]'::jsonb)
  into v_older
  from public.nvl_fifo_cu_hon(p_tag_no) c;

  return jsonb_build_object('ok', true,
    'target', jsonb_build_object('tagNo', v_target.tag_no, 'material', v_target.ma_nvl, 'ngayNhap', v_target.ngay_nhap, 'lot', v_target.lot_ncc),
    'theoLot', coalesce(v_target.theo_lot, false),
    'olderPallets', v_older, 'olderCount', jsonb_array_length(v_older));
end;
$$;

-- ── PHẦN 3: nvl_create_tem nhận Lot NCC từng tem ──────────────────────────────
drop function if exists public.nvl_create_tem(text, text, date, text, text, jsonb, text);
create or replace function public.nvl_create_tem(
  p_ma_nvl text, p_ten_nvl text, p_ngay_nhap date, p_don_vi text, p_ghi_chu text,
  p_so_luong_list jsonb, p_user text, p_lot_list jsonb default null)
returns jsonb language plpgsql security definer set search_path to 'public' as $$
declare
  v_ten text;
  v_nhom text;
  v_max_seq int;
  v_prefix text;
  v_tag_no text;
  v_so_luong numeric;
  v_lot text;
  v_ton_hien_tai numeric;
  v_ton_sau numeric;
  v_tems jsonb := '[]'::jsonb;
  v_now timestamptz := now();
  v_n int;
  i int;
begin
  if auth.uid() is not null and not public.has_role(VARIADIC ARRAY['admin', 'kho_nvl', 'ke_hoach', 'qlsx_nhan_vien', 'qlsx_truong_phong']) then
    raise exception '⛔ Tài khoản không có quyền thực hiện thao tác này — cần vai trò: %', 'Kho NVL / Kế hoạch / QLSX' using errcode = '42501';
  end if;
  p_user := public.duc_ten_nguoi_hien_tai(p_user);
  if p_don_vi not in ('kg', 'pcs') then return jsonb_build_object('ok', false, 'error', 'Đơn vị phải là kg hoặc pcs'); end if;
  select ten_nvl, nhom_vat_tu into v_ten, v_nhom from nvl_materials where ma_nvl = p_ma_nvl;
  if not found then return jsonb_build_object('ok', false, 'error', 'Mã NVL không tồn tại trong danh mục: ' || p_ma_nvl); end if;
  v_ten := coalesce(nullif(trim(coalesce(p_ten_nvl, '')), ''), v_ten, p_ma_nvl);

  if p_so_luong_list is null or jsonb_array_length(p_so_luong_list) < 1 or jsonb_array_length(p_so_luong_list) > 100 then
    return jsonb_build_object('ok', false, 'error', 'Số tem phải từ 1-100');
  end if;
  if exists (select 1 from jsonb_array_elements(p_so_luong_list) v where (v.value::numeric) <= 0) then
    return jsonb_build_object('ok', false, 'error', 'Tất cả số lượng phải > 0');
  end if;
  v_n := jsonb_array_length(p_so_luong_list);
  if p_lot_list is not null and jsonb_typeof(p_lot_list) <> 'array' then
    return jsonb_build_object('ok', false, 'error', 'Danh sách lot không hợp lệ');
  end if;
  -- T434: nhôm/kẽm thỏi bắt buộc lot NCC (mẻ nấu) cho từng tem
  if v_nhom = 'kim_loai' then
    for i in 0 .. v_n - 1 loop
      if nullif(trim(coalesce(p_lot_list->>i, '')), '') is null then
        return jsonb_build_object('ok', false, 'error', 'Tem ' || (i + 1) || ': chưa nhập Lot NCC (mẻ nấu)');
      end if;
    end loop;
  end if;

  v_prefix := 'NVL' || to_char(p_ngay_nhap, 'YYYYMMDD');
  insert into duc_tag_no_counter (prefix_ngay, last_seq) values (v_prefix, v_n)
  on conflict (prefix_ngay) do update set last_seq = duc_tag_no_counter.last_seq + v_n
  returning last_seq - v_n into v_max_seq;
  if v_max_seq + v_n > 9999 then
    raise exception 'Quá 9999 tem NVL trong ngày %', p_ngay_nhap;
  end if;

  perform 1 from nvl_ton_dau_ky where ma_nvl = p_ma_nvl for update;
  select coalesce(o.ton_dau_ky_kg, 0)
    + coalesce(sum(case when g.loai = 'IN' then g.so_luong_kg when g.loai = 'OUT' then -g.so_luong_kg else 0 end), 0)
  into v_ton_hien_tai
  from nvl_ton_dau_ky o
  left join nvl_giao_dich g on g.ma_nvl = o.ma_nvl and (o.ngay_dau_ky is null or g.ngay >= o.ngay_dau_ky)
  where o.ma_nvl = p_ma_nvl
  group by o.ton_dau_ky_kg;
  v_ton_sau := coalesce(v_ton_hien_tai, 0);

  for i in 0 .. v_n - 1 loop
    v_max_seq := v_max_seq + 1;
    v_so_luong := (p_so_luong_list->>i)::numeric;
    v_lot := nullif(left(trim(coalesce(p_lot_list->>i, '')), 40), '');
    v_tag_no := v_prefix || '-' || lpad(v_max_seq::text, 4, '0');

    insert into nvl_tem (tag_no, ma_nvl, ten_nvl, ngay_nhap, so_luong, don_vi, ghi_chu, ts_goc, trang_thai, lot_ncc)
    values (v_tag_no, p_ma_nvl, v_ten, p_ngay_nhap, v_so_luong, p_don_vi, coalesce(p_ghi_chu, ''), v_now, 'Đã nhập kho', v_lot);

    v_ton_sau := v_ton_sau + (case when p_don_vi = 'kg' then v_so_luong else 0 end);

    insert into nvl_giao_dich (ngay, loai, ma_nvl, so_luong_kg, ghi_chu, ton_sau_kg, ts_goc)
    values (p_ngay_nhap, 'IN', p_ma_nvl, case when p_don_vi = 'kg' then v_so_luong else 0 end,
      '[Tem ' || v_tag_no || coalesce(' · Lot ' || v_lot, '') || '] ' || coalesce(nullif(p_ghi_chu, ''), 'Nhập kho từ in tem'),
      v_ton_sau, v_now);

    v_tems := v_tems || jsonb_build_object(
      'tagNo', v_tag_no, 'material', p_ma_nvl, 'tenNVL', v_ten, 'ngayNhap', p_ngay_nhap,
      'soLuong', v_so_luong, 'donVi', p_don_vi, 'ghiChu', coalesce(p_ghi_chu, ''), 'lot', v_lot,
      'qrContent', v_tag_no);
  end loop;

  return jsonb_build_object('ok', true, 'tems', v_tems, 'count', v_n);
end;
$$;
revoke execute on function public.nvl_create_tem(text, text, date, text, text, jsonb, text, jsonb) from public, anon;
grant execute on function public.nvl_create_tem(text, text, date, text, text, jsonb, text, jsonb) to authenticated;

-- ── PHẦN 4: nvl_process_multi_transaction — xuất nhôm/kẽm sai mẻ phải có lý do ─
drop function if exists public.nvl_process_multi_transaction(text, jsonb, text, text, bigint);
create or replace function public.nvl_process_multi_transaction(
  p_loai text, p_items jsonb, p_user text, p_bo_phan text default null, p_phieu_cap bigint default null,
  p_ly_do_fifo text default null)
returns jsonb language plpgsql security definer set search_path to 'public' as $$
declare
  v_item jsonb;
  v_tag_no text;
  v_tem record;
  v_delta_kg numeric;
  v_ton_hien_tai numeric;
  v_ton_sau numeric;
  v_new_status text;
  v_ok_list jsonb := '[]'::jsonb;
  v_errors jsonb := '[]'::jsonb;
  v_now timestamptz := now();
  v_today date := (now() at time zone 'Asia/Ho_Chi_Minh')::date;
  v_materials text[];
  v_mat text;
  v_part text;
  v_m record;
  v_sl numeric;
  v_dv text;
  v_lot text;
  v_tags text[];
  v_cu record;
  v_sai_mes jsonb := '{}'::jsonb;   -- T434: tag → {n, lotCu}
begin
  if auth.uid() is not null and not public.has_role(VARIADIC ARRAY['admin', 'kho_nvl', 'ke_hoach', 'qlsx_nhan_vien', 'qlsx_truong_phong']) then
    raise exception '⛔ Tài khoản không có quyền thực hiện thao tác này — cần vai trò: %', 'Kho NVL / Kế hoạch / QLSX' using errcode = '42501';
  end if;   -- T212
  p_user := public.duc_ten_nguoi_hien_tai(p_user);   -- T212: tên theo tài khoản
  if p_loai not in ('IN', 'OUT') then return jsonb_build_object('ok', false, 'error', 'Loại giao dịch phải là IN hoặc OUT'); end if;
  -- T264: xuất kho phải có bộ phận nhận
  p_bo_phan := nullif(trim(coalesce(p_bo_phan, '')), '');
  if p_loai = 'OUT' then
    if p_bo_phan is null then return jsonb_build_object('ok', false, 'error', 'Chọn bộ phận nhận khi xuất kho'); end if;
    if not exists (select 1 from cv_bo_phan where ten = p_bo_phan) then
      return jsonb_build_object('ok', false, 'error', 'Bộ phận không có trong danh sách: ' || p_bo_phan);
    end if;
  else
    p_bo_phan := null;
  end if;
  if p_phieu_cap is not null then
    if p_loai <> 'OUT' then return jsonb_build_object('ok', false, 'error', 'Phiếu đề nghị chỉ dùng khi xuất kho'); end if;
    if not exists (select 1 from nvl_phieu_cap where id = p_phieu_cap and trang_thai = 'da_xac_nhan' and kho_luc is null) then
      return jsonb_build_object('ok', false, 'error', 'Phiếu đề nghị chưa được QL bộ phận xác nhận hoặc kho đã đóng phiếu');
    end if;
  end if;
  if p_items is null or jsonb_array_length(p_items) = 0 then
    return jsonb_build_object('ok', false, 'error', 'Chưa có pallet nào để ghi nhận');
  end if;

  -- T434: nhôm/kẽm — còn mẻ nấu (lot) cũ hơn chưa xuất, ngoài lượt này → bắt lý do
  if p_loai = 'OUT' then
    p_ly_do_fifo := nullif(left(trim(coalesce(p_ly_do_fifo, '')), 300), '');
    v_tags := array(select upper(trim(coalesce(i->>'tagNo', ''))) from jsonb_array_elements(p_items) i);
    foreach v_tag_no in array v_tags loop
      select count(*) as n, (array_agg(coalesce(nullif(trim(c.lot_ncc), ''), 'Nhập ' || to_char(c.ngay_nhap, 'DD/MM/YYYY')) order by public.nvl_lot_khoa(coalesce(c.lot_ncc, '')), c.ngay_nhap))[1] as lot_cu into v_cu
      from public.nvl_fifo_cu_hon(v_tag_no, v_tags) c where c.theo_lot;
      if v_cu.n > 0 then
        v_sai_mes := v_sai_mes || jsonb_build_object(v_tag_no, jsonb_build_object('n', v_cu.n, 'lotCu', v_cu.lot_cu));
      end if;
    end loop;
    if v_sai_mes <> '{}'::jsonb and p_ly_do_fifo is null then
      return jsonb_build_object('ok', false, 'error',
        'Còn mẻ nấu cũ hơn chưa xuất (' || (select string_agg(k, ', ') from jsonb_object_keys(v_sai_mes) k) || ') — nhập lý do để xuất');
    end if;
  end if;

  -- T353: tem NCC (QR nhà cung cấp) — NHẬP lần đầu tự tạo tem, tag_no = mã thùng NCC (T + số)
  if p_loai = 'IN' then
    for v_item in select * from jsonb_array_elements(p_items)
    loop
      v_tag_no := upper(trim(coalesce(v_item->>'tagNo', '')));
      if jsonb_typeof(v_item->'ncc') is distinct from 'object' or v_tag_no = '' then continue; end if;
      if exists (select 1 from nvl_tem where tag_no = v_tag_no) then continue; end if;
      if v_tag_no !~ '^T[0-9]{6,}$' then
        v_errors := v_errors || to_jsonb('Mã thùng NCC không hợp lệ: ' || v_tag_no); continue;
      end if;
      v_part := upper(trim(coalesce(v_item->'ncc'->>'partNo', '')));
      select ma_nvl, ten_nvl into v_m from nvl_materials
        where ma_tem_ncc is not null and upper(trim(ma_tem_ncc)) = v_part limit 1;
      if not found then
        v_errors := v_errors || to_jsonb('Tem ' || v_tag_no || ': mã NCC ' || v_part || ' chưa khai ở Danh mục (cột Mã tem NCC)'); continue;
      end if;
      v_sl := case when coalesce(v_item->'ncc'->>'soLuong', '') ~ '^[0-9]+(\.[0-9]+)?$' then (v_item->'ncc'->>'soLuong')::numeric end;
      if v_sl is null or v_sl <= 0 then
        v_errors := v_errors || to_jsonb('Tem ' || v_tag_no || ': số lượng không hợp lệ'); continue;
      end if;
      v_dv := lower(trim(coalesce(v_item->'ncc'->>'donVi', '')));
      if v_dv not in ('kg', 'pcs') then v_dv := 'pcs'; end if;
      v_lot := nullif(left(trim(coalesce(v_item->'ncc'->>'lot', '')), 40), '');
      insert into nvl_tem (tag_no, ma_nvl, ten_nvl, ngay_nhap, so_luong, don_vi, ghi_chu, ts_goc, trang_thai, nguon, lot_ncc)
      values (v_tag_no, v_m.ma_nvl, coalesce(v_m.ten_nvl, v_m.ma_nvl), v_today, v_sl, v_dv,
              'Tem NCC ' || v_part || coalesce(' · Lot ' || v_lot, ''), v_now, 'Chờ nhập kho', 'ncc', v_lot);
    end loop;
  end if;

  select array_agg(x order by x) into v_materials
  from (select distinct t.ma_nvl as x from jsonb_array_elements(p_items) i join nvl_tem t on t.tag_no = upper(trim(i->>'tagNo'))) s;
  if v_materials is not null then
    foreach v_mat in array v_materials loop
      perform 1 from nvl_ton_dau_ky where ma_nvl = v_mat for update;
    end loop;
  end if;

  for v_item in select * from jsonb_array_elements(p_items)
  loop
    v_tag_no := upper(trim(coalesce(v_item->>'tagNo', '')));
    if v_tag_no = '' then continue; end if;

    select * into v_tem from nvl_tem where tag_no = v_tag_no;
    if not found then
      if not (jsonb_typeof(v_item->'ncc') is not distinct from 'object' and p_loai = 'IN') then
        v_errors := v_errors || to_jsonb('Không tìm thấy tem: ' || v_tag_no
          || case when jsonb_typeof(v_item->'ncc') is not distinct from 'object' then ' (tem NCC chưa nhập kho)' else '' end);
      end if;
      continue;
    end if;
    if p_loai = 'OUT' and v_tem.trang_thai <> 'Đã nhập kho' then
      v_errors := v_errors || to_jsonb('Tem ' || v_tag_no || ' không ở trạng thái "Đã nhập kho" (hiện: ' || coalesce(v_tem.trang_thai, '') || ')');
      continue;
    end if;
    if p_loai = 'IN' and v_tem.trang_thai = 'Đã nhập kho' then
      v_errors := v_errors || to_jsonb('Tem ' || v_tag_no || ' đã ở trạng thái "Đã nhập kho" rồi');
      continue;
    end if;

    if p_phieu_cap is not null and not exists (select 1 from nvl_phieu_cap_dong where phieu_id = p_phieu_cap and ma_nvl = v_tem.ma_nvl) then
      v_errors := v_errors || to_jsonb('Tem ' || v_tag_no || ': mã ' || v_tem.ma_nvl || ' không có trong phiếu đề nghị');
      continue;
    end if;
    v_new_status := case when p_loai = 'IN' then 'Đã nhập kho' else 'Đã xuất kho' end;
    update nvl_tem set trang_thai = v_new_status where tag_no = v_tag_no;

    v_delta_kg := case when v_tem.don_vi = 'kg' then v_tem.so_luong else 0 end;

    select coalesce(o.ton_dau_ky_kg, 0)
      + coalesce(sum(case when g.loai = 'IN' then g.so_luong_kg when g.loai = 'OUT' then -g.so_luong_kg else 0 end), 0)
    into v_ton_hien_tai
    from nvl_ton_dau_ky o
    left join nvl_giao_dich g on g.ma_nvl = o.ma_nvl and (o.ngay_dau_ky is null or g.ngay >= o.ngay_dau_ky)
    where o.ma_nvl = v_tem.ma_nvl
    group by o.ton_dau_ky_kg;
    v_ton_hien_tai := coalesce(v_ton_hien_tai, 0);
    v_ton_sau := greatest(0, v_ton_hien_tai + (case when p_loai = 'IN' then v_delta_kg else -v_delta_kg end));

    insert into nvl_giao_dich (ngay, loai, ma_nvl, so_luong_kg, ghi_chu, ton_sau_kg, ts_goc, bo_phan_nhan, phieu_cap_id)
    values (v_today, p_loai, v_tem.ma_nvl, v_delta_kg,
      '[Tem ' || v_tem.tag_no || coalesce(' · Lot ' || nullif(v_tem.lot_ncc, ''), '') || '] '
        || coalesce(nullif(v_item->>'ghiChu', ''), nullif(v_tem.ghi_chu, ''), ''),
      v_ton_sau, v_now, p_bo_phan, p_phieu_cap);

    -- T434: lưu ngoại lệ FIFO mẻ nấu
    if p_loai = 'OUT' and v_sai_mes ? v_tag_no then
      insert into nvl_fifo_ngoai_le (tag_no, ma_nvl, lot_ncc, lot_cu_nhat, so_pallet_cu, ly_do, nguoi, bo_phan_nhan, phieu_cap_id)
      values (v_tag_no, v_tem.ma_nvl, v_tem.lot_ncc, v_sai_mes->v_tag_no->>'lotCu', (v_sai_mes->v_tag_no->>'n')::int,
              p_ly_do_fifo, p_user, p_bo_phan, p_phieu_cap);
    end if;

    v_ok_list := v_ok_list || jsonb_build_object('tagNo', v_tem.tag_no, 'material', v_tem.ma_nvl);
  end loop;

  if jsonb_array_length(v_ok_list) = 0 then
    return jsonb_build_object('ok', false, 'error', 'Không xử lý được pallet nào', 'errors', v_errors);
  end if;

  return jsonb_build_object('ok', true, 'processedCount', jsonb_array_length(v_ok_list), 'processed', v_ok_list,
    'errors', case when jsonb_array_length(v_errors) > 0 then v_errors else null end);
end;
$$;
revoke execute on function public.nvl_process_multi_transaction(text, jsonb, text, text, bigint, text) from public, anon;
grant execute on function public.nvl_process_multi_transaction(text, jsonb, text, text, bigint, text) to authenticated;
