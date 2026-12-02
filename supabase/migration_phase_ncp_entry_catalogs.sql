begin;

-- Reuse the MES organization catalog. Packaging remains an established NCP process.
create or replace function public.ncp_m_departments() returns text[]
language sql stable set search_path = public as $$
  select array(
    select team from unnest(public.nvl_pdc_ds_bo_phan()) with ordinality units(unit, unit_order)
    cross join lateral unnest(public.bp_cong_doan(unit)) with ordinality teams(team, team_order)
    order by unit_order, team_order
  ) || array['Đóng gói']
$$;
revoke all on function public.ncp_m_departments() from public, anon;
grant execute on function public.ncp_m_departments() to authenticated;

-- The MES code wins. A customer model is only a match when it identifies one product.
create or replace function public.ncp_m_product_customer(p_product jsonb)
returns table (customer_code text, customer_name text)
language sql stable set search_path = public as $$
  with candidates as (
    select p.ma_khach_hang, p.ten_khach_hang,
           case when lower(btrim(p.ma_sp)) = k.code then 1
                when lower(btrim(p.ma_sp_khach_hang)) = k.code then 2
                when k.code is null and lower(btrim(p.ma_sp)) = k.model then 1
                when k.code is null and lower(btrim(p.ma_sp_khach_hang)) = k.model then 2 end as priority
    from public.master_products p
    cross join lateral (
      select nullif(lower(btrim(p_product->>'code')), '') as code,
             nullif(lower(btrim(p_product->>'model')), '') as model
    ) k
    where lower(btrim(p.ma_sp)) = coalesce(k.code, k.model)
       or lower(btrim(p.ma_sp_khach_hang)) = coalesce(k.code, k.model)
  ), preferred as (
    select *, count(*) over () as matches
    from candidates where priority = (select min(priority) from candidates)
  )
  select nullif(btrim(ma_khach_hang), ''), nullif(btrim(ten_khach_hang), '')
  from preferred where matches = 1
$$;

create or replace function public.ncp_m_check_case_customer(p_customer text, p_products jsonb)
returns text language plpgsql stable set search_path = public as $$
declare
  customer_codes text[];
  customer_names text[];
  catalog_customer text;
  chosen text := nullif(lower(btrim(p_customer)), '');
begin
  select array_agg(distinct lower(c.customer_code)) filter (where c.customer_code is not null),
         array_agg(distinct lower(c.customer_name)) filter (where c.customer_name is not null),
         coalesce(min(c.customer_name), min(c.customer_code))
    into customer_codes, customer_names, catalog_customer
  from jsonb_array_elements(p_products) p
  cross join lateral public.ncp_m_product_customer(p.value) c
  where c.customer_code is not null or c.customer_name is not null;

  if cardinality(customer_codes) > 1 or cardinality(customer_names) > 1 then
    raise exception 'Các model trên phiếu khách hàng phải thuộc cùng một khách hàng.';
  end if;
  if chosen is not null and catalog_customer is not null
     and not (coalesce(chosen = any(customer_codes), false) or coalesce(chosen = any(customer_names), false)) then
    raise exception 'Khách hàng của phiếu không khớp với khách hàng trong danh mục model.';
  end if;
  return coalesce(catalog_customer, nullif(btrim(p_customer), ''));
end
$$;

create or replace function public.ncp_m_guard_case_customer()
returns trigger language plpgsql security definer set search_path = public as $$
declare products jsonb;
begin
  if new.source <> 'Khách hàng' or (old.source = new.source and old.customer is not distinct from new.customer) then
    return new;
  end if;
  select coalesce(jsonb_agg(p.value), '[]') into products
  from public.ncp_m_issue i cross join lateral jsonb_array_elements(i.products) p
  where i.case_id = new.id;
  new.customer := public.ncp_m_check_case_customer(new.customer, products);
  return new;
end
$$;

create or replace function public.ncp_m_guard_issue_customer()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  ticket public.ncp_m_case;
  products jsonb;
  catalog_customer text;
begin
  if tg_op = 'UPDATE' and old.case_id = new.case_id and (
    select jsonb_agg(coalesce(nullif(v->>'code', ''), v->>'model')) from jsonb_array_elements(old.products) v
  ) is not distinct from (
    select jsonb_agg(coalesce(nullif(v->>'code', ''), v->>'model')) from jsonb_array_elements(new.products) v
  ) then return new; end if;
  if new.products = '[]' then return new; end if;
  select * into ticket from public.ncp_m_case where id = new.case_id for update;
  if ticket.source <> 'Khách hàng' then return new; end if;
  select coalesce(jsonb_agg(p.value), '[]') || new.products into products
  from public.ncp_m_issue i cross join lateral jsonb_array_elements(i.products) p
  where i.case_id = new.case_id and i.id <> new.id;
  catalog_customer := public.ncp_m_check_case_customer(ticket.customer, products);
  if ticket.customer is null and catalog_customer is not null then
    -- The issue writer already owns the case lock. Existing issue snapshots stay unchanged.
    update public.ncp_m_case set customer = catalog_customer, version = version + 1 where id = ticket.id;
  end if;
  return new;
end
$$;

drop trigger if exists ncp_m_guard_case_customer on public.ncp_m_case;
create trigger ncp_m_guard_case_customer before update of customer, source on public.ncp_m_case
for each row execute function public.ncp_m_guard_case_customer();

drop trigger if exists ncp_m_guard_issue_customer on public.ncp_m_issue;
create trigger ncp_m_guard_issue_customer before insert or update of products, case_id on public.ncp_m_issue
for each row execute function public.ncp_m_guard_issue_customer();

revoke all on function public.ncp_m_product_customer(jsonb), public.ncp_m_check_case_customer(text, jsonb),
  public.ncp_m_guard_case_customer(), public.ncp_m_guard_issue_customer() from public, anon, authenticated;

commit;
