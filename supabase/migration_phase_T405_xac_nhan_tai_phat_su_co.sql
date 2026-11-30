-- T405 (30/11/2026): Trưởng ca ca sau xác nhận sự cố đã đóng còn tái phát hay không.
--   • Áp dụng loại A1 A2 A3 B1 B2 F1 (nhóm C, D, E là việc theo kế hoạch → bỏ qua).
--   • Sự cố đóng xong → "chờ xác nhận" (tính động, không trigger). Ca KHÁC ca đóng, máy đã có
--     sản lượng → thẻ máy hỏi: Hết / Tái phát. Khớp theo MÁY với A1 A3 B2, theo KHUÔN với A2 B1 F1.
--   • Hết → đóng hẳn. Tái phát → ghi +1 lần (theo sự cố gốc) và mở sẵn sự cố mới cùng loại.
--   • Chỉ nhắc, không chặn kết ca. Chỉ tính sự cố đóng từ lúc chạy migration, trong 14 ngày.
-- ĐÃ CHẠY: staging + prod 30/11/2026.
-- Chạy lại được (if not exists / create or replace / on conflict).

create table if not exists duc_su_co_tai_phat (
  id_su_co       text primary key,            -- sự cố đã đóng được xác nhận
  ket_qua        text not null check (ket_qua in ('het', 'tai_phat')),
  id_su_co_goc   text not null,               -- sự cố đầu tiên của chuỗi tái phát
  lan_tai_phat   int  not null default 0,     -- lần tái phát thứ mấy của sự cố gốc (0 = hết)
  id_su_co_moi   text,                        -- sự cố mới mở khi tái phát
  id_dong_xn     text,
  ngay_xn        date,
  ca_xn          text,
  ma_may         text,
  nguoi_xn       text,
  nguoi_uid      uuid,
  ghi_chu        text,
  thoi_diem      timestamptz not null default now()
);
create index if not exists idx_duc_su_co_tai_phat_goc on duc_su_co_tai_phat (id_su_co_goc);
create index if not exists idx_duc_su_co_tai_phat_moi on duc_su_co_tai_phat (id_su_co_moi);
alter table duc_su_co_tai_phat enable row level security;
drop policy if exists "public read" on duc_su_co_tai_phat;
create policy "public read" on duc_su_co_tai_phat for select using (true);
revoke insert, update, delete, truncate, references, trigger on duc_su_co_tai_phat from anon, authenticated;

insert into duc_cau_hinh (khoa, gia_tri, ghi_chu)
values ('tai_phat_su_co_tu', to_jsonb(now()), 'T405: chỉ hỏi xác nhận tái phát với sự cố đóng từ thời điểm này')
on conflict (khoa) do nothing;

-- ── Danh sách sự cố chờ xác nhận tái phát ─────────────────────────────────────
create or replace function duc_su_co_cho_xn_tai_phat()
returns jsonb
language sql
stable
security definer
set search_path to 'public'
as $$
  with tu as (
    select greatest(
      coalesce((select (gia_tri #>> '{}')::timestamptz from duc_cau_hinh where khoa = 'tai_phat_su_co_tu'), now()),
      now() - interval '14 days') as t
  ),
  dong as (
    select distinct on (l.id_su_co)
           l.id_su_co, l.ngay, l.ca, l.ma_may, l.so_khuon, l.ma_sp, l.loai_su_co, l.van_de, l.noi_dung_xu_ly,
           l.gio_tro_lai, left(l.loai_su_co, 2) as ma_loai
      from duc_su_co_log l
     where l.id_su_co is not null
       and l.gio_tro_lai >= (select t from tu)
       and left(l.loai_su_co, 2) in ('A1', 'A2', 'A3', 'B1', 'B2', 'F1')
     order by l.id_su_co, l.gio_tro_lai desc
  )
  select coalesce(jsonb_agg(jsonb_build_object(
           'id_su_co', d.id_su_co, 'ngay', d.ngay, 'ca', d.ca, 'ma_may', d.ma_may, 'so_khuon', d.so_khuon,
           'ma_sp', d.ma_sp, 'ma_loai', d.ma_loai, 'loai_su_co', d.loai_su_co, 'van_de', left(coalesce(d.van_de, ''), 200),
           'noi_dung_xu_ly', left(coalesce(d.noi_dung_xu_ly, ''), 200), 'gio_dong', d.gio_tro_lai,
           'theo', case when d.ma_loai in ('A2', 'B1', 'F1') and coalesce(trim(d.so_khuon), '') <> '' then 'khuon' else 'may' end,
           'lan_truoc', (select t.lan_tai_phat from duc_su_co_tai_phat t where t.id_su_co_moi = d.id_su_co limit 1)
         ) order by d.gio_tro_lai), '[]'::jsonb)
    from dong d
   where not exists (select 1 from duc_su_co_tai_phat t where t.id_su_co = d.id_su_co)
     and not exists (select 1 from duc_ca_hien_tai c where c.open_id_su_co = d.id_su_co)
     and not exists (select 1 from duc_su_co_mo_them m where m.id_su_co = d.id_su_co);
$$;
revoke execute on function duc_su_co_cho_xn_tai_phat() from public, anon;
grant execute on function duc_su_co_cho_xn_tai_phat() to authenticated;

-- ── Xác nhận: 'het' | 'tai_phat' ───────────────────────────────────────────
create or replace function duc_su_co_xac_nhan_tai_phat(p_id_su_co text, p_ket_qua text, p_id_dong text, p_user text)
returns jsonb
language plpgsql
security definer
set search_path to 'public'
as $$
declare
  d record; c record; v_goc text; v_lan int := 0; v_moi text; v_open jsonb; v_canh_bao text;
  v_nguoi text := coalesce(nullif(duc_su_co_nguoi_hien_tai(), ''), nullif(trim(p_user), ''), '');
  v_van_de text;
begin
  if auth.uid() is null then return jsonb_build_object('ok', false, 'error', 'Chưa đăng nhập'); end if;
  if p_ket_qua not in ('het', 'tai_phat') then return jsonb_build_object('ok', false, 'error', 'Kết quả không hợp lệ'); end if;

  select l.* into d from duc_su_co_log l where l.id_su_co = p_id_su_co order by l.gio_tro_lai desc nulls last limit 1;
  if not found then return jsonb_build_object('ok', false, 'error', 'Không tìm thấy sự cố ' || p_id_su_co); end if;
  if left(d.loai_su_co, 2) not in ('A1', 'A2', 'A3', 'B1', 'B2', 'F1') then
    return jsonb_build_object('ok', false, 'error', 'Loại sự cố này không cần xác nhận tái phát');
  end if;
  if exists (select 1 from duc_ca_hien_tai where open_id_su_co = p_id_su_co)
     or exists (select 1 from duc_su_co_mo_them where id_su_co = p_id_su_co) then
    return jsonb_build_object('ok', false, 'error', 'Sự cố còn đang mở');
  end if;

  select * into c from duc_ca_hien_tai where id_dong = p_id_dong;
  if not found then return jsonb_build_object('ok', false, 'error', 'Không tìm thấy dòng sản xuất — tải lại trang'); end if;
  if c.ngay = d.ngay and c.ca = d.ca then
    return jsonb_build_object('ok', false, 'error', 'Trưởng ca CA SAU mới xác nhận tái phát');
  end if;

  v_goc := coalesce((select id_su_co_goc from duc_su_co_tai_phat where id_su_co_moi = p_id_su_co limit 1), p_id_su_co);
  if p_ket_qua = 'tai_phat' then
    v_lan := (select count(*) from duc_su_co_tai_phat where id_su_co_goc = v_goc and ket_qua = 'tai_phat') + 1;
  end if;

  insert into duc_su_co_tai_phat (id_su_co, ket_qua, id_su_co_goc, lan_tai_phat, id_dong_xn, ngay_xn, ca_xn, ma_may, nguoi_xn, nguoi_uid)
  values (p_id_su_co, p_ket_qua, v_goc, v_lan, p_id_dong, c.ngay, c.ca, c.ma_may, v_nguoi, auth.uid())
  on conflict (id_su_co) do nothing;
  if not found then return jsonb_build_object('ok', false, 'error', 'Sự cố này đã được xác nhận rồi'); end if;

  if p_ket_qua = 'tai_phat' then
    v_van_de := 'Tái phát lần ' || v_lan || ' của ' || v_goc || ': ' || left(coalesce(d.van_de, ''), 300);
    begin
      v_open := duc_open_incident(p_id_dong, d.loai_su_co, now(), v_van_de, '', '', v_nguoi);
    exception when others then
      v_open := jsonb_build_object('ok', false, 'error', sqlerrm);
    end;
    if coalesce((v_open->>'ok')::boolean, false) then
      v_moi := v_open->>'id_su_co';
      update duc_su_co_tai_phat set id_su_co_moi = v_moi where id_su_co = p_id_su_co;
    else
      v_canh_bao := 'Đã ghi tái phát nhưng chưa mở được sự cố mới (' || coalesce(v_open->>'error', '?') || ') — mở tay nếu máy phải dừng.';
      update duc_su_co_tai_phat set ghi_chu = v_canh_bao where id_su_co = p_id_su_co;
    end if;
  end if;

  return jsonb_build_object('ok', true, 'ket_qua', p_ket_qua, 'lan', v_lan, 'id_su_co_moi', v_moi, 'canh_bao', v_canh_bao);
end $$;
revoke execute on function duc_su_co_xac_nhan_tai_phat(text, text, text, text) from public, anon;
grant execute on function duc_su_co_xac_nhan_tai_phat(text, text, text, text) to authenticated;
