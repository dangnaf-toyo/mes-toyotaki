-- T407: Kho NVL — thiết lập tồn Min / Max (2 con số) cho từng mã, thay cho "bề rộng" quanh kế hoạch.
-- Cột be_rong_kg + RPC nvl_update_settings GIỮ NGUYÊN (dự phòng khi bật lại Kế hoạch nhập).
-- Chạy lại được.

alter table public.nvl_cai_dat add column if not exists ton_min_kg numeric;
alter table public.nvl_cai_dat add column if not exists ton_max_kg numeric;
alter table public.nvl_cai_dat alter column be_rong_kg drop not null;

create or replace function public.nvl_update_min_max(p_ma_nvl text, p_min_kg numeric, p_max_kg numeric, p_user text)
returns jsonb
language plpgsql
security definer
set search_path to 'public'
as $$
begin
  if auth.uid() is not null and not public.has_role(variadic array['admin','kho_nvl','ke_hoach','qlsx_nhan_vien','qlsx_truong_phong']) then
    raise exception '⛔ Tài khoản không có quyền thực hiện thao tác này — cần vai trò: %', 'Kho NVL / Kế hoạch / QLSX' using errcode = '42501';
  end if;
  p_user := public.duc_ten_nguoi_hien_tai(p_user);
  if not exists (select 1 from nvl_materials where ma_nvl = p_ma_nvl) then
    return jsonb_build_object('ok', false, 'error', 'Mã NVL không hợp lệ: ' || p_ma_nvl);
  end if;
  if (p_min_kg is not null and p_min_kg < 0) or (p_max_kg is not null and p_max_kg < 0) then
    return jsonb_build_object('ok', false, 'error', 'Min/Max không được âm');
  end if;
  if p_min_kg is not null and p_max_kg is not null and p_min_kg > p_max_kg then
    return jsonb_build_object('ok', false, 'error', 'Min phải ≤ Max');
  end if;
  insert into nvl_cai_dat (ma_nvl, ton_min_kg, ton_max_kg) values (p_ma_nvl, p_min_kg, p_max_kg)
  on conflict (ma_nvl) do update set ton_min_kg = excluded.ton_min_kg, ton_max_kg = excluded.ton_max_kg;
  return jsonb_build_object('ok', true);
end;
$$;

revoke execute on function public.nvl_update_min_max(text, numeric, numeric, text) from public, anon;
grant execute on function public.nvl_update_min_max(text, numeric, numeric, text) to authenticated;
