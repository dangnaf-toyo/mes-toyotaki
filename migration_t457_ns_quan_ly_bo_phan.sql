-- T457: Quản lý bộ phận (role quan_ly_bo_phan) được thêm / sửa / xoá nhân sự CỦA BỘ PHẬN MÌNH
-- trong danh mục master_employees. Admin giữ nguyên quyền toàn bộ.
-- "Của bộ phận mình": tập tổ phụ trách = bp_cong_doan() của từng mục user_roles.bo_phan_phu_trach.
--   - Dòng có to_sx  → to_sx phải thuộc tập tổ.
--   - Dòng chưa có tổ → mọi tổ của bo_phan (qua bp_cong_doan) phải thuộc tập tổ.
-- So khớp không phân biệt hoa thường ("Thiết bị" = "Thiết Bị"). Chạy lại được.

create or replace function public.ns_quan_ly_duoc(p_bo_phan text, p_to_sx text)
returns boolean
language sql
stable
security definer
set search_path to 'public'
as $$
  with t as (
    select array_agg(distinct lower(x)) as ds
    from public.user_roles u
    cross join lateral unnest(coalesce(u.bo_phan_phu_trach, '{}'::text[])) bp
    cross join lateral unnest(public.bp_cong_doan(bp)) x
    where u.user_id = auth.uid() and u.role = 'quan_ly_bo_phan'
  )
  select coalesce((
    select case
      when t.ds is null then false
      when nullif(trim(p_to_sx), '') is not null then lower(trim(p_to_sx)) = any(t.ds)
      when nullif(trim(p_bo_phan), '') is not null then
        (select bool_and(lower(y) = any(t.ds)) from unnest(public.bp_cong_doan(trim(p_bo_phan))) y)
      else false end
    from t), false);
$$;

revoke execute on function public.ns_quan_ly_duoc(text, text) from public, anon;
grant execute on function public.ns_quan_ly_duoc(text, text) to authenticated;

drop policy if exists "quan ly bo phan insert master_employees" on public.master_employees;
create policy "quan ly bo phan insert master_employees" on public.master_employees
  for insert to authenticated
  with check (public.ns_quan_ly_duoc(bo_phan, to_sx));

drop policy if exists "quan ly bo phan update master_employees" on public.master_employees;
create policy "quan ly bo phan update master_employees" on public.master_employees
  for update to authenticated
  using (public.ns_quan_ly_duoc(bo_phan, to_sx))
  with check (public.ns_quan_ly_duoc(bo_phan, to_sx));

drop policy if exists "quan ly bo phan delete master_employees" on public.master_employees;
create policy "quan ly bo phan delete master_employees" on public.master_employees
  for delete to authenticated
  using (public.ns_quan_ly_duoc(bo_phan, to_sx));
