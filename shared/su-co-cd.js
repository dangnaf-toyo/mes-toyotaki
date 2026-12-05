/*
 * su-co-cd.js — T453: sự cố / dừng máy cho Sơn, Bavia (bảng cd_su_co), giống ô sự cố Gia công.
 *   SuCoCd.init({ congDoan: 'Sơn', onDoi: () => render() })
 *   await SuCoCd.tai(ngay, ca)                  // lần dừng đang mở (mọi ngày) + lần dừng trong ca
 *   SuCoCd.chip(maMay)                          // nhãn: ⛔ đang dừng / số lần dừng trong ca
 *   SuCoCd.nut(maMay, { idTram, maSp, khoa })   // nút ⛔ Dừng | ▶ Chạy lại
 *   SuCoCd.tong()                               // { lan, phut, dangDung } trong ca
 * Trưởng ca mở + đóng (đóng = giờ chạy lại → phút dừng). A1/A3 hiện ở màn Sự cố thiết bị cho tổ thiết bị.
 */
(function () {
  const LOAI = [
    'A1 — Sự cố thiết bị',
    'A3 — Sự cố hạ tầng (Điện, khí nén, nước...)',
    'B1 — Chất lượng sản phẩm',
    'C2 — Thiếu hàng / nguyên liệu',
    'D1 — Thiếu nhân lực',
    'E1 — Khác',
  ];
  let cfg = { congDoan: '', onDoi: null }, rows = [], ngayXem = '', caXem = '';
  const ctx = {};
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const pad = n => String(n).padStart(2, '0');
  const toLocal = d => d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()) + 'T' + pad(d.getHours()) + ':' + pad(d.getMinutes());
  const hm = ts => { const d = new Date(ts); return pad(d.getHours()) + ':' + pad(d.getMinutes()); };
  const phutTu = ts => Math.max(0, Math.round((Date.now() - new Date(ts)) / 60000));
  const ma = s => String(s || '').split(' — ')[0];
  function loi(t) { if (window.mesBaoLoi) mesBaoLoi(t); else alert(t); }

  function init(o) { cfg = Object.assign(cfg, o || {}); ganCss(); }
  async function tai(ngay, ca) {
    ngayXem = ngay; caXem = ca;
    if (!cfg.congDoan || !ngay || !ca) { rows = []; return rows; }
    const [a, b] = await Promise.all([
      sb.from('cd_su_co').select('*').eq('cong_doan', cfg.congDoan).is('gio_tro_lai', null).is('huy_luc', null).limit(200),
      sb.from('cd_su_co').select('*').eq('cong_doan', cfg.congDoan).eq('ngay', ngay).eq('ca', ca).is('huy_luc', null).limit(500),
    ]);
    if (a.error || b.error) { console.warn('cd_su_co', a.error || b.error); return rows; }
    const m = new Map();
    (a.data || []).concat(b.data || []).forEach(r => m.set(r.id, r));
    rows = Array.from(m.values()).sort((x, y) => String(x.gio_phat_sinh).localeCompare(String(y.gio_phat_sinh)));
    return rows;
  }
  const moCua = may => rows.find(r => r.ma_may === may && !r.gio_tro_lai) || null;
  const trongCa = may => rows.filter(r => r.ma_may === may && r.ngay === ngayXem && r.ca === caXem);
  const phutCua = r => r.gio_tro_lai ? Number(r.phut_dung || 0) : phutTu(r.gio_phat_sinh);

  function chip(may) {
    const o = moCua(may);
    if (o) return ' <span class="scc-chip do" title="' + esc(o.van_de || '') + '">⛔ ' + esc(ma(o.loai_su_co)) + ' · ' + phutTu(o.gio_phat_sinh) + '′</span>';
    const ds = trongCa(may);
    if (!ds.length) return '';
    return ' <span class="scc-chip" title="Dừng trong ca">Dừng ' + ds.length + ' · ' + ds.reduce((s, r) => s + phutCua(r), 0) + '′</span>';
  }
  function nut(may, c) {
    ctx[may] = c || {};
    if (c && c.khoa && !moCua(may)) return '';
    return moCua(may)
      ? '<button type="button" class="scc-btn run" data-scc="dong" data-may="' + esc(may) + '">▶ Chạy lại</button>'
      : '<button type="button" class="scc-btn" data-scc="mo" data-may="' + esc(may) + '" title="Báo dừng / sự cố">⛔ Dừng</button>';
  }
  function tong() {
    const ds = rows.filter(r => r.ngay === ngayXem && r.ca === caXem);
    return { lan: ds.length, phut: ds.reduce((s, r) => s + phutCua(r), 0), dangDung: rows.filter(r => !r.gio_tro_lai).length };
  }

  // ── Form (1 bản ghi) ────────────────────────────────────────────────────────
  function khung(tieuDe, than, nutPhai, nutTrai) {
    const w = document.createElement('div');
    w.className = 'scc-ov';
    w.innerHTML = '<div class="scc-dlg" role="dialog" aria-modal="true"><div class="scc-h">' + tieuDe + '</div><div class="scc-b">' + than +
      '</div><div class="scc-f">' + (nutTrai || '') + '<span style="flex:1"></span><button type="button" class="scc-btn" data-x>Đóng</button>' + nutPhai + '</div></div>';
    document.body.appendChild(w);
    const dong = () => { w.remove(); document.removeEventListener('keydown', esc_); };
    const esc_ = e => { if (e.key === 'Escape') dong(); };
    document.addEventListener('keydown', esc_);
    w.addEventListener('click', e => { if (e.target === w || e.target.closest('[data-x]')) dong(); });
    return { w, dong, q: s => w.querySelector(s) };
  }
  function moForm(may) {
    const c = ctx[may] || {};
    const k = khung('⛔ Báo dừng · ' + esc(may),
      '<label class="scc-l">Loại<select id="sccLoai">' + LOAI.map(l => '<option>' + esc(l) + '</option>').join('') + '</select></label>' +
      '<label class="scc-l">Vấn đề<textarea id="sccVd" rows="3" placeholder="Hiện tượng, vị trí hỏng…"></textarea></label>' +
      '<label class="scc-l">Giờ dừng<input id="sccGio" type="datetime-local" value="' + toLocal(new Date()) + '"></label>' +
      '<div class="scc-g">A1 / A3 tự báo sang tổ thiết bị.</div>',
      '<button type="button" class="scc-btn pri" id="sccOk">Báo dừng</button>');
    setTimeout(() => k.q('#sccVd').focus(), 30);
    k.q('#sccOk').onclick = async () => {
      const b = k.q('#sccOk'); b.disabled = true;
      const g = k.q('#sccGio').value;
      const { data, error } = await sb.rpc('cd_su_co_mo', { p_cong_doan: cfg.congDoan, p_ma_may: may, p_id_tram: c.idTram || null,
        p_ngay: ngayXem, p_ca: caXem, p_ma_sp: c.maSp || null, p_loai: k.q('#sccLoai').value, p_van_de: k.q('#sccVd').value,
        p_gio_phat_sinh: g ? new Date(g).toISOString() : null });
      b.disabled = false;
      if (error || !data || !data.ok) return loi((error && error.message) || (data && data.error) || 'Lỗi');
      k.dong(); await doi();
    };
  }
  function dongForm(may) {
    const o = moCua(may); if (!o) return;
    const k = khung('▶ Chạy lại · ' + esc(may),
      '<div class="scc-info"><b>' + esc(o.loai_su_co) + '</b><br>' + esc(o.van_de || '') + '<br><span class="scc-g">Dừng từ ' + hm(o.gio_phat_sinh) +
        ' · ' + phutTu(o.gio_phat_sinh) + ' phút · báo bởi ' + esc(o.nguoi_bao || '') + '</span></div>' +
      '<label class="scc-l">Nội dung xử lý<textarea id="sccXl" rows="3"></textarea></label>' +
      '<label class="scc-l">Người xử lý<input id="sccNg" autocomplete="off"></label>' +
      '<label class="scc-l">Giờ chạy lại<input id="sccGio" type="datetime-local" value="' + toLocal(new Date()) + '"></label>',
      '<button type="button" class="scc-btn pri" id="sccOk">Chạy lại</button>',
      '<button type="button" class="scc-btn" id="sccHuy" title="Báo nhầm">Huỷ báo</button>');
    setTimeout(() => k.q('#sccXl').focus(), 30);
    k.q('#sccOk').onclick = async () => {
      const b = k.q('#sccOk'); b.disabled = true;
      const g = k.q('#sccGio').value;
      const { data, error } = await sb.rpc('cd_su_co_dong', { p_id: o.id, p_gio_tro_lai: g ? new Date(g).toISOString() : null,
        p_noi_dung: k.q('#sccXl').value, p_dam_nhiem: k.q('#sccNg').value });
      b.disabled = false;
      if (error || !data || !data.ok) return loi((error && error.message) || (data && data.error) || 'Lỗi');
      k.dong(); await doi();
    };
    k.q('#sccHuy').onclick = async () => {
      const hoi = 'Huỷ lần báo dừng này (báo nhầm)?';
      k.w.style.display = 'none';   // hộp xác nhận của trang có thể nằm dưới lớp phủ này
      const ok = typeof window.hoiXacNhan === 'function' ? await window.hoiXacNhan(hoi, { nutOk: 'Huỷ báo' }) : confirm(hoi);
      k.w.style.display = '';
      if (!ok) return;
      const { data, error } = await sb.rpc('cd_su_co_huy', { p_id: o.id });
      if (error || !data || !data.ok) return loi((error && error.message) || (data && data.error) || 'Lỗi');
      k.dong(); await doi();
    };
  }
  async function doi() { await tai(ngayXem, caXem); if (cfg.onDoi) cfg.onDoi(); }

  document.addEventListener('click', e => {
    const b = e.target.closest('[data-scc]'); if (!b) return;
    e.preventDefault(); e.stopPropagation();
    if (b.dataset.scc === 'mo') moForm(b.dataset.may); else dongForm(b.dataset.may);
  }, true);

  function ganCss() {
    if (document.getElementById('sccCss')) return;
    const s = document.createElement('style'); s.id = 'sccCss';
    s.textContent = '.scc-chip{display:inline-block;font-size:11px;font-weight:700;padding:1px 7px;border-radius:10px;background:#F1F5F9;color:#64748B;white-space:nowrap;vertical-align:middle}' +
      '.scc-chip.do{background:#FEF2F2;color:#B91C1C}' +
      '.scc-btn{border:1.5px solid #B8C1CC;background:#fff;color:#0F172A;border-radius:5px;padding:4px 9px;font:600 11.5px Inter,system-ui,sans-serif;cursor:pointer;white-space:nowrap}' +
      '.scc-btn:hover{background:#F5F7FA}.scc-btn:disabled{opacity:.5}' +
      '.scc-btn.run{border-color:#047857;color:#047857}.scc-btn.pri{background:#0F5FA5;border-color:#0F5FA5;color:#fff}' +
      '.scc-ov{position:fixed;inset:0;background:rgba(15,23,42,.45);display:flex;align-items:center;justify-content:center;z-index:6000;padding:12px}' +
      '.scc-dlg{background:#fff;border-radius:10px;box-shadow:0 12px 32px rgba(15,23,42,.16);width:min(420px,100%);max-height:92vh;overflow:auto;font:13px Inter,system-ui,sans-serif;color:#0F172A}' +
      '.scc-h{padding:12px 16px;font-weight:700;font-size:14px;border-bottom:1px solid #D9DFE5}' +
      '.scc-b{padding:12px 16px;display:flex;flex-direction:column;gap:10px}' +
      '.scc-f{padding:10px 16px;border-top:1px solid #D9DFE5;display:flex;gap:8px;align-items:center}' +
      '.scc-l{display:flex;flex-direction:column;gap:4px;font-size:12px;font-weight:600;color:#64748B}' +
      '.scc-l select,.scc-l input,.scc-l textarea{border:1.5px solid #B8C1CC;border-radius:6px;padding:6px 8px;font:13px Inter,system-ui,sans-serif;color:#0F172A;width:100%}' +
      '.scc-g{font-size:11.5px;color:#64748B}.scc-info{background:#FEF2F2;border-radius:7px;padding:8px 10px;line-height:1.45}';
    document.head.appendChild(s);
  }
  window.SuCoCd = { init, tai, chip, nut, tong, moCua, LOAI };
})();
