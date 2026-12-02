// T428: Năng lực sản xuất — công thức dùng chung (quan-ly-danh-muc tab CT công đoạn + nang-luc-cnc.html)
//
// Nguồn (T433 — mỗi thông tin chỉ khai 1 nơi):
//   master_products.quy_trinh_cong_doan — mã đi qua công đoạn nào, thứ tự
//   master_products.cycle_time_s        — CT Đúc (giây/sp, đã tính cavity)
//   master_sp_quy_trinh  — CT công đoạn: (mã, công đoạn, bước OP) → CT, người/máy, NG %, máy riêng của OP
//   master_machines      — số máy hiện có (nhom_may, loai_may, so_truc) + ma_sp_dung (máy chạy mã nào)
//   forecast_san_luong   — sản lượng dự báo theo mã/tháng
//   cnc_capacity_config  — số ca/ngày, giờ/ca, ngày làm/tháng, hiệu suất, so_ca_cd {công đoạn: số ca}
//
// Công thức (1 tháng):
//   SL qua bước = SL dự báo ÷ Π(1 − NG%) của bước đó và các bước sau (bù hàng hỏng).
//   Bước có máy:  giờ máy = SL qua × CT ÷ 3600, chia đều cho các máy được chạy.
//                 máy cần = giờ máy ÷ (số ca × giờ/ca × ngày × hiệu suất)
//                 người/ca = máy cần (số lẻ) × người/máy
//   Bước tay:     giờ công = SL qua × giây công ÷ 3600
//                 người/ca = giờ công ÷ (số ca × giờ/ca × ngày × hiệu suất)
window.NangLuc = (function () {
  const CD_BO_QUA = ['Nhập kho', 'Xuất hàng', 'Nhập phôi'];
  const CD_NHOM = { 'Đúc': 'duc', 'Dập gate & cắt gate': 'dap', 'Gia Công': 'gia_cong' };
  const nhomCuaCd = cd => CD_NHOM[cd] || 'khac';
  const kieuMay = m => (m.loai_may === 'Phay CNC' && m.so_truc) ? 'Phay CNC ' + m.so_truc + ' trục' : (m.loai_may || m.ma_may);
  const laBuocMay = st => nhomCuaCd(st.cong_doan) !== 'khac';
  const cmpOp = (a, b) => String(a || '').localeCompare(String(b || ''), 'vi', { numeric: true });
  const cdCua = p => String((p && p.quy_trinh_cong_doan) || '').split(',').map(x => x.trim()).filter(x => x && !CD_BO_QUA.includes(x));
  // Máy chạy mã (theo Danh mục máy › Dùng cho mã SP) trong nhóm của công đoạn
  const mayCuaMa = (ma, cd, machines) => { const n = nhomCuaCd(cd);
    return n === 'khac' ? [] : (machines || []).filter(m => m.nhom_may === n && (m.ma_sp_dung || []).includes(ma)).map(m => m.ma_may); };

  /** T433: ghép các bước của từng mã = đường đi (master_products) × CT công đoạn (master_sp_quy_trinh).
   *  Công đoạn chưa có CT vẫn sinh 1 bước (ct_s null) để báo "thiếu CT". */
  function ghepBuoc(products, thongSo, machines) {
    const ts = {};
    (thongSo || []).forEach(r => { const k = r.ma_sp + '|' + r.cong_doan; (ts[k] = ts[k] || []).push(r); });
    const out = [];
    (products || []).forEach(p => {
      let tt = 0;
      cdCua(p).forEach(cd => {
        const mayMa = mayCuaMa(p.ma_sp, cd, machines);
        const ds = cd === 'Đúc' ? [{}] : (ts[p.ma_sp + '|' + cd] || [{}]).slice().sort((a, b) => cmpOp(a.buoc, b.buoc));
        ds.forEach(r => out.push({ ma_sp: p.ma_sp, thu_tu: ++tt, cong_doan: cd, buoc: r.buoc || '',
          may_duoc_chay: (r.may_duoc_chay || []).length ? r.may_duoc_chay : mayMa,
          ct_s: r.ct_s ?? null, nguoi_moi_may: r.nguoi_moi_may ?? null, ty_le_ng: r.ty_le_ng ?? null }));
      });
    });
    return out;
  }
  const ctCua = (st, sp) => st.cong_doan === 'Đúc' ? (Number(sp && sp.cycle_time_s) || 0) : (Number(st.ct_s) || 0);

  // Máy có thể chạy bước: danh sách chỉ định (OP / Dùng cho mã SP) → toàn bộ nhóm của công đoạn.
  function poolMay(st, machines) {
    const ds = st.may_duoc_chay || [];
    if (ds.length) return machines.filter(m => ds.includes(m.ma_may));
    const n = nhomCuaCd(st.cong_doan);
    const cung = machines.filter(m => n === 'khac' || m.nhom_may === n);   // máy cắt gate (Dập) không lẫn sang Gia công
    return n === 'khac' ? [] : cung;
  }

  function soCa(cfg, cd) {
    const r = cfg.so_ca_cd && cfg.so_ca_cd[cd];
    return Number(r != null ? r : cfg.so_ca_ngay) || 0;
  }
  // Giờ làm được của 1 máy (hoặc 1 người/ca × số ca) trong tháng
  const gioThang = (cfg, cd) => soCa(cfg, cd) * (Number(cfg.gio_ca) || 0) * (Number(cfg.ngay_lam_thang) || 0) * (Number(cfg.hieu_suat) || 0);

  /**
   * @param o.routing   ghepBuoc(...) → [{ma_sp, thu_tu, cong_doan, buoc, may_duoc_chay, ct_s, nguoi_moi_may, ty_le_ng}]
   * @param o.products  [{ma_sp, cycle_time_s}]
   * @param o.machines  [{ma_may, nhom_may, loai_may, so_truc}]
   * @param o.sl        {ma_sp: SL dự báo}
   * @param o.cfg       cnc_capacity_config
   */
  function tinh(o) {
    const spMap = {}; (o.products || []).forEach(p => { spMap[p.ma_sp] = p; });
    const bySp = {};
    (o.routing || []).filter(r => !CD_BO_QUA.includes(r.cong_doan)).forEach(r => { (bySp[r.ma_sp] = bySp[r.ma_sp] || []).push(r); });
    const cd = {};        // cong_doan → {sl, nguoi, gioMay, gioCong}
    const nhom = {};      // 'nhom|kieu máy' → {nhom, cd, may (tương đương), hienCo}
    const tai = {};       // ma_may → giờ máy
    const canhBao = [];
    const cdOf = k => (cd[k] = cd[k] || { sl: 0, nguoi: 0, gioMay: 0, gioCong: 0 });

    Object.entries(o.sl || {}).forEach(([ma, q]) => {
      q = Number(q) || 0;
      if (q <= 0) return;
      const steps = (bySp[ma] || []).slice().sort((a, b) => a.thu_tu - b.thu_tu);
      if (!steps.length) { canhBao.push({ ma, loai: 'chua_qt' }); return; }
      let ra = q;
      const slCd = {};   // SL vào bước đầu tiên của mỗi công đoạn (Gia công nhiều bước không cộng trùng)
      for (let i = steps.length - 1; i >= 0; i--) {
        const st = steps[i];
        const ng = Math.min(Number(st.ty_le_ng) || 0, 99) / 100;
        const vao = ra / (1 - ng);
        ra = vao;
        const c = cdOf(st.cong_doan);
        slCd[st.cong_doan] = vao;
        const ct = ctCua(st, spMap[ma]);
        if (!ct) { canhBao.push({ ma, loai: 'thieu_ct', cd: st.cong_doan, buoc: st.buoc }); continue; }
        const H = gioThang(o.cfg, st.cong_doan);
        const gio = vao * ct / 3600;
        if (laBuocMay(st)) {
          const pool = poolMay(st, o.machines || []);
          c.gioMay += gio;
          if (H > 0) c.nguoi += (gio / H) * (st.nguoi_moi_may == null ? 1 : Number(st.nguoi_moi_may));
          if (!pool.length) { canhBao.push({ ma, loai: 'khong_may', cd: st.cong_doan, buoc: st.buoc }); continue; }
          pool.forEach(m => {
            const phan = gio / pool.length;
            tai[m.ma_may] = (tai[m.ma_may] || 0) + phan;
            const k = m.nhom_may + '|' + kieuMay(m);
            const g = (nhom[k] = nhom[k] || { nhom: m.nhom_may, ten: kieuMay(m), cd: st.cong_doan, may: 0, gio: 0 });
            g.gio += phan;
            if (H > 0) g.may += phan / H;
          });
        } else {
          c.gioCong += gio;
          if (H > 0) c.nguoi += gio / H;
        }
      }
      Object.entries(slCd).forEach(([k, v]) => { cdOf(k).sl += v; });
    });
    // Số máy hiện có theo loại
    const hienCo = {};
    (o.machines || []).forEach(m => { const k = m.nhom_may + '|' + kieuMay(m); hienCo[k] = (hienCo[k] || 0) + 1; });
    Object.entries(nhom).forEach(([k, g]) => { g.hienCo = hienCo[k] || 0; g.can = Math.ceil(g.may - 1e-9); });
    // Tải từng máy (%)
    const mayMap = {}; (o.machines || []).forEach(m => { mayMap[m.ma_may] = m; });
    const taiPct = {};
    Object.entries(tai).forEach(([ma, gio]) => {
      const m = mayMap[ma]; const cdM = Object.keys(CD_NHOM).find(k => CD_NHOM[k] === (m && m.nhom_may)) || '';
      const H = gioThang(o.cfg, cdM);
      taiPct[ma] = H > 0 ? gio / H : 0;
    });
    return { congDoan: cd, nhomMay: nhom, taiMay: taiPct, gioMay: tai, canhBao };
  }

  return { CD_BO_QUA, nhomCuaCd, kieuMay, laBuocMay, cmpOp, cdCua, mayCuaMa, ghepBuoc, poolMay, ctCua, soCa, gioThang, tinh };
})();
