-- T410 — Gộp danh sách bộ phận:
--   "Gia công - Sơn" = công đoạn Gia Công + Cắt viền + Đánh bóng Kẽm + Sơn
--   "Bavia - Đánh bóng" (đổi tên từ Bavia) = công đoạn Bavia
-- user_roles.bo_phan_phu_trach VẪN lưu theo CÔNG ĐOẠN (≈20 hàm quyền so theo công đoạn).
-- Chỗ nào lưu theo BỘ PHẬN (phiếu cấp NVL, phân quyền tài liệu) quy ra công đoạn bằng bp_cong_doan().
begin;

create or replace function public.bp_cong_doan(p text)
 returns text[] language sql immutable set search_path = public as $$
  select case replace(coalesce(p, ''), '–', '-')
    when 'Gia công - Sơn'    then array['Gia Công', 'Cắt viền', 'Đánh bóng Kẽm', 'Sơn']
    when 'Bavia - Đánh bóng' then array['Bavia']
    else array[p] end;
$$;

create or replace function public.cv_pd_ds_role(p_roles text[], p_bo_phan text default null)
 returns uuid[] language sql stable security definer set search_path = public as $$
  select coalesce(array_agg(distinct u.user_id), '{}')
  from user_roles u
  where (u.role = any(coalesce(p_roles, '{}')) or u.chuc_danh = any(coalesce(p_roles, '{}')))   -- T211
    and (p_bo_phan is null or coalesce(u.bo_phan_phu_trach, '{}') && bp_cong_doan(p_bo_phan));   -- T410
$$;

create or replace function public.cv_pd_ds_bo_phan(p_bo_phan text)
 returns uuid[] language sql stable security definer set search_path = public as $$
  select coalesce(array_agg(distinct u.user_id), '{}')
  from user_roles u
  where p_bo_phan is not null and coalesce(u.bo_phan_phu_trach, '{}') && bp_cong_doan(p_bo_phan);   -- T410
$$;

create or replace function public.has_doc_permission(p_category_id uuid, p_quyen text)
 returns boolean language sql stable security definer set search_path = public as $$
  select case
    when p_quyen = 'read' then auth.uid() is not null
    when p_quyen = 'write' and exists (
      select 1 from public.doc_categories c where c.id = p_category_id and c.cap = 'ky_thuat'
    ) then public.has_role('admin', 'iatf_admin')
    else
      public.has_role('admin') or exists (
        select 1 from public.document_permissions dp
        where dp.category_id = p_category_id
          and dp.quyen = p_quyen
          and bp_cong_doan(dp.bo_phan) && public.current_user_bo_phan()   -- T410
      )
  end;
$$;

create or replace function public.dcr_confirm(p_dcr_id uuid, p_bo_phan text, p_dong_y boolean, p_y_kien text)
 returns void language plpgsql security definer set search_path = public as $$
begin
  if not (public.current_user_bo_phan() && bp_cong_doan(p_bo_phan) or public.has_role('admin')) then   -- T410
    raise exception 'Bạn không thuộc bộ phận % nên không xác nhận được', p_bo_phan;
  end if;

  update public.dcr_confirmations set
    trang_thai = case when p_dong_y then 'da_xac_nhan' else 'tu_choi' end,
    nguoi_xac_nhan = auth.uid(), y_kien = p_y_kien, thoi_gian = now()
  where dcr_id = p_dcr_id and bo_phan = p_bo_phan;

  -- Khi mọi bộ phận đã có phản hồi (xác nhận/từ chối/không phản hồi), chuyển sang bước duyệt.
  if not exists (select 1 from public.dcr_confirmations where dcr_id = p_dcr_id and trang_thai = 'cho') then
    update public.document_change_requests set trang_thai = 'dang_duyet', updated_at = now()
    where id = p_dcr_id and trang_thai = 'dang_xac_nhan';
  end if;
end;
$$;

create or replace function public.nvl_pdc_ds_bo_phan()
 returns text[] language sql immutable as $$
  select array['Đúc', 'Bavia - Đánh bóng', 'Gia công - Sơn', 'OQC', 'Kỹ thuật', 'QC', 'Thiết bị'];
$$;

-- qlbp: các BỘ PHẬN mà QLBP này xác nhận được (quy từ công đoạn phụ trách).
create or replace function public.nvl_pdc_quyen()
 returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'lap',   has_role('admin', 'nhan_vien_thong_ke'),
    'admin', has_role('admin'),
    'qlbp',  case when has_role('admin') then to_jsonb(nvl_pdc_ds_bo_phan())
                  else coalesce((select jsonb_agg(b) from unnest(nvl_pdc_ds_bo_phan()) b
                                 where exists (select 1 from user_roles u where u.user_id = auth.uid()
                                                 and u.role = 'quan_ly_bo_phan'
                                                 and coalesce(u.bo_phan_phu_trach, '{}') && bp_cong_doan(b))), '[]'::jsonb) end,
    'kho',   has_role('admin', 'kho_nvl'),
    'gdhc',  has_role('admin', 'giam_doc_hanh_chinh'),
    'uid',   auth.uid());
$$;

-- Dữ liệu cũ
update nvl_phieu_cap set bo_phan = 'Bavia - Đánh bóng' where bo_phan = 'Bavia';
update nvl_phieu_cap set bo_phan = 'Gia công - Sơn' where bo_phan in ('Gia Công', 'Cắt viền', 'Đánh bóng Kẽm', 'Sơn');
update document_permissions set bo_phan = 'Bavia - Đánh bóng' where bo_phan = 'Bavia';
update document_permissions set bo_phan = 'Gia công - Sơn' where bo_phan in ('Gia Công', 'Cắt viền', 'Đánh bóng Kẽm', 'Sơn');
update dcr_confirmations set bo_phan = 'Bavia - Đánh bóng' where bo_phan = 'Bavia';

-- Tài khoản phụ trách 1 phần Gia công - Sơn → phụ trách cả nhóm.
update user_roles
   set bo_phan_phu_trach = array(select distinct x from unnest(bo_phan_phu_trach || bp_cong_doan('Gia công - Sơn')) x order by 1)
 where bo_phan_phu_trach && bp_cong_doan('Gia công - Sơn')
   and not bo_phan_phu_trach @> bp_cong_doan('Gia công - Sơn');

commit;
