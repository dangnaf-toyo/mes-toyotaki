-- T456: KH ca trên bảng điều khiển Đúc = đúng số KH tuần đã lập cho (ngày, ca, máy, mã)
-- ở duc_khsx_ca — người dùng KHÔNG sửa được. Không có KH → 0.
-- Chạy lại được.

-- 1) Số KH ca theo KH tuần lập theo ca. Phương án ca của máy ngày đó phải khớp tên ca
--    (Ca ngày/Ca đêm = 2 ca 12h, Ca 1/Ca 2 = 2 ca 8h; máy chưa khai phương án = 12h).
create or replace function public.duc_kh_ca_theo_khsx(p_ngay date, p_ca text, p_ma_may text, p_ma_sp text)
returns numeric language sql stable security definer set search_path = public as $$
  select coalesce(sum(k.so_luong), 0)
  from duc_khsx_ca k
  where k.ngay = p_ngay and k.ma_may = p_ma_may and k.ma_sp = p_ma_sp
    and k.ca_so = case when p_ca in ('Ca đêm', 'Ca 2') then 2 else 1 end
    and coalesce((select m.phuong_an_ca from duc_khsx_pa_may m where m.ngay = p_ngay and m.ma_may = p_ma_may), '2 ca 12h')
        = case when p_ca in ('Ca 1', 'Ca 2') then '2 ca 8h' else '2 ca 12h' end
$$;
revoke execute on function public.duc_kh_ca_theo_khsx(date, text, text, text) from public, anon, authenticated;

-- 2) Mọi lần thêm / đổi mã / đổi KH ca ở duc_ca_hien_tai: kh_ca lấy theo KH tuần.
create or replace function public.duc_ca_hien_tai_kh_ca_theo_khsx()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if coalesce(new.ma_sp, '') <> '' and new.ngay is not null and coalesce(new.ca, '') <> '' then
    new.kh_ca := duc_kh_ca_theo_khsx(new.ngay, new.ca, new.ma_may, new.ma_sp);
  end if;
  return new;
end $$;
revoke execute on function public.duc_ca_hien_tai_kh_ca_theo_khsx() from public, anon, authenticated;

drop trigger if exists trg_duc_ca_hien_tai_kh_ca_theo_khsx on public.duc_ca_hien_tai;
create trigger trg_duc_ca_hien_tai_kh_ca_theo_khsx
  before insert or update of kh_ca, ma_sp, ngay, ca, ma_may on public.duc_ca_hien_tai
  for each row execute function public.duc_ca_hien_tai_kh_ca_theo_khsx();

-- 3) Sửa KH theo ca / phương án ca ở khsx-tuan → dòng đang chạy cập nhật KH ca theo.
create or replace function public.duc_khsx_dong_bo_kh_ca()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if tg_op in ('INSERT', 'UPDATE') then
    update duc_ca_hien_tai h set kh_ca = h.kh_ca
     where h.ngay = new.ngay and h.ma_may = new.ma_may and coalesce(h.ma_sp, '') <> '';
  end if;
  if tg_op = 'DELETE' or (tg_op = 'UPDATE' and (old.ngay, old.ma_may) is distinct from (new.ngay, new.ma_may)) then
    update duc_ca_hien_tai h set kh_ca = h.kh_ca
     where h.ngay = old.ngay and h.ma_may = old.ma_may and coalesce(h.ma_sp, '') <> '';
  end if;
  return null;
end $$;
revoke execute on function public.duc_khsx_dong_bo_kh_ca() from public, anon, authenticated;

drop trigger if exists trg_duc_khsx_ca_dong_bo_kh_ca on public.duc_khsx_ca;
create trigger trg_duc_khsx_ca_dong_bo_kh_ca
  after insert or update or delete on public.duc_khsx_ca
  for each row execute function public.duc_khsx_dong_bo_kh_ca();

drop trigger if exists trg_duc_khsx_pa_may_dong_bo_kh_ca on public.duc_khsx_pa_may;
create trigger trg_duc_khsx_pa_may_dong_bo_kh_ca
  after insert or update or delete on public.duc_khsx_pa_may
  for each row execute function public.duc_khsx_dong_bo_kh_ca();

-- 4) KH ca = 0 là hợp lệ (lên khuôn ngày/ca không có KH): bỏ chặn "<= 0" ở 3 hàm.
do $$
declare f text; d text; n text;
begin
  foreach f in array array['duc_assign_group_plan', 'duc_change_product_group', 'duc_change_product'] loop
    select pg_get_functiondef(p.oid) into d from pg_proc p join pg_namespace s on s.oid = p.pronamespace
     where s.nspname = 'public' and p.proname = f;
    if d is null then continue; end if;
    n := replace(d, $x$coalesce(nullif(v_it->>'kh_ca', '')::numeric, 0) <= 0 then$x$,
                    $x$coalesce(nullif(v_it->>'kh_ca', '')::numeric, 0) < 0 then$x$);
    n := replace(n, $x$if p_new_kh_ca is null or p_new_kh_ca <= 0 then$x$,
                    $x$if p_new_kh_ca < 0 then$x$);
    if n <> d then execute n; end if;
  end loop;
end $$;
-- Dòng đang chạy KHÔNG đồng bộ ngay: áp dụng từ lần nạp KH / lên khuôn / kết ca
-- kế tiếp (hoặc khi KH tuần của máy được sửa).
