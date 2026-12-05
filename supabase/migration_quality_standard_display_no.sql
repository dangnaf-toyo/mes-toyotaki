begin;
set local lock_timeout = '5s';
alter table public.ipqc_btk_muc drop constraint if exists ipqc_btk_muc_no_hien_thi_check;
alter table public.ipqc_btk_muc add constraint ipqc_btk_muc_no_hien_thi_check
  check (length(btrim(no_hien_thi)) between 1 and 80 and no_hien_thi !~ '[[:cntrl:]]');

CREATE OR REPLACE FUNCTION public.ipqc_btk_luu(p_ma_sp text, p_data jsonb, p_nguoi text, p_cong_doan text DEFAULT 'duc'::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_ma text := trim(coalesce(p_ma_sp, ''));
  v_cd text := coalesce(nullif(trim(p_cong_doan), ''), 'duc');
  v_cu ipqc_btk%rowtype;
  v_nhap ipqc_btk%rowtype;
  v_pb text := nullif(trim(coalesce(p_data ->> 'phien_ban', '')), '');
  v_id bigint;
  m jsonb;
  v_nos int[] := '{}';
  v_no int;
  v_kieu text;
  v_signed boolean := coalesce(p_cong_doan,'duc')='gia_cong' and coalesce((p_data->>'dung_sai_co_dau')::boolean,false);
  lo numeric;hi numeric;
  v_source bigint := nullif(p_data->>'id_nguon','')::bigint;
  v_labels text[] := '{}';
  v_items jsonb := '[]';
  v_label text;
  v_next integer;
begin
  if auth.uid() is null then raise exception 'Cần đăng nhập MES';end if;
  select coalesce(nullif(full_name,''),username) into p_nguoi from user_roles where user_id=auth.uid();
  if not public.has_role('ipqc', 'nhan_vien_oqc', 'qc_manager', 'admin') then
    return jsonb_build_object('ok', false, 'error', 'Chỉ nhân viên QC / Trưởng phòng QC được soạn bảng tuần kiểm');
  end if;
  if v_cd not in ('duc', 'gia_cong') then return jsonb_build_object('ok', false, 'error', 'Công đoạn không hợp lệ'); end if;
  if not exists (select 1 from master_products where ma_sp = v_ma) then
    return jsonb_build_object('ok', false, 'error', 'Mã SP không có trong danh mục: ' || v_ma);
  end if;
  if jsonb_array_length(coalesce(p_data -> 'muc', '[]'::jsonb)) = 0 then
    return jsonb_build_object('ok', false, 'error', 'Cần ít nhất 1 hạng mục');
  end if;
  if coalesce((p_data ->> 'so_mau')::int, 1) not between 1 and 5 then
    return jsonb_build_object('ok', false, 'error', 'Số mẫu/lần phải từ 1 đến 5');
  end if;

  perform pg_advisory_xact_lock(hashtext('ipqc_btk:' || v_cd || ':' || v_ma));
  select * into v_cu from ipqc_btk where ma_sp = v_ma and cong_doan = v_cd and(v_cd<>'gia_cong' or buoc_gia_cong is not distinct from nullif(trim(p_data->>'buoc_gia_cong'),'')) and dang_dung;
  select * into v_nhap from ipqc_btk where ma_sp = v_ma and cong_doan = v_cd and(v_cd<>'gia_cong' or buoc_gia_cong is not distinct from nullif(trim(p_data->>'buoc_gia_cong'),'')) and trang_thai <> 'da_duyet' for update;
  if v_cd='gia_cong'and(coalesce(v_nhap.buoc_gia_cong,v_cu.buoc_gia_cong)is not null)and not(p_data?'ma_ban_ve')then
      return jsonb_build_object('ok',false,'error','Mở màn Tiêu chuẩn IPQC Gia công để sửa đầy đủ đặc tính và bản vẽ');
  end if;
  if v_pb is null then
    v_pb := case when v_nhap.id is not null then v_nhap.phien_ban
                 when v_cu.id is null then 'A'
                 when v_cu.phien_ban ~ '^[A-Y]$' then chr(ascii(v_cu.phien_ban) + 1)
                 else v_cu.phien_ban || '.1' end;
  end if;
  if exists (select 1 from ipqc_btk where ma_sp = v_ma and cong_doan = v_cd and(v_cd<>'gia_cong' or buoc_gia_cong is not distinct from nullif(trim(p_data->>'buoc_gia_cong'),'')) and phien_ban = v_pb and id is distinct from v_nhap.id) then
    return jsonb_build_object('ok', false, 'error', 'Mã ' || v_ma || ' (' || ipqc_cd_ten(v_cd) || ') đã có phiên bản ' || v_pb);
  end if;

  -- The visible drawing label never becomes the ID used by measurements.
  if v_cd='gia_cong' and exists(select 1 from jsonb_array_elements(p_data->'muc') x where x ? 'no_hien_thi') then
    if v_source is not null and not exists(select 1 from ipqc_btk b where b.id=v_source and b.ma_sp=v_ma
      and b.cong_doan=v_cd) then
      raise exception 'Phiên bản nguồn không hợp lệ';
    end if;
    select coalesce(max(x.muc_no),0) into v_next from ipqc_btk_muc x join ipqc_btk b on b.id=x.id_btk
      where b.ma_sp=v_ma and b.cong_doan=v_cd;
    for m in select * from jsonb_array_elements(p_data->'muc') loop
      v_label := btrim(coalesce(m->>'no_hien_thi',''));
      if v_label='' or length(v_label)>80 or v_label ~ '[[:cntrl:]]' then
        raise exception 'Nhập ký hiệu No hợp lệ (tối đa 80 ký tự)';
      end if;
      if v_label=any(v_labels) then raise exception 'Trùng No %',v_label; end if;
      v_labels:=array_append(v_labels,v_label);
      v_no:=null;
      if v_source is not null then
        select x.muc_no into v_no from ipqc_btk_muc x join ipqc_btk b on b.id=x.id_btk
        where x.id_btk=v_source and x.muc_no=nullif(m->>'muc_no','')::integer
          and b.buoc_gia_cong is not distinct from nullif(trim(p_data->>'buoc_gia_cong'),'');
      end if;
      if v_no is null then v_next:=v_next+1; v_no:=v_next; end if;
      v_items:=v_items||jsonb_build_array(m||jsonb_build_object('muc_no',v_no,'no_hien_thi',v_label));
    end loop;
    p_data:=jsonb_set(p_data,'{muc}',v_items);
  end if;

  for m in select * from jsonb_array_elements(p_data -> 'muc') loop
    v_no := nullif(m ->> 'muc_no', '')::int;
    v_kieu := m ->> 'kieu';
    if v_no is null or v_no < 1 then return jsonb_build_object('ok', false, 'error', 'Thiếu số thứ tự (No) hạng mục'); end if;
    if v_no = any(v_nos) then return jsonb_build_object('ok', false, 'error', 'Trùng No ' || v_no); end if;
    v_nos := v_nos || v_no;
    if coalesce(trim(m ->> 'hang_muc'), '') = '' then return jsonb_build_object('ok', false, 'error', 'No ' || v_no || ': thiếu tên hạng mục'); end if;
    if v_kieu not in ('so', 'okng') then return jsonb_build_object('ok', false, 'error', 'No ' || v_no || ': kiểu phải là Đo số hoặc OK/NG'); end if;
    if v_kieu = 'so' and nullif(m->>'lsl','') is null and nullif(m->>'usl','') is null and (nullif(m ->> 'danh_nghia', '') is null or (nullif(m ->> 'dung_sai_tren', '') is null and nullif(m ->> 'dung_sai_duoi', '') is null)) then
      return jsonb_build_object('ok', false, 'error', 'No ' || v_no || ': hạng mục đo số cần giá trị danh nghĩa + dung sai');
    end if;
    if v_signed and v_kieu='so' then
      if exists(select 1 from jsonb_each_text(m)x where x.key in('danh_nghia','dung_sai_tren','dung_sai_duoi','lsl','usl')
        and nullif(x.value,'')::numeric::text in('NaN','Infinity','-Infinity'))then
        return jsonb_build_object('ok',false,'error','Giá trị và sai lệch phải là số hữu hạn');
      end if;
      lo:=coalesce(nullif(m->>'lsl','')::numeric,nullif(m->>'danh_nghia','')::numeric+nullif(m->>'dung_sai_duoi','')::numeric);
      hi:=coalesce(nullif(m->>'usl','')::numeric,nullif(m->>'danh_nghia','')::numeric+nullif(m->>'dung_sai_tren','')::numeric);
      if lo>hi then return jsonb_build_object('ok',false,'error','LSL không được lớn hơn USL');end if;
    end if;
    if v_kieu = 'okng' and coalesce(trim(m ->> 'tieu_chuan'), '') = '' then
      return jsonb_build_object('ok', false, 'error', 'No ' || v_no || ': hạng mục OK/NG cần ghi tiêu chuẩn');
    end if;
  end loop;

  if v_nhap.id is not null then
    update ipqc_btk set
      phien_ban = v_pb,
      ngay_hieu_luc = coalesce(nullif(p_data ->> 'ngay_hieu_luc', '')::date, (now() at time zone 'Asia/Ho_Chi_Minh')::date),
      so_mau = coalesce((p_data ->> 'so_mau')::int, 1),
      tan_suat = coalesce(nullif(trim(p_data ->> 'tan_suat'), ''), '2h/lần'),
      ma_bieu = coalesce(nullif(trim(p_data ->> 'ma_bieu'), ''), 'QP-82405-B'),
      ban_ve_url = coalesce(nullif(p_data ->> 'ban_ve_url', ''), v_nhap.ban_ve_url),
      ban_ve_vi_tri = coalesce(p_data -> 'ban_ve_vi_tri', v_nhap.ban_ve_vi_tri, '[]'::jsonb),
      noi_dung_sua_doi = coalesce(nullif(trim(p_data ->> 'noi_dung_sua_doi'), ''), v_nhap.noi_dung_sua_doi),
      nguoi_lap = p_nguoi, nguoi_lap_uid = auth.uid(), tao_luc = now(), gui_luc = now(),
      trang_thai = 'cho_kiem_tra',
      nguoi_kiem_tra = null, nguoi_kiem_tra_uid = null, kiem_tra_luc = null,
      nguoi_phe_duyet = null, nguoi_phe_duyet_uid = null, phe_duyet_luc = null
    where id = v_nhap.id;
    v_id := v_nhap.id;
    delete from ipqc_btk_muc where id_btk = v_id;
  else
    insert into ipqc_btk (ma_sp, cong_doan, buoc_gia_cong, phien_ban, ngay_hieu_luc, so_mau, tan_suat, ma_bieu, ban_ve_url, ban_ve_vi_tri,
      noi_dung_sua_doi, nguoi_lap, nguoi_lap_uid, dang_dung, trang_thai, gui_luc)
    values (v_ma, v_cd, nullif(trim(p_data->>'buoc_gia_cong'),''), v_pb, coalesce(nullif(p_data ->> 'ngay_hieu_luc', '')::date, (now() at time zone 'Asia/Ho_Chi_Minh')::date),
      coalesce((p_data ->> 'so_mau')::int, 1), coalesce(nullif(trim(p_data ->> 'tan_suat'), ''), '2h/lần'),
      coalesce(nullif(trim(p_data ->> 'ma_bieu'), ''), 'QP-82405-B'),
      coalesce(nullif(p_data ->> 'ban_ve_url', ''), v_cu.ban_ve_url),
      coalesce(p_data -> 'ban_ve_vi_tri', v_cu.ban_ve_vi_tri, '[]'::jsonb),
      coalesce(nullif(trim(p_data ->> 'noi_dung_sua_doi'), ''), case when v_cu.id is null then 'Lập mới' else 'Sửa đổi' end),
      p_nguoi, auth.uid(), false, 'cho_kiem_tra', now())
    returning id into v_id;
  end if;

  insert into ipqc_btk_muc (id_btk, muc_no, hang_muc, kieu, danh_nghia, dung_sai_tren, dung_sai_duoi, tieu_chuan, dung_cu, tan_suat, ma_dac_tinh, don_vi, phuong_phap, lsl, usl, co_mau, nguon_nhan_dien, dung_sai_co_dau, no_hien_thi, thu_tu_hien_thi)
  select v_id, (j.v ->> 'muc_no')::int, trim(j.v ->> 'hang_muc'), j.v ->> 'kieu',
    case when j.v ->> 'kieu' = 'so' then nullif(j.v ->> 'danh_nghia', '')::numeric end,
    case when j.v ->> 'kieu' = 'so' then case when v_signed then nullif(j.v ->> 'dung_sai_tren', '')::numeric else abs(nullif(j.v ->> 'dung_sai_tren', '')::numeric) end end,
    case when j.v ->> 'kieu' = 'so' then case when v_signed then nullif(j.v ->> 'dung_sai_duoi', '')::numeric else abs(nullif(j.v ->> 'dung_sai_duoi', '')::numeric) end end,
    nullif(trim(j.v ->> 'tieu_chuan'), ''), nullif(trim(j.v ->> 'dung_cu'), ''), nullif(trim(j.v ->> 'tan_suat'), ''),nullif(trim(j.v->>'ma_dac_tinh'),''),
    nullif(trim(j.v->>'don_vi'),''),nullif(trim(j.v->>'phuong_phap'),''),coalesce(nullif(j.v->>'lsl','')::numeric,case when v_signed and (j.v->>'kieu')='so' then nullif(j.v->>'danh_nghia','')::numeric+nullif(j.v->>'dung_sai_duoi','')::numeric end),
    coalesce(nullif(j.v->>'usl','')::numeric,case when v_signed and (j.v->>'kieu')='so' then nullif(j.v->>'danh_nghia','')::numeric+nullif(j.v->>'dung_sai_tren','')::numeric end),nullif(j.v->>'co_mau','')::integer,j.v->'nguon_nhan_dien',v_signed,
    case when v_cd='gia_cong' then nullif(j.v->>'no_hien_thi','') end,
    case when v_cd='gia_cong' and j.v ? 'no_hien_thi' then j.ord::integer end
  from jsonb_array_elements(p_data -> 'muc') with ordinality as j(v,ord);

  return jsonb_build_object('ok', true, 'id', v_id, 'phien_ban', v_pb);
end $function$
;

CREATE OR REPLACE FUNCTION public.ipqc_duc_luu_bang_tuan_kiem(p_ma_sp text, p_data jsonb, p_luu_nhap boolean DEFAULT false)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_ma text := btrim(coalesce(p_ma_sp, ''));
  v_nguon bigint := nullif(p_data->>'id_nguon', '')::bigint;
  v_nhap bigint;
  v_dang_dung bigint;
  v_ma_muc int;
  v_tiep int;
  v_no text;
  v_cac_no text[] := '{}';
  v_cac_ma int[] := '{}';
  v_muc jsonb := '[]';
  v_vi_tri jsonb;
  v_kq jsonb;
  v_loi text;
  v_id bigint;
  m jsonb;
begin
  if auth.uid() is null then raise exception 'Cần đăng nhập MES'; end if;
  if not public.has_role('ipqc', 'nhan_vien_oqc', 'qc_manager', 'admin') then
    raise exception 'Chỉ nhân viên QC / Trưởng phòng QC được soạn bảng tuần kiểm';
  end if;
  perform pg_advisory_xact_lock(hashtext('ipqc_btk:duc:' || v_ma));
  select id into v_nhap from ipqc_btk
  where ma_sp = v_ma and cong_doan = 'duc' and trang_thai <> 'da_duyet'
  for update;
  select id into v_dang_dung from ipqc_btk
  where ma_sp = v_ma and cong_doan = 'duc' and dang_dung;

  if v_nguon is not null and not exists (
    select 1 from ipqc_btk where id = v_nguon and ma_sp = v_ma and cong_doan = 'duc'
  ) then
    raise exception 'Phiên bản nguồn không hợp lệ';
  end if;
  select coalesce(max(muc.muc_no), 0) into v_tiep
  from ipqc_btk_muc muc join ipqc_btk b on b.id = muc.id_btk
  where b.ma_sp = v_ma and b.cong_doan = 'duc';

  for m in select value from jsonb_array_elements(p_data->'muc') loop
    v_no := btrim(coalesce(m->>'no_hien_thi', m->>'muc_no', ''));
    if v_no = '' or length(v_no) > 80 or v_no ~ '[[:cntrl:]]' then
      raise exception 'Nhập ký hiệu No hợp lệ (tối đa 80 ký tự): %', v_no;
    end if;
    if v_no = any(v_cac_no) then raise exception 'Trùng NO % trong phiên bản', v_no; end if;
    v_cac_no := array_append(v_cac_no, v_no);

    v_ma_muc := null;
    if v_nguon is not null then
      select muc_no into v_ma_muc from ipqc_btk_muc
      where id_btk = v_nguon and muc_no = nullif(m->>'muc_no', '')::int;
    elsif not (m ? 'no_hien_thi') then
      -- Nhập Excel ghép mã với phiên bản nháp hoặc phiên bản đang dùng.
      select muc.muc_no into v_ma_muc
      from ipqc_btk_muc muc join ipqc_btk b on b.id = muc.id_btk
      where b.ma_sp = v_ma and b.cong_doan = 'duc'
        and b.id in (v_nhap, v_dang_dung)
        and coalesce(muc.no_hien_thi, muc.muc_no::text) = v_no
        and not (muc.muc_no = any(v_cac_ma))
      order by (b.id is not distinct from v_nhap) desc
      limit 1;
    end if;
    if v_ma_muc is null then
      v_tiep := v_tiep + 1;
      v_ma_muc := v_tiep;
    end if;
    if v_ma_muc = any(v_cac_ma) then raise exception 'Trùng hạng mục nội bộ cho NO %', v_no; end if;
    v_cac_ma := array_append(v_cac_ma, v_ma_muc);
    v_muc := v_muc || jsonb_build_array(m || jsonb_build_object('muc_no', v_ma_muc));
  end loop;

  if p_data ? 'ban_ve_vi_tri' then
    select coalesce(jsonb_agg(diem.value || jsonb_build_object('no', v_cac_ma[muc.vi_tri::int])
      order by diem.vi_tri), '[]'::jsonb) into v_vi_tri
    from jsonb_array_elements(p_data->'ban_ve_vi_tri') with ordinality as diem(value, vi_tri)
    join jsonb_array_elements(p_data->'muc') with ordinality as muc(value, vi_tri)
      on diem.value->>'no' = muc.value->>'muc_no';
    p_data := jsonb_set(p_data, '{ban_ve_vi_tri}', v_vi_tri);
  else
    -- Excel giữ vị trí trên bản vẽ của những hạng mục còn được sử dụng.
    select coalesce(jsonb_agg(diem.value order by diem.vi_tri), '[]'::jsonb) into v_vi_tri
    from ipqc_btk b
    cross join lateral jsonb_array_elements(b.ban_ve_vi_tri) with ordinality as diem(value, vi_tri)
    where b.id = coalesce(v_nhap, v_dang_dung)
      and diem.value->>'no' = any(v_cac_ma::text[]);
    p_data := jsonb_set(p_data, '{ban_ve_vi_tri}', v_vi_tri);
  end if;

  v_kq := public.ipqc_btk_luu(v_ma, jsonb_set(p_data - 'buoc_gia_cong', '{muc}', v_muc), null, 'duc');
  if not coalesce((v_kq->>'ok')::boolean, false) then
    v_loi := substring(v_kq->>'error' from '^No ([0-9]+):');
    if v_loi is not null then
      v_no := v_cac_no[array_position(v_cac_ma, v_loi::int)];
      if v_no is not null then
        v_kq := jsonb_set(v_kq, '{error}', to_jsonb('No ' || v_no || ':' || substring(v_kq->>'error' from '^No [0-9]+:(.*)$')));
      end if;
    end if;
    return v_kq;
  end if;
  v_id := (v_kq->>'id')::bigint;
  update ipqc_btk_muc muc
  set no_hien_thi = v_cac_no[ds.vi_tri::int], thu_tu_hien_thi = ds.vi_tri::int
  from unnest(v_cac_ma) with ordinality as ds(ma, vi_tri)
  where muc.id_btk = v_id and muc.muc_no = ds.ma;

  if p_luu_nhap then
    update ipqc_btk set trang_thai = 'ban_nhap', gui_luc = null where id = v_id;
  end if;
  return v_kq;
end;
$function$
;

notify pgrst, 'reload schema';
commit;
