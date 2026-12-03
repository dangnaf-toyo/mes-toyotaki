-- T436 (sửa theo review trước prod): danh sách bộ phận NCP bỏ mục "QC" chung,
-- vì đã có đủ tổ IQC / IPQC / OQC. Chạy lại được. Đã chạy: staging + prod.
create or replace function public.ncp_m_departments() returns text[]
language sql stable set search_path = public as $$
  select array(
    select team from unnest(public.nvl_pdc_ds_bo_phan()) with ordinality units(unit, unit_order)
    cross join lateral unnest(public.bp_cong_doan(unit)) with ordinality teams(team, team_order)
    where team <> 'QC'
    order by unit_order, team_order
  ) || array['Đóng gói']
$$;
revoke all on function public.ncp_m_departments() from public, anon;
grant execute on function public.ncp_m_departments() to authenticated;
