-- ============================================================================
-- Phase T442 — Kế hoạch Đúc lập theo MÁY × NGÀY × CA (thay "số ca" + "SL ngày").
--
--  duc_khsx_pa_may : phương án ca của từng máy từng ngày ('2 ca 8h' | '2 ca 12h').
--                    Bảng điều khiển Đúc đọc bảng này để tự biết máy chạy ca nào
--                    (trưởng ca không phải chọn phương án).
--  duc_khsx_ca     : máy – ngày – ca (1 = Ca ngày/Ca 1, 2 = Ca đêm/Ca 2) – thứ tự
--                    mã trong ca (1, 2…) – mã SP – khuôn – số lượng.
--
--  Lưu qua RPC duc_khsx_luu_ca (thay trọn các cặp ngày–máy được gửi lên), sau đó
--  tự ĐỒNG BỘ sang 2 bảng cũ để các trang đang đọc không phải sửa:
--    duc_khsx_tuan_plan  (máy + mã, SL từng ngày = cộng các ca)
--    duc_khsx_tuan_so_ca (0 = nghỉ, 1 = chỉ ca 1, 2 = có ca 2)
--  Chỉ tuần đã lập theo bảng mới mới bị đồng bộ (tuần cũ giữ nguyên).
-- ============================================================================

create table if not exists public.duc_khsx_pa_may (
  ngay date not null,
  ma_may text not null,
  phuong_an_ca text not null check (phuong_an_ca in ('2 ca 8h', '2 ca 12h')),
  updated_by text default '',
  updated_at timestamptz not null default now(),
  primary key (ngay, ma_may)
);

create table if not exists public.duc_khsx_ca (
  id bigserial primary key,
  ngay date not null,
  ma_may text not null,
  ca_so smallint not null check (ca_so in (1, 2)),
  thu_tu smallint not null default 1 check (thu_tu between 1 and 3),
  ma_sp text not null,
  so_khuon text not null default '',
  so_luong numeric not null default 0 check (so_luong >= 0),
  ghi_chu text not null default '',
  updated_by text default '',
  updated_at timestamptz not null default now(),
  unique (ngay, ma_may, ca_so, thu_tu)
);
create index if not exists idx_duc_khsx_ca_ngay on public.duc_khsx_ca (ngay, ma_may);

alter table public.duc_khsx_pa_may enable row level security;
alter table public.duc_khsx_ca enable row level security;
drop policy if exists "khsx_pa_may read" on public.duc_khsx_pa_may;
create policy "khsx_pa_may read" on public.duc_khsx_pa_may for select to authenticated using (true);
drop policy if exists "khsx_ca read" on public.duc_khsx_ca;
create policy "khsx_ca read" on public.duc_khsx_ca for select to authenticated using (true);
-- Đọc: chỉ tài khoản đăng nhập (giống duc_khsx_tuan_plan). Ghi chỉ qua RPC (security definer).
revoke all on public.duc_khsx_pa_may, public.duc_khsx_ca from anon, authenticated;
grant select on public.duc_khsx_pa_may, public.duc_khsx_ca to authenticated;

-- ── Đồng bộ 1 tuần sang 2 bảng cũ ───────────────────────────────────────────
create or replace function public.duc_khsx_dong_bo_tuan(p_tuan date)
returns void language plpgsql security definer set search_path = public as $$
declare v_den date := p_tuan + 6;
begin
  with agg as (
    select c.ma_may, c.ma_sp,
           sum(c.so_luong) filter (where c.ngay = p_tuan)     t2,
           sum(c.so_luong) filter (where c.ngay = p_tuan + 1) t3,
           sum(c.so_luong) filter (where c.ngay = p_tuan + 2) t4,
           sum(c.so_luong) filter (where c.ngay = p_tuan + 3) t5,
           sum(c.so_luong) filter (where c.ngay = p_tuan + 4) t6,
           sum(c.so_luong) filter (where c.ngay = p_tuan + 5) t7,
           sum(c.so_luong) filter (where c.ngay = p_tuan + 6) cn,
           sum(c.so_luong) tong,
           string_agg(distinct nullif(c.so_khuon, ''), ', ') so_khuon,
           max(c.updated_by) updated_by
      from duc_khsx_ca c
     where c.ngay between p_tuan and v_den and c.so_luong > 0
     group by c.ma_may, c.ma_sp
  )
  insert into duc_khsx_tuan_plan (tuan_bat_dau, ma_may, ma_sp, ten_sp, so_khuon, kh_tuan,
                                  t2, t3, t4, t5, t6, t7, cn, ghi_chu, updated_by, updated_at)
  select p_tuan, a.ma_may, a.ma_sp, coalesce(p.ten_sp, ''), coalesce(a.so_khuon, ''), a.tong,
         coalesce(a.t2,0), coalesce(a.t3,0), coalesce(a.t4,0), coalesce(a.t5,0),
         coalesce(a.t6,0), coalesce(a.t7,0), coalesce(a.cn,0), 'Lập theo ca', coalesce(a.updated_by,''), now()
    from agg a left join master_products p on p.ma_sp = a.ma_sp
  on conflict (tuan_bat_dau, ma_may, ma_sp) do update set
    ten_sp = excluded.ten_sp, so_khuon = excluded.so_khuon, kh_tuan = excluded.kh_tuan,
    t2 = excluded.t2, t3 = excluded.t3, t4 = excluded.t4, t5 = excluded.t5,
    t6 = excluded.t6, t7 = excluded.t7, cn = excluded.cn, ghi_chu = excluded.ghi_chu,
    updated_by = excluded.updated_by, updated_at = now();

  delete from duc_khsx_tuan_plan t
   where t.tuan_bat_dau = p_tuan
     and not exists (select 1 from duc_khsx_ca c
                      where c.ngay between p_tuan and v_den and c.so_luong > 0
                        and c.ma_may = t.ma_may and c.ma_sp = t.ma_sp);

  delete from duc_khsx_tuan_so_ca where tuan_bat_dau = p_tuan;
  insert into duc_khsx_tuan_so_ca (tuan_bat_dau, ma_may, t2, t3, t4, t5, t6, t7, cn, updated_by, updated_at)
  select p_tuan, m.ma_may,
         max(case when c.ngay = p_tuan     then case when c.ca_so = 2 then 2 else 1 end else 0 end),
         max(case when c.ngay = p_tuan + 1 then case when c.ca_so = 2 then 2 else 1 end else 0 end),
         max(case when c.ngay = p_tuan + 2 then case when c.ca_so = 2 then 2 else 1 end else 0 end),
         max(case when c.ngay = p_tuan + 3 then case when c.ca_so = 2 then 2 else 1 end else 0 end),
         max(case when c.ngay = p_tuan + 4 then case when c.ca_so = 2 then 2 else 1 end else 0 end),
         max(case when c.ngay = p_tuan + 5 then case when c.ca_so = 2 then 2 else 1 end else 0 end),
         max(case when c.ngay = p_tuan + 6 then case when c.ca_so = 2 then 2 else 1 end else 0 end),
         'Lập theo ca', now()
    from (select distinct ma_may from duc_khsx_ca where ngay between p_tuan and v_den and so_luong > 0) m
    left join duc_khsx_ca c on c.ma_may = m.ma_may and c.ngay between p_tuan and v_den and c.so_luong > 0
   group by m.ma_may;
end $$;
revoke all on function public.duc_khsx_dong_bo_tuan(date) from public, anon, authenticated;

-- ── Lưu: thay trọn các cặp (ngày, máy) trong p_pham_vi ──────────────────────
-- p_pham_vi: [{ngay, ma_may}]   p_pa: [{ngay, ma_may, phuong_an_ca}]
-- p_ca: [{ngay, ma_may, ca_so, thu_tu, ma_sp, so_khuon, so_luong, ghi_chu}]
create or replace function public.duc_khsx_luu_ca(p_tuan date, p_pham_vi jsonb, p_pa jsonb, p_ca jsonb, p_user text)
returns int language plpgsql security definer set search_path = public as $$
declare v_n int;
begin
  if not public.has_role('admin','giam_doc_sx','qlsx_nhan_vien','qlsx_truong_phong','ke_hoach','quan_ly_bo_phan') then
    raise exception '⛔ Tài khoản không có quyền lập kế hoạch sản xuất' using errcode = '42501';
  end if;
  if extract(isodow from p_tuan) <> 1 then raise exception 'Tuần phải bắt đầu từ Thứ Hai'; end if;
  if exists (select 1 from jsonb_array_elements(coalesce(p_pham_vi,'[]')) e
              where (e->>'ngay')::date not between p_tuan and p_tuan + 6)
     or exists (select 1 from jsonb_array_elements(coalesce(p_ca,'[]')) e
              where not exists (select 1 from jsonb_array_elements(p_pham_vi) v
                                 where v->>'ngay' = e->>'ngay' and v->>'ma_may' = e->>'ma_may')) then
    raise exception 'Dữ liệu ngoài phạm vi tuần / máy đang lưu';
  end if;
  -- Tuần còn KH kiểu cũ (chưa có dòng theo ca) → lần lưu đầu phải bao trọn mọi máy–ngày
  -- có SL của KH cũ (nút "Chuyển KH cũ"), tránh đồng bộ xoá mất dòng cũ.
  if not exists (select 1 from duc_khsx_ca where ngay between p_tuan and p_tuan + 6)
     and exists (
       select 1 from duc_khsx_tuan_plan t
        cross join lateral (values (0,t.t2),(1,t.t3),(2,t.t4),(3,t.t5),(4,t.t6),(5,t.t7),(6,t.cn)) d(i, sl)
        where t.tuan_bat_dau = p_tuan and coalesce(d.sl,0) > 0
          and not exists (select 1 from jsonb_array_elements(p_pham_vi) v
                           where (v->>'ngay')::date = p_tuan + d.i and v->>'ma_may' = t.ma_may)) then
    raise exception 'Tuần này đang có kế hoạch kiểu cũ — bấm "Chuyển KH cũ" trước khi sửa từng ô';
  end if;

  delete from duc_khsx_ca c using jsonb_array_elements(p_pham_vi) v
   where c.ngay = (v->>'ngay')::date and c.ma_may = v->>'ma_may';
  delete from duc_khsx_pa_may c using jsonb_array_elements(p_pham_vi) v
   where c.ngay = (v->>'ngay')::date and c.ma_may = v->>'ma_may';

  insert into duc_khsx_pa_may (ngay, ma_may, phuong_an_ca, updated_by)
  select distinct on ((e->>'ngay')::date, e->>'ma_may')
         (e->>'ngay')::date, e->>'ma_may', coalesce(nullif(e->>'phuong_an_ca',''), '2 ca 12h'), coalesce(p_user,'')
    from jsonb_array_elements(coalesce(p_pa,'[]')) e;

  insert into duc_khsx_ca (ngay, ma_may, ca_so, thu_tu, ma_sp, so_khuon, so_luong, ghi_chu, updated_by)
  select (e->>'ngay')::date, e->>'ma_may', (e->>'ca_so')::smallint, coalesce((e->>'thu_tu')::smallint, 1),
         trim(e->>'ma_sp'), coalesce(trim(e->>'so_khuon'),''), coalesce((e->>'so_luong')::numeric,0),
         coalesce(e->>'ghi_chu',''), coalesce(p_user,'')
    from jsonb_array_elements(coalesce(p_ca,'[]')) e
   where coalesce(trim(e->>'ma_sp'),'') <> '';
  get diagnostics v_n = row_count;

  -- Máy–ngày có mã mà chưa có phương án → mặc định 2 ca 12h.
  insert into duc_khsx_pa_may (ngay, ma_may, phuong_an_ca, updated_by)
  select distinct c.ngay, c.ma_may, '2 ca 12h', coalesce(p_user,'')
    from duc_khsx_ca c join jsonb_array_elements(p_pham_vi) v
      on c.ngay = (v->>'ngay')::date and c.ma_may = v->>'ma_may'
  on conflict (ngay, ma_may) do nothing;

  perform public.duc_khsx_dong_bo_tuan(p_tuan);
  return v_n;
end $$;
revoke all on function public.duc_khsx_luu_ca(date, jsonb, jsonb, jsonb, text) from public, anon;
grant execute on function public.duc_khsx_luu_ca(date, jsonb, jsonb, jsonb, text) to authenticated;
