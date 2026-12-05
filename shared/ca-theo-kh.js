/**
 * shared/ca-theo-kh.js — T442: kế hoạch Đúc theo MÁY × NGÀY × CA.
 *
 * Đọc duc_khsx_pa_may (phương án ca từng máy từng ngày: 2 ca 8h | 2 ca 12h) và
 * duc_khsx_ca (máy – ngày – ca 1|2 – mã – SL) do khsx-tuan.html lập, để bảng
 * điều khiển Đúc (duc-dashboard.html, mobile.html) TỰ biết phương án ca của
 * từng máy — trưởng ca không phải chọn.
 *
 * Tên ca không trùng giữa 2 phương án ('Ca ngày'/'Ca đêm' vs 'Ca 1'/'Ca 2') nên
 * biết tên ca là biết phương án (paCuaCa) — kết ca theo (ngày, ca) tự tách nhóm
 * máy 8h và máy 12h.
 *
 * Dùng: await CaKH.tai(sb, ngayGiua) → rồi CaKH.pa(ngay, may), CaKH.dong(ngay, may, caSo)…
 */
(function () {
  const PA_CA = { '2 ca 12h': ['Ca ngày', 'Ca đêm'], '2 ca 8h': ['Ca 1', 'Ca 2'] };
  // Giờ (phút trong ngày) bắt đầu – kết thúc từng ca, khớp CONFIG.SHIFT_PLANS.
  const GIO = { 'Ca ngày': [360, 1080], 'Ca đêm': [1080, 360], 'Ca 1': [360, 840], 'Ca 2': [840, 1320] };
  let paMap = {};      // 'ngay|may' -> phương án
  let caRows = [];     // duc_khsx_ca trong cửa sổ đã tải
  let daTai = false;

  const pad = n => String(n).padStart(2, '0');
  const ds = d => d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
  const cong = (s, n) => { const d = new Date(s + 'T00:00:00'); d.setDate(d.getDate() + n); return ds(d); };

  function paCuaCa(ca) { return ca === 'Ca 1' || ca === 'Ca 2' ? '2 ca 8h' : ca === 'Ca ngày' || ca === 'Ca đêm' ? '2 ca 12h' : null; }
  function caSo(ca) { return ca === 'Ca đêm' || ca === 'Ca 2' ? 2 : 1; }

  /** Tải cửa sổ ngày quanh ngayGiua (mặc định hôm nay): -3 … +8 ngày. Lỗi → giữ rỗng (hành vi cũ). */
  async function tai(sb, ngayGiua) {
    const g = ngayGiua || ds(new Date());
    const tu = cong(g, -3), den = cong(g, 8);
    try {
      const [a, b] = await Promise.all([
        sb.from('duc_khsx_pa_may').select('ngay,ma_may,phuong_an_ca').gte('ngay', tu).lte('ngay', den).limit(2000),
        sb.from('duc_khsx_ca').select('ngay,ma_may,ca_so,thu_tu,ma_sp,so_khuon,so_luong').gte('ngay', tu).lte('ngay', den).limit(3000),
      ]);
      if (a.error || b.error) throw (a.error || b.error);
      paMap = {};
      (a.data || []).forEach(r => { paMap[r.ngay + '|' + r.ma_may] = r.phuong_an_ca; });
      caRows = (b.data || []).map(r => Object.assign({}, r, { so_luong: Number(r.so_luong) || 0 }));
      daTai = true;
    } catch (e) { console.warn('CaKH.tai lỗi:', e && e.message); }
  }

  function pa(ngay, may) { return paMap[ngay + '|' + may] || null; }
  /** Máy có lập KH theo ca cho ngày này (có phương án hoặc có dòng). */
  function coKh(ngay, may) { return !!paMap[ngay + '|' + may] || caRows.some(r => r.ngay === ngay && r.ma_may === may); }
  function dong(ngay, may, so) {
    return caRows.filter(r => r.ngay === ngay && r.ma_may === may && r.ca_so === so).sort((a, b) => a.thu_tu - b.thu_tu);
  }
  /** Các phương án có máy lập KH trong ngày. */
  function paTrongNgay(ngay) {
    const s = new Set();
    Object.keys(paMap).forEach(k => { if (k.startsWith(ngay + '|')) s.add(paMap[k]); });
    return [...s];
  }
  /** Máy có KH ở đúng (ngày, ca) — ca là tên ca (xác định luôn phương án). */
  function mayCoKhCa(ngay, ca) {
    const p = paCuaCa(ca), so = caSo(ca);
    return [...new Set(caRows.filter(r => r.ngay === ngay && r.ca_so === so && r.so_luong > 0 && (pa(ngay, r.ma_may) || '2 ca 12h') === p).map(r => r.ma_may))];
  }
  /** Ngày nào đã lập KH theo ca (có ít nhất 1 dòng / phương án). */
  function ngayCoKh(ngay) { return Object.keys(paMap).some(k => k.startsWith(ngay + '|')) || caRows.some(r => r.ngay === ngay); }

  /**
   * Ca hiện tại theo đồng hồ của 1 phương án: { ngay, ca } (8h ngoài giờ 6–22h → Ca 2 vừa qua, ngoaiGio).
   * daKet(ngay, ca) → true nếu ca đó đã kết; conMo(ngay, ca) → true nếu còn dòng máy chạy ở ca đó.
   * Ca trước trong ngày chưa kết mà còn máy chạy → vẫn coi là ca đó (giống adjustSuggestedForOpenShift).
   */
  function caHienTai(p, daKet, conMo, now) {
    now = now || new Date();
    const t = now.getHours() * 60 + now.getMinutes();
    const homNay = ds(now), homQua = cong(homNay, -1);
    let cur = null;
    if (p === '2 ca 12h') cur = t >= 360 && t < 1080 ? { ngay: homNay, ca: 'Ca ngày' } : { ngay: t >= 1080 ? homNay : homQua, ca: 'Ca đêm' };
    else if (t >= 360 && t < 840) cur = { ngay: homNay, ca: 'Ca 1' };
    else if (t >= 840 && t < 1320) cur = { ngay: homNay, ca: 'Ca 2' };
    // 22h–6h: máy 8h không chạy — trả Ca 2 vừa qua (để còn kết ca nếu quên), đánh dấu ngoài giờ.
    else return { ngay: t >= 1320 ? homNay : homQua, ca: 'Ca 2', ngoaiGio: true };
    const ds2 = PA_CA[p];
    if (cur.ca === ds2[1] && cur.ngay === homNay && conMo && conMo(cur.ngay, ds2[0]) && !(daKet && daKet(cur.ngay, ds2[0]))) cur.ca = ds2[0];
    return cur;
  }

  /** Giờ kết thúc theo lịch (Date) của (ngày, ca). */
  function ketThuc(ngay, ca) {
    const g = GIO[ca]; if (!g) return null;
    const d = new Date(ngay + 'T00:00:00');
    if (g[1] < g[0]) d.setDate(d.getDate() + 1);
    d.setHours(Math.floor(g[1] / 60), g[1] % 60, 0, 0);
    return d;
  }

  /**
   * T456: KH ca CỐ ĐỊNH theo KH tuần lập theo ca — đúng số của (ngày, ca, máy, mã);
   * phương án ca của máy ngày đó phải khớp tên ca (chưa khai = 12h). Không có → 0.
   * Server cũng tự đặt (trigger duc_ca_hien_tai_kh_ca_theo_khsx), đây chỉ để hiện.
   */
  function khCa(ngay, ca, may, maSp) {
    if (!ngay || !ca || !may || !maSp) return 0;
    if ((pa(ngay, may) || '2 ca 12h') !== paCuaCa(ca)) return 0;
    return dong(ngay, may, caSo(ca)).filter(r => r.ma_sp === maSp).reduce((a, r) => a + r.so_luong, 0);
  }

  window.CaKH = { PA_CA, tai, pa, coKh, dong, paTrongNgay, mayCoKhCa, ngayCoKh, caHienTai, ketThuc, paCuaCa, caSo, khCa,
    get daTai() { return daTai; } };
})();
