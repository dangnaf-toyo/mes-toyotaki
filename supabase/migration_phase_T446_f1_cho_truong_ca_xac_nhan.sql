-- T446: IPQC kiểm NG (máy không có sự cố mở) KHÔNG tự mở sự cố F1 nữa.
-- Tạo thông báo "chờ xác nhận" ở ô sự cố của máy; Trưởng ca bấm "Xác nhận dừng" thì mới mở F1,
-- giờ phát sinh = lúc bấm (bắt đầu tính dừng máy).
-- IPQC kiểm lại OK trước khi Trưởng ca xác nhận → thông báo tự huỷ.
-- Chạy lại được.

create table if not exists public.duc_ipqc_ng_cho_xn (
  id bigserial primary key,
  id_checkpoint text not null unique,
  id_dong text,
  ma_may text not null,
  ma_sp text,
  noi_dung text,
  nguoi_kiem text,
  tao_luc timestamptz not null default now(),
  trang_thai text not null default 'cho' check (trang_thai in ('cho', 'da_xn', 'huy')),
  xu_ly_luc timestamptz,
  xu_ly_boi text,
  id_su_co text,
  ghi_chu text
);
create index if not exists duc_ipqc_ng_cho_xn_cho on public.duc_ipqc_ng_cho_xn (ma_may) where trang_thai = 'cho';
alter table public.duc_ipqc_ng_cho_xn enable row level security;   -- chỉ đọc/ghi qua RPC

-- 1) Nộp kết quả IPQC: NG → thông báo chờ xác nhận thay vì mở F1; OK → huỷ thông báo còn chờ.
CREATE OR REPLACE FUNCTION public.duc_submit_ipqc_check(p_id_checkpoint text, p_checklist jsonb, p_ket_qua text, p_anh_urls jsonb, p_ghi_chu text, p_thoi_gian_kiem_giay numeric, p_nguoi_kiem text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_cp record; v_cht record; v_note text := ''; v_issue_text text; v_vdk_id text; v_open_result jsonb;
  v_all_pass boolean; v_any_fail boolean; v_now timestamptz := now();
begin
  if p_ket_qua not in ('OK', 'NG', 'CANH_BAO') then
    return jsonb_build_object('ok', false, 'error', 'Kết quả phải là OK, NG hoặc CANH_BAO');
  end if;
  if p_anh_urls is null or jsonb_array_length(p_anh_urls) = 0 then
    return jsonb_build_object('ok', false, 'error', 'Bắt buộc có ít nhất 1 ảnh bằng chứng');
  end if;
  if jsonb_array_length(p_anh_urls) > 10 then
    return jsonb_build_object('ok', false, 'error', 'Tối đa 10 ảnh cho 1 lần kiểm tra');
  end if;
  if p_nguoi_kiem is null or trim(p_nguoi_kiem) = '' then
    return jsonb_build_object('ok', false, 'error', 'Thiếu người kiểm');
  end if;

  select
    bool_and((elem->>'dat')::boolean is true) filter (where jsonb_array_length(coalesce(p_checklist,'[]'::jsonb)) > 0)
      and jsonb_array_length(coalesce(p_checklist,'[]'::jsonb)) > 0,
    bool_or((elem->>'dat') = 'false')
  into v_all_pass, v_any_fail
  from jsonb_array_elements(coalesce(p_checklist, '[]'::jsonb)) elem;
  v_all_pass := coalesce(v_all_pass, false);
  v_any_fail := coalesce(v_any_fail, false);

  if p_ket_qua = 'OK' and not v_all_pass then
    return jsonb_build_object('ok', false, 'error', 'Chỉ được chọn OK khi tất cả các mục kiểm đều Đạt');
  end if;
  if p_ket_qua in ('NG', 'CANH_BAO') and not v_any_fail then
    return jsonb_build_object('ok', false, 'error', 'NG / Cảnh báo cần ít nhất 1 mục kiểm Không đạt');
  end if;
  if p_ket_qua in ('NG', 'CANH_BAO') and (p_ghi_chu is null or trim(p_ghi_chu) = '') then
    return jsonb_build_object('ok', false, 'error', 'NG / Cảnh báo bắt buộc phải nhập ghi chú');
  end if;

  select id_dong, ma_may, ma_sp, loai_kiem, id_su_co_goc, id_su_co_kem into v_cp from duc_ipqc_checkpoint where id_checkpoint = p_id_checkpoint;
  if not found then return jsonb_build_object('ok', false, 'error', 'Không tìm thấy checkpoint: ' || p_id_checkpoint); end if;

  if (select trang_thai from duc_ipqc_checkpoint where id_checkpoint = p_id_checkpoint) = 'da_kiem' then
    return jsonb_build_object('ok', false, 'error', 'Điểm kiểm này đã được xử lý trước đó');
  end if;

  update duc_ipqc_checkpoint set
    trang_thai = 'da_kiem', thoi_diem_kiem_thuc_te = now(), nguoi_kiem = p_nguoi_kiem,
    ket_qua = p_ket_qua, checklist_json = coalesce(p_checklist, '[]'::jsonb),
    anh_bang_chung_url = p_anh_urls, thoi_gian_kiem_giay = p_thoi_gian_kiem_giay,
    ghi_chu = coalesce(p_ghi_chu, '')
  where id_checkpoint = p_id_checkpoint;

  update duc_ipqc_checkpoint set trang_thai = 'het_hieu_luc'
  where id_dong = v_cp.id_dong and loai_kiem = 'dinh_ky'
    and trang_thai = 'cho_kiem' and id_checkpoint <> p_id_checkpoint;

  select ngay, ca, so_khuon, open_gio_phat_sinh, open_loai_su_co, open_id_su_co into v_cht from duc_ca_hien_tai where id_dong = v_cp.id_dong;
  if not found then
    return jsonb_build_object('ok', true, 'id_checkpoint', p_id_checkpoint, 'ket_qua', p_ket_qua, 'note', 'Dòng Ca_hien_tai gốc không còn — bỏ qua liên kết ngược.');
  end if;

  v_issue_text := duc_build_ipqc_issue_text(p_ket_qua, v_cp.loai_kiem, p_checklist, p_ghi_chu);

  if p_ket_qua = 'NG' then
    if v_cht.open_gio_phat_sinh is not null then
      v_note := case
        when v_cp.loai_kiem in ('sau_su_co', 'doi_khuon') then 'Không mở thêm sự cố F1 — máy đang dừng vì sự cố chờ IPQC; sự cố đó chỉ kết thúc được khi IPQC kiểm lại OK / Cảnh báo.'
        when left(coalesce(v_cht.open_loai_su_co, ''), 2) = 'F1' then 'Không mở thêm sự cố F1 — máy đã có sự cố F1 đang mở; kết quả NG đã ghi vào lý lịch sự cố đó.'
        else 'Không mở thêm sự cố F1 — máy đang có sự cố khác mở; kết quả NG đã ghi vào lý lịch sự cố đó và báo trưởng ca.' end;
      if v_cht.open_id_su_co is not null and v_cp.id_su_co_goc is distinct from v_cht.open_id_su_co and not (v_cht.open_id_su_co = any(v_cp.id_su_co_kem)) then
        begin
          insert into duc_su_co_nhat_ky (id_su_co, su_kien, id_dong, ngay, ca, du_lieu, nguoi, nguoi_uid, nguon)
          values (v_cht.open_id_su_co, 'ipqc_ng', v_cp.id_dong, v_cht.ngay, v_cht.ca,
                  jsonb_build_object('id_checkpoint', p_id_checkpoint, 'loai_kiem', v_cp.loai_kiem,
                                     'id_su_co_kiem', v_cp.id_su_co_goc, 'noi_dung', v_issue_text),
                  p_nguoi_kiem, auth.uid(), '/rpc/duc_submit_ipqc_check');
          perform cv_pd_gui(cv_pd_ds_role(array['truong_ca']), 'ipqc', 'ipqc_ng_dang_su_co', 'ipqc_ng:' || p_id_checkpoint,
            'duc-dashboard.html',
            '🧪 IPQC kiểm NG máy ' || v_cp.ma_may || ' trong lúc đang có sự cố ' || v_cht.open_id_su_co || ' — ' || left(coalesce(v_issue_text, ''), 200),
            false);
        exception when others then raise warning 'duc_submit_ipqc_check ghi ipqc_ng: %', sqlerrm;
        end;
      end if;
    else
      -- T446: chưa mở F1 — chờ Trưởng ca bấm "Xác nhận dừng" (duc_ipqc_ng_xac_nhan).
      insert into duc_ipqc_ng_cho_xn (id_checkpoint, id_dong, ma_may, ma_sp, noi_dung, nguoi_kiem)
      values (p_id_checkpoint, v_cp.id_dong, v_cp.ma_may, v_cp.ma_sp, v_issue_text, p_nguoi_kiem)
      on conflict (id_checkpoint) do nothing;
      v_note := 'Đã báo Trưởng ca — sự cố F1 bắt đầu tính khi Trưởng ca bấm Xác nhận dừng.';
      begin
        perform cv_pd_gui(cv_pd_ds_role(array['truong_ca']), 'ipqc', 'ipqc_ng_cho_xn', 'ipqc_f1:' || p_id_checkpoint,
          'duc-dashboard.html',
          '🧪 IPQC ' || p_nguoi_kiem || ' kiểm NG máy ' || v_cp.ma_may || ' — Trưởng ca bấm "Xác nhận dừng" để dừng máy, mở sự cố F1 — ' || left(coalesce(v_issue_text, ''), 200),
          false);
      exception when others then raise warning 'duc_submit_ipqc_check chuông F1: %', sqlerrm;
      end;
    end if;
    if v_cht.so_khuon is not null and v_cht.so_khuon <> '' then
      v_vdk_id := duc_report_mold_issue(v_cht.so_khuon, v_cp.ma_may, v_cp.ma_sp, v_issue_text, p_nguoi_kiem, v_cht.ngay, v_cht.ca);
      update duc_ipqc_checkpoint set id_van_de_lien_quan = v_vdk_id where id_checkpoint = p_id_checkpoint;
    end if;
  elsif p_ket_qua = 'CANH_BAO' then
    if v_cht.so_khuon is null or v_cht.so_khuon = '' then
      v_note := 'Không tạo được báo cáo vấn đề khuôn — dòng chưa gán số khuôn.';
    else
      v_vdk_id := duc_report_mold_issue(v_cht.so_khuon, v_cp.ma_may, v_cp.ma_sp, v_issue_text, p_nguoi_kiem, v_cht.ngay, v_cht.ca);
      update duc_ipqc_checkpoint set id_van_de_lien_quan = v_vdk_id where id_checkpoint = p_id_checkpoint;
    end if;
  else
    perform duc_close_f1_incident_if_open(v_cp.id_dong, p_nguoi_kiem);
    -- T446: IPQC kiểm lại OK trước khi Trưởng ca xác nhận → huỷ thông báo NG còn chờ của máy.
    update duc_ipqc_ng_cho_xn set trang_thai = 'huy', xu_ly_luc = now(), xu_ly_boi = p_nguoi_kiem,
      ghi_chu = 'IPQC kiểm lại OK (' || p_id_checkpoint || ')'
    where ma_may = v_cp.ma_may and trang_thai = 'cho';
  end if;

  return jsonb_build_object('ok', true, 'id_checkpoint', p_id_checkpoint, 'ket_qua', p_ket_qua, 'note', v_note);
end;
$function$;

-- 2) Trưởng ca xác nhận → dừng máy, mở F1 từ lúc bấm.
create or replace function public.duc_ipqc_ng_xac_nhan(p_id bigint, p_user text)
returns jsonb
language plpgsql
security definer
set search_path to 'public'
as $$
declare
  n record; c record; v_open jsonb;
  v_nguoi text := coalesce(nullif(duc_su_co_nguoi_hien_tai(), ''), nullif(trim(p_user), ''), '');
begin
  if auth.uid() is null then return jsonb_build_object('ok', false, 'error', 'Chưa đăng nhập'); end if;

  select * into n from duc_ipqc_ng_cho_xn where id = p_id for update;
  if not found then return jsonb_build_object('ok', false, 'error', 'Không tìm thấy thông báo — tải lại trang'); end if;
  if n.trang_thai <> 'cho' then return jsonb_build_object('ok', false, 'error', 'Thông báo này đã được xử lý'); end if;

  -- Dòng đang chạy mới nhất của máy (ca có thể đã đổi sau lúc IPQC báo NG).
  select id_dong, ngay, ca, open_id_su_co, open_gio_phat_sinh into c
    from duc_ca_hien_tai where ma_may = n.ma_may order by row_seq desc nulls last limit 1;
  if not found then return jsonb_build_object('ok', false, 'error', 'Máy ' || n.ma_may || ' không có dòng sản xuất đang chạy'); end if;

  if c.open_gio_phat_sinh is not null then
    -- Máy đã có sự cố mở → ghi NG vào sự cố đó, không mở thêm.
    if c.open_id_su_co is not null then
      insert into duc_su_co_nhat_ky (id_su_co, su_kien, id_dong, ngay, ca, du_lieu, nguoi, nguoi_uid, nguon)
      values (c.open_id_su_co, 'ipqc_ng', c.id_dong, c.ngay, c.ca,
              jsonb_build_object('id_checkpoint', n.id_checkpoint, 'noi_dung', n.noi_dung),
              v_nguoi, auth.uid(), '/rpc/duc_ipqc_ng_xac_nhan');
    end if;
    update duc_ipqc_ng_cho_xn set trang_thai = 'da_xn', xu_ly_luc = now(), xu_ly_boi = v_nguoi,
      id_su_co = c.open_id_su_co, ghi_chu = 'Máy đang có sự cố mở — ghi vào sự cố đó'
    where id = p_id;
    return jsonb_build_object('ok', true, 'id_su_co', c.open_id_su_co, 'gop', true);
  end if;

  v_open := duc_set_incident_open(c.id_dong, 'F1', now(), n.noi_dung, '', '');
  if not coalesce((v_open->>'ok')::boolean, false) then
    return jsonb_build_object('ok', false, 'error', coalesce(v_open->>'error', 'Không mở được sự cố F1'));
  end if;
  update duc_ipqc_ng_cho_xn set trang_thai = 'da_xn', xu_ly_luc = now(), xu_ly_boi = v_nguoi,
    id_su_co = v_open->>'id_su_co'
  where id = p_id;
  return jsonb_build_object('ok', true, 'id_su_co', v_open->>'id_su_co', 'id_dong', c.id_dong);
end $$;
revoke execute on function public.duc_ipqc_ng_xac_nhan(bigint, text) from public, anon;
grant execute on function public.duc_ipqc_ng_xac_nhan(bigint, text) to authenticated;

-- 3) Danh sách chờ IPQC (T445) + thông báo NG chờ Trưởng ca xác nhận (ng_cho).
CREATE OR REPLACE FUNCTION public.duc_su_co_cho_ipqc_ds()
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select jsonb_build_object(
    'duoc_vuot', duc_su_co_quyen_vuot(),
    'ds', coalesce((select jsonb_agg(jsonb_build_object(
        'id_su_co', q.id_su_co, 'ma_may', q.ma_may, 'ma_sp', q.ma_sp, 'loai', q.loai_su_co, 'van_de', q.van_de,
        'dam_nhiem', q.dam_nhiem, 'gio_phat_sinh', q.gio_phat_sinh, 'gio_chay_lai', q.gio_chay_lai,
        'nguoi_chay_lai', q.nguoi_chay_lai, 'giao', g.giao, 'lan', g.lan) order by q.gio_chay_lai)
      from duc_su_co_cho_ipqc q
      cross join lateral (select max(thoi_diem) giao, count(*) lan from duc_su_co_giao_qc where id_su_co = q.id_su_co) g
      where q.trang_thai = 'cho'), '[]'::jsonb),
    'ng_cho', coalesce((select jsonb_agg(jsonb_build_object(
        'id', n.id, 'ma_may', n.ma_may, 'ma_sp', n.ma_sp, 'noi_dung', n.noi_dung,
        'nguoi_kiem', n.nguoi_kiem, 'tao_luc', n.tao_luc) order by n.tao_luc)
      from duc_ipqc_ng_cho_xn n where n.trang_thai = 'cho'), '[]'::jsonb));
$function$;
