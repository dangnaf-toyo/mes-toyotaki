/**
 * ============================================================================
 * ipqc-btk-qc.js — T133: QC Manager
 *   IpqcBtkQc.mountEditor(el)  — tab "Quản lý tiêu chuẩn": lập bảng tuần kiểm
 *       theo mã (phiên bản A/B/..., hạng mục đo số / OK-NG, bản vẽ + vị trí đo,
 *       lịch sử sửa đổi), nhập / xuất Excel.
 *   IpqcBtkQc.mountChart(el)   — tab "Biểu đồ kiểm soát": biểu đồ I-MR / X̄-R,
 *       cảnh báo theo 4 quy tắc, Cp/Cpk, tổng quan hạng mục, đặt lại giới hạn.
 * RPC: ipqc_btk_luu / ipqc_do_du_lieu / ipqc_gioi_han_dat
 *   T163: ipqc_btk_luu chỉ tạo BẢN NHÁP chờ duyệt (NV QC soạn → TP QC kiểm tra → GĐ SX
 *   phê duyệt, ipqc_tc_duyet / ipqc_tc_huy); khoiDuyet/duyet/huy dùng chung cho checklist.
 * (supabase/migration_phase_T133_ipqc_bang_tuan_kiem.sql). Cần ipqc-spc.js,
 * SheetJS (XLSX) cho nhập/xuất Excel.
 * ============================================================================
 */
(function () {
  const S = () => window.IpqcSpc;
  const esc = s => S().esc(s);
  // T183: tiêu chuẩn tách theo công đoạn (cột cong_doan của ipqc_btk / ipqc_do_lan / ipqc_gioi_han).
  const CD = { duc: 'Đúc', gia_cong: 'Gia công' };
  const DUNG_CU = Object.freeze([
    'Thước kẹp', 'CMM', 'OMM', 'Máy đo biên dạng', 'Máy đo độ nhám', 'Thước đo cao',
    'Thước lá', 'Máy phân tích nguyên vật liệu', 'Máy kiểm tra độ cứng',
    'Máy kiểm tra lực nén', 'Máy kiểm tra màu sắc', 'Máy đo độ dày sơn',
    'Panme', 'JIG', 'Kiểm bằng mắt', 'Cân trọng lượng',
  ]);
  const COT_SAO_CHEP = Object.freeze([
    'hang_muc', 'kieu', 'danh_nghia', 'dung_sai_tren', 'dung_sai_duoi',
    'tieu_chuan', 'dung_cu', 'tan_suat',
  ]);
  let dongDaSaoChep = null;
  const noText = item => item.no_hien_thi ?? item.muc_no;
  const itemOrder = (a, b) => (a.thu_tu_hien_thi ?? a.muc_no) - (b.thu_tu_hien_thi ?? b.muc_no);
  const validCastingNo = /^[0-9]+(?:-[0-9]+)*$/;
  const noiDungDong = row => Object.fromEntries(COT_SAO_CHEP.map(key => [key, row[key] ?? '']));
  const dungCuHopLe = value => !String(value || '').trim() || DUNG_CU.includes(String(value).trim());

  function chonDungCu(value, disabled) {
    const old = String(value || '');
    const legacy = old && !DUNG_CU.includes(old)
      ? '<option value="' + esc(old) + '" selected disabled>Dữ liệu cũ: ' + esc(old) + '</option>' : '';
    return '<select data-c="dung_cu" aria-label="Dụng cụ kiểm tra" style="width:190px"' + disabled + '>' +
      '<option value="">Chọn dụng cụ</option>' + legacy + DUNG_CU.map(name =>
        '<option value="' + esc(name) + '"' + (name === old ? ' selected' : '') + '>' + esc(name) + '</option>'
      ).join('') + '</select>';
  }
  const COT = ['Mã SP', 'Phiên bản', 'Ngày hiệu lực', 'Số mẫu/lần', 'No', 'Hạng mục', 'Kiểu (Đo số / OK-NG)',
    'Danh nghĩa', 'Dung sai +', 'Dung sai −', 'Tiêu chuẩn (OK-NG)', 'Dụng cụ KT', 'Tần suất', 'Nội dung sửa đổi', 'Người phê duyệt'];

  function css() {
    if (document.getElementById('bq-css')) return;
    const st = document.createElement('style'); st.id = 'bq-css';
    st.textContent =
      '.bq{display:flex;flex-wrap:wrap;gap:12px;align-items:flex-start;font-size:13px}' +
      '.bq .side{flex:1 1 240px;max-width:290px;min-width:0;background:#fff;border:1px solid #D9DFE5;border-radius:12px;padding:10px;position:sticky;top:calc(var(--navbar-h,50px) + 8px);align-self:flex-start}' +
      '.bq .side [data-list]{max-height:calc(100vh - var(--navbar-h,50px) - 130px);min-height:200px;overflow-y:auto;overscroll-behavior:contain;padding-right:2px}' +
      '.bq .main{scroll-margin-top:calc(var(--navbar-h,50px) + 8px)}' +
      '@media (max-width:700px){.bq .side{position:static;max-width:none}.bq .side [data-list]{max-height:50vh}}' +
      '.bq .main{flex:999 1 620px;min-width:0;display:flex;flex-direction:column;gap:12px}' +
      '.bq .card{background:#fff;border:1px solid #D9DFE5;border-radius:12px;padding:12px 14px}' +
      '.bq .ttl{font-size:11px;font-weight:700;color:#64748B;text-transform:uppercase;letter-spacing:.05em;margin-bottom:8px;display:flex;align-items:center;gap:8px}' +
      '.bq .ttl .sp{flex:1}' +
      '.bq input,.bq select,.bq textarea{font:inherit;padding:6px 8px;border:1.5px solid #B8C1CC;border-radius:7px;background:#fff;box-sizing:border-box;min-width:0}' +
      '.bq label.f{display:flex;flex-direction:column;gap:3px;font-size:11px;font-weight:600;color:#64748B}' +
      '.bq .btn{font:inherit;font-weight:700;padding:7px 12px;border-radius:8px;border:1.5px solid #0F5FA5;background:#fff;color:#0F5FA5;cursor:pointer}' +
      '.bq .btn.p{background:#0F5FA5;color:#fff}.bq .btn.sm{padding:4px 9px;font-size:12px}.bq .btn.d{border-color:#FCA5A5;color:#B91C1C}' +
      '.bq .btn:disabled{opacity:.5;cursor:not-allowed}' +
      '.bq .li{display:flex;align-items:center;gap:8px;padding:7px 8px;border-radius:8px;cursor:pointer;border:1px solid transparent}' +
      '.bq .li:hover{background:#F1F5F9}.bq .li.on{background:#EFF6FF;border-color:#93C5FD}' +
      '.bq .li .m{font-family:"JetBrains Mono",monospace;font-weight:700;font-size:12.5px}.bq .li .t{font-size:11.5px;color:#64748B}' +
      '.bq .tag{font-size:11px;font-weight:700;padding:1px 7px;border-radius:10px;white-space:nowrap}' +
      '.bq .tag.ok{background:#DCFCE7;color:#166534}.bq .tag.no{background:#FEF3C7;color:#92400E}.bq .tag.ng{background:#FEE2E2;color:#991B1B}.bq .tag.w{background:#FEF3C7;color:#92400E}' +
      '.bq .flds{display:flex;flex-wrap:wrap;gap:8px 12px;align-items:flex-end}' +
      '.bq table{width:100%;border-collapse:collapse}.bq th{background:#F1F5F9;color:#475569;text-align:left;padding:6px;font-size:12px;white-space:nowrap}' +
      '.bq td{padding:4px 5px;border-top:1px solid #EEF1F5;vertical-align:middle}' +
      '.bq .tbl{overflow-x:auto}.bq .mono{font-family:"JetBrains Mono",monospace}' +
      '.bq .no{display:inline-flex;width:22px;height:22px;border-radius:50%;background:#DC2626;color:#fff;font-weight:800;align-items:center;justify-content:center;font-size:11.5px}' +
      '.bq .bv{position:relative;border:1.5px dashed #B8C1CC;border-radius:10px;background:#F8FAFC;min-height:180px;max-height:70vh;overflow:auto;color:#64748B;text-align:center}' +
      '.bq .bv.trong{display:flex;align-items:center;justify-content:center}.bq .bv .bvz{position:relative;margin:0 auto}' +
      '.bq .bv img{display:block;width:100%;height:auto;cursor:crosshair;user-select:none}.bq .bv.xem img{cursor:grab}.bq .bv.keo img{cursor:grabbing}' +
      '.bq .bvtool{display:flex;align-items:center;gap:4px;margin-left:auto;text-transform:none;letter-spacing:0}.bq .bvtool .btn{padding:3px 9px;font-size:13px;min-width:30px}' +
      '.bq .bvtool .z{font-family:"JetBrains Mono",monospace;font-size:12px;min-width:46px;text-align:center;color:#475569}' +
      '.bq .bvcard:fullscreen{background:#fff;padding:14px;overflow:auto;display:flex;flex-direction:column}.bq .bvcard:fullscreen .bv{max-height:none;flex:1}' +
      '.bq .bv .b{position:absolute;transform:translate(-50%,-50%);width:24px;height:24px;border-radius:50%;background:#DC2626;color:#fff;font-weight:800;display:flex;align-items:center;justify-content:center;font-size:12px;border:2px solid #fff;pointer-events:none}' +
      '.bq .msg{padding:8px 10px;border-radius:8px;font-weight:600;font-size:12.5px;margin-top:8px}.bq .msg.err{background:#FEF2F2;color:#B91C1C;border:1px solid #FCA5A5}.bq .msg.ok{background:#ECFDF5;color:#047857;border:1px solid #A7E3C6}' +
      '.bq .hint{font-size:11.5px;color:#64748B;margin-top:6px}' +
      '.bq .ro td input,.bq .ro td select{background:#F8FAFC}' +
      '.bq .al{border:1.5px solid #FCD34D;background:#FFFBEB;border-radius:10px;padding:8px 10px;margin-bottom:7px;cursor:pointer}' +
      '.bq .al.ng{border-color:#FCA5A5;background:#FEF2F2}.bq .al .h{display:flex;gap:6px;align-items:center;font-weight:700}.bq .al .s{font-size:11.5px;color:#64748B;margin-top:2px}' +
      '.bq .kpi{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:8px}.bq .kpi div{background:#F8FAFC;border-radius:8px;padding:7px 9px}' +
      '.bq .kpi .k{font-size:11px;color:#64748B}.bq .kpi .v{font-family:"JetBrains Mono",monospace;font-weight:800;font-size:17px}' +
      '.bq .lg{display:flex;flex-wrap:wrap;gap:6px 14px;font-size:11.5px;color:#475569;margin-top:4px}' +
      '.bq tr.clk{cursor:pointer}.bq tr.clk:hover td{background:#F8FAFC}.bq tr.sel td{background:#EFF6FF}' +
      '.bq-mask{position:fixed;inset:0;background:rgba(15,23,42,.55);z-index:9000;display:flex;align-items:center;justify-content:center;padding:14px}' +
      '.bq-dlg{background:#fff;border-radius:12px;max-width:760px;width:100%;max-height:90vh;overflow:auto;padding:14px 16px;font-size:13px}' +
      '.bq input:disabled,.bq select:disabled{background:#F8FAFC;color:#0F172A;border-color:#E2E8F0;opacity:1}' +
      '.bq .tag.no{display:inline-block;width:auto;height:auto;border-radius:10px;background:#FEF3C7;color:#92400E;font-size:11px}' +
      '.bq td.doi input,.bq td.doi select{background:#FEF9C3;border-color:#EAB308}.bq tr.moi td:first-child{box-shadow:inset 3px 0 #16A34A}' +
      '.tcd{border:1.5px solid #FCD34D;background:#FFFBEB;border-radius:10px;padding:10px 12px;margin-top:10px;font-size:13px}' +
      '.tcd .bcs{display:flex;flex-wrap:wrap;gap:6px}.tcd .bc{flex:1 1 150px;background:#fff;border:1px solid #E2E8F0;border-radius:8px;padding:6px 9px;display:flex;flex-direction:column;gap:2px;font-size:12px;color:#64748B}' +
      '.tcd .bc b{color:#0F172A}.tcd .bc.x{border-color:#A7E3C6}.tcd .bc.x b::before{content:"✓ ";color:#047857}.tcd .bc.c{border-color:#F59E0B;box-shadow:0 0 0 2px #FEF3C7}' +
      '.tcd .nut{display:flex;flex-wrap:wrap;gap:8px;margin-top:8px}' +
      '.tcd .btn{font:inherit;font-size:12.5px;font-weight:700;padding:7px 12px;border-radius:8px;border:1.5px solid #0F5FA5;background:#fff;color:#0F5FA5;cursor:pointer}.tcd .btn.p{background:#0F5FA5;color:#fff}.tcd .btn.d{border-color:#FCA5A5;color:#B91C1C}.tcd .btn:disabled{opacity:.5}' +
      '.tcd .gc{margin-top:8px;padding:7px 10px;border-radius:8px;background:#F1F5F9;color:#334155;font-size:12.5px}' +
      '.tcd .loi{margin-top:8px;padding:7px 10px;border-radius:8px;background:#FEF2F2;color:#B91C1C;border:1px solid #FCA5A5;font-weight:600;font-size:12.5px}';
    document.head.appendChild(st);
  }
  function msg(el, text, kind) { if (window.mesBaoLoi && (text && kind === 'err')) mesBaoLoi(text); /* T391 */ el.innerHTML = text ? '<div class="msg ' + (kind || 'ok') + '">' + esc(text) + '</div>' : ''; }
  async function nguoi() { try { return (await MesAuth.getCurrentUserIdentity()) || ''; } catch (e) { return ''; } }
  function ngayVN(ts) { return ts ? new Date(ts).toLocaleString('vi-VN', { hour12: false, day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }) : ''; }
  function soVN(v) { if (v === null || v === undefined) return ''; const s = String(v).trim().replace(/^[ØøФф⌀]\s*/, '').replace(',', '.'); return s; }

  // ═══════════════════════════ PHÊ DUYỆT TIÊU CHUẨN (T163) ═══════════════════════════
  // Nhân viên QC soạn → Trưởng phòng QC kiểm tra → Giám đốc SX phê duyệt. Dùng chung cho
  // bảng tuần kiểm ('btk') và checklist + PDF ('checklist', qc-manager.html).
  const TT = { ban_nhap:'Bản nháp', cho_kiem_tra: 'Chờ TP QC kiểm tra', cho_phe_duyet: 'Chờ GĐ SX phê duyệt', tra_lai: 'Bị trả lại', da_duyet: 'Đã duyệt' };
  const TT_NGAN = { ban_nhap:'bản nháp', cho_kiem_tra: 'chờ kiểm tra', cho_phe_duyet: 'chờ phê duyệt', tra_lai: 'bị trả lại' };
  const SOAN = ['ipqc', 'nhan_vien_oqc', 'qc_manager', 'admin'];
  let quyenP = null;
  /** {uid, role, soan, kiemTra, pheDuyet, huyMoi} của người đang đăng nhập (uid null = chưa đăng nhập). */
  function quyen() {
    if (!quyenP) quyenP = (async () => {
      try {
        const s = await MesAuth.getSession();
        if (!s) return { uid: null, role: null };
        const data = await MesAuth.getMyRow();
        const role = data ? data.role : null;
        const laGdsx = role === 'giam_doc_sx' || !!(data && data.chuc_danh === 'giam_doc_sx');   // T211: admin kiêm GĐSX
        const admin = role === 'admin' && typeof IS_PROD !== 'undefined' && !IS_PROD;
        return { uid: s.user.id, role, soan: SOAN.includes(role), kiemTra: admin || role === 'qc_manager', pheDuyet: admin || laGdsx,
          huyMoi: role === 'qc_manager' || role === 'admin',
          xoaBanNhap: admin || role === 'admin' || role === 'qc_manager' || laGdsx };
      } catch (e) { return { uid: null, role: null }; }
    })();
    return quyenP;
  }
  const DA_XONG = { kiem_tra: 'Đã kiểm tra — chuyển Giám đốc SX phê duyệt.', phe_duyet: 'Đã phê duyệt — IPQC áp dụng theo ngày hiệu lực của tiêu chuẩn.', tra_lai: 'Đã trả lại cho người soạn.' };
  /** Kiểm tra / phê duyệt / trả lại 1 bản nháp. Trả null nếu người dùng bấm huỷ; ném lỗi nếu không được. */
  async function duyet(loai, id, hanhDong) {
    // T261: kiểm tra / phê duyệt có ô ghi chú (không bắt buộc); trả lại thì bắt buộc lý do.
    const hoi = window.hoiGhiChuDuyet || ((nd, o) => Promise.resolve(prompt(nd + (o.batBuoc ? '' : ' (ghi chú, không bắt buộc)'))));
    const lyDo = hanhDong === 'tra_lai'
      ? await hoi('Trả lại cho người soạn?', { nutOk: 'Trả lại', nguyHiem: true, batBuoc: true, goiY: 'Lý do trả lại (người soạn sẽ thấy)' })
      : await hoi(hanhDong === 'phe_duyet' ? 'Phê duyệt tiêu chuẩn này? IPQC sẽ dùng bản được duyệt theo ngày hiệu lực đã khai báo.' : 'Kiểm tra đạt — chuyển Giám đốc SX phê duyệt?',
          { nutOk: hanhDong === 'phe_duyet' ? 'Phê duyệt' : 'Kiểm tra đạt' });
    if (lyDo === null) return null;
    if (hanhDong === 'tra_lai' && !String(lyDo).trim()) throw new Error('Nhập lý do trả lại.');
    const { data, error } = await sb.rpc('ipqc_tc_duyet', { p_loai: loai, p_id: id, p_hanh_dong: hanhDong, p_ly_do: lyDo, p_nguoi: await nguoi() });
    if (error) throw new Error(error.message);
    if (!data || !data.ok) throw new Error((data && data.error) || 'Không thực hiện được');
    return DA_XONG[hanhDong];
  }
  async function huy(loai, id) {
    if (!confirm('Huỷ bản nháp này? Nội dung đã soạn sẽ mất.')) return null;
    const { data, error } = await sb.rpc('ipqc_tc_huy', { p_loai: loai, p_id: id });
    if (error) throw new Error(error.message);
    if (!data || !data.ok) throw new Error((data && data.error) || 'Không huỷ được');
    return 'Đã huỷ bản nháp.';
  }
  /** Khối 3 bước + nút duyệt cho 1 bản nháp r (dòng ipqc_btk / duc_ipqc_tieuchuan_de_xuat). */
  function khoiDuyet(r, q) {
    css();
    const tt = r.trang_thai;
    const buoc = (ten, ai, luc, xong, cho) => '<div class="bc' + (xong ? ' x' : cho ? ' c' : '') + '"><b>' + ten + '</b><span>' +
      (xong ? esc(ai || '') + ' · ' + esc(ngayVN(luc)) : cho ? 'Đang chờ' : '—') + '</span></div>';
    let h = '<div class="tcd"><div class="bcs">' +
      buoc('Soạn', r.nguoi_lap, r.gui_luc || r.tao_luc, true, false) +
      buoc('Trưởng phòng QC kiểm tra', r.nguoi_kiem_tra, r.kiem_tra_luc, tt === 'cho_phe_duyet', tt === 'cho_kiem_tra') +
      buoc('Giám đốc SX phê duyệt', r.nguoi_phe_duyet, r.phe_duyet_luc, false, tt === 'cho_phe_duyet') + '</div>';
    if (r.ghi_chu_kiem_tra && tt === 'cho_phe_duyet') h += '<div class="gc">Ghi chú kiểm tra: ' + esc(r.ghi_chu_kiem_tra) + '</div>';   // T261
    if (tt === 'tra_lai') h += '<div class="loi">Bị trả lại bởi ' + esc(r.nguoi_tra_lai || '') + ' (' + esc(ngayVN(r.tra_lai_luc)) + '): ' + esc(r.ly_do_tra_lai || '') + ' — sửa rồi gửi lại.</div>';
    const nut = [];
    if (tt === 'cho_kiem_tra' && q.kiemTra) nut.push('<button class="btn p" type="button" data-duyet="kiem_tra">✓ Kiểm tra đạt — chuyển GĐ SX</button>', '<button class="btn d" type="button" data-duyet="tra_lai">Trả lại</button>');
    if (tt === 'cho_phe_duyet' && q.pheDuyet) nut.push('<button class="btn p" type="button" data-duyet="phe_duyet">✓ Phê duyệt — áp dụng</button>', '<button class="btn d" type="button" data-duyet="tra_lai">Trả lại</button>');
    if (q.uid && q.xoaBanNhap) nut.push('<button class="btn d" type="button" data-huy>Huỷ bản nháp</button>');
    if (nut.length) h += '<div class="nut">' + nut.join('') + '</div>';
    return h + '</div>';
  }

  // ═══════════════════════════ BẢNG TUẦN KIỂM ═══════════════════════════
  // opts.doiTrangThai(): gọi sau mỗi lần gửi duyệt / duyệt / huỷ (để trang làm mới danh sách chờ duyệt).
  async function mountEditor(el, opts) {
    css();
    const q = await quyen();
    const baoDoi = () => { if (opts && opts.doiTrangThai) opts.doiTrangThai(); };
    const st = { cd: (opts && opts.congDoan) || 'duc', products: [], btk: {}, nhap: {}, ma: null, versions: [], xem: null, rows: [], viTri: [], banVe: null, noDat: 1, sua: false, zoom: 1 };
    el.innerHTML = '<div class="bq"><div class="side"><div class="ttl"><span class="sp" data-sidettl>Bảng tuần kiểm ' + CD[st.cd] + ' theo mã</span></div>' +
      '<input type="search" data-tim placeholder="Tìm mã SP…" aria-label="Tìm mã SP" style="width:100%;margin-bottom:8px"><div data-list></div></div>' +
      '<div class="main" data-main></div></div>';
    const listEl = el.querySelector('[data-list]'), main = el.querySelector('[data-main]');
    let drawingSerial = 0, selectionSerial = 0, previewUrl = null;
    const gc = () => st.cd === 'gia_cong';
    const nextItemKey = () => Math.min(0, ...st.rows.map(row => +row.muc_no)) - 1;
    const suggestedNo = () => {
      const used = new Set(st.rows.map(row => String(noText(row)).trim()));
      let next = st.rows.length + 1;
      while (used.has(String(next))) next++;
      return String(next);
    };
    const sameStep = v => !gc() || (v.buoc_gia_cong || '') === (st.xem?.buoc_gia_cong || '');
    const number = v => String(v ?? '').trim() === '' ? null : Number(soVN(v));
    const field = (key, fallback) => st.sua && Object.hasOwn(st.fields || {}, key) ? st.fields[key] : fallback;
    const copyContent = row => ({...noiDungDong(row),...(gc()?Object.fromEntries(
      ['don_vi','phuong_phap','lsl','usl','co_mau'].map(key=>[key,row[key]??''])):{}),...(gc()?{dung_sai_co_dau:true}:{})});
    function showFailure(error) {
      console.error(error);
      let target=main.querySelector('[data-msg]');
      if(!target){target=document.createElement('div');target.dataset.msg='';main.prepend(target);}
      msg(target,'Chưa tải hoặc lưu được tiêu chuẩn. Thử lại hoặc báo quản lý QC.','err');
      target.insertAdjacentHTML('beforeend','<details><summary>Chi tiết kỹ thuật</summary><pre>'+esc(error.message||String(error))+'</pre></details>');
    }
    function releaseDrawing() {
      ++drawingSerial;
      if (previewUrl) URL.revokeObjectURL(previewUrl);
      previewUrl = null;
      st.drawingViewer?.controller.destroy();
      st.drawingViewer = null;
    }
    function veTrong() {
      main.innerHTML = '<div class="card" style="color:#64748B">Chọn 1 mã SP ở cột trái để xem / soạn bảng tuần kiểm kích thước công đoạn <b>' + CD[st.cd] + '</b>. ' +
        '<div style="margin-top:10px;display:flex;gap:8px;flex-wrap:wrap">' + (q.soan ? '<button class="btn" type="button" data-nhap>Nhập từ Excel</button>' : '') + '<button class="btn" type="button" data-mau>Tải file mẫu</button></div></div>';
    }
    veTrong();

    async function taiDanhSach() {
      const [p, b] = await Promise.all([
        sb.from('master_products').select('ma_sp,ten_sp,ten_khach_hang').order('ma_sp'),
        sb.from('ipqc_btk').select('ma_sp,phien_ban,id,dang_dung,trang_thai').eq('cong_doan', st.cd).or('dang_dung.eq.true,trang_thai.neq.da_duyet'),
      ]);
      if (p.error || b.error) throw p.error || b.error;
      st.products = p.data || [];
      st.btk = {}; st.nhap = {};
      (b.data || []).forEach(x => { if (x.dang_dung) st.btk[x.ma_sp] = x; else st.nhap[x.ma_sp] = x; });
      veDanhSach();
    }
    function veDanhSach() {
      const q2 = (el.querySelector('[data-tim]').value || '').trim().toLowerCase();
      const hang = ma => st.nhap[ma] ? 2 : st.btk[ma] ? 1 : 0;
      const ds = st.products.filter(p => !q2 || (p.ma_sp + ' ' + (p.ten_sp || '') + ' ' + (p.ten_khach_hang || '')).toLowerCase().includes(q2))
        .sort((a, b) => hang(b.ma_sp) - hang(a.ma_sp) || a.ma_sp.localeCompare(b.ma_sp));
      listEl.innerHTML = ds.map(p => {
        const nh = st.nhap[p.ma_sp];
        return '<div class="li' + (p.ma_sp === st.ma ? ' on' : '') + '" data-ma="' + esc(p.ma_sp) + '" role="button" tabindex="0">' +
          '<div style="flex:1;min-width:0"><div class="m">' + esc(p.ma_sp) + '</div><div class="t">' + esc(p.ten_sp || '') + '</div></div>' +
          (nh ? '<span class="tag ' + (nh.trang_thai === 'tra_lai' ? 'ng' : 'w') + '" title="' + esc(TT[nh.trang_thai]) + '">' + esc(nh.phien_ban) + ' · ' + (nh.trang_thai === 'ban_nhap'?'bản nháp':nh.trang_thai === 'tra_lai' ? 'trả lại' : 'chờ') + '</span>' : '') +
          (st.btk[p.ma_sp] ? '<span class="tag ok">' + esc(st.btk[p.ma_sp].phien_ban) + '</span>' : nh ? '' : '<span class="tag no">Chưa có</span>') + '</div>';
      }).join('') || '<div class="hint">Không có mã phù hợp.</div>';
    }

    // idXem: phiên bản muốn mở; mặc định bản nháp đang chờ duyệt (nếu có), không thì bản đang dùng.
    async function chonMa(ma, idXem) {
      const serial=++selectionSerial;
      releaseDrawing();
      st.ma = ma; st.zoom = 1; veDanhSach();
      // Danh sách có thanh trượt riêng: bấm mã ở cuối danh sách thì đưa nội dung bên phải lên đầu màn hình.
      const top = main.getBoundingClientRect().top;
      if (top < 0 || top > window.innerHeight * 0.5) main.scrollIntoView({ block: 'start' });
      st.sua=false;
      main.innerHTML='<div class="card hint">Đang tải tiêu chuẩn '+esc(ma)+'…</div>';
      const v = await sb.from('ipqc_btk').select('*').eq('ma_sp', ma).eq('cong_doan', st.cd).order('tao_luc', { ascending: false });
      if(serial!==selectionSerial)return;
      if (v.error) throw v.error;
      st.versions = v.data || [];
      const ids = st.versions.map(x => x.id);
      const m = ids.length ? await sb.from('ipqc_btk_muc').select('*').in('id_btk', ids).order('muc_no') : { data: [] };
      if(serial!==selectionSerial)return;
      if (m.error) throw m.error;
      st.mucAll = m.data || [];
      const chon = (idXem && st.versions.find(x => x.id === idXem)) || st.versions.find(x => x.trang_thai !== 'da_duyet') || st.versions.find(x => x.dang_dung) || null;
      await napPhienBan(chon);
    }
    // Mở 1 phiên bản ở chế độ chỉ xem (bỏ mọi chỉnh sửa chưa gửi).
    async function napPhienBan(b) {
      releaseDrawing();
      st.xem = b; st.sua = false;
      st.rows = b ? st.mucAll.filter(x => x.id_btk === b.id).map(x => ({ ...x })) : [{ muc_no: 1, kieu: 'so', hang_muc: 'Kích thước', tan_suat: '2h/lần' }];
      if(gc())st.rows=st.rows.map(row=>IpqcGcStandard.toSigned(row));
      else st.rows = b ? st.rows.sort(itemOrder).map(row => ({ ...row, no_hien_thi: String(noText(row)) }))
        : st.rows.map(row => ({ ...row, muc_no: -1, no_hien_thi: '1' }));
      if (!gc()) st.noDat = st.rows[0]?.muc_no ?? null;
      st.viTri = b ? (b.ban_ve_vi_tri || []).map(x => ({ ...x })) : [];
      st.banVe = b ? b.ban_ve_url : null;
      st.fields = {}; st.drawingFile = null; st.uploaded = null;
      st.taiLieuGoc = b?.tai_lieu_goc || null; st.drawingPreview = null; st.history = []; st.drawingStatus='';
      if (gc() && b) {
        const serial = drawingSerial;
        const history = await sb.from('ipqc_gc_tieu_chuan_lich_su').select('id,thoi_diem,du_lieu').eq('id_btk', b.id).order('id');
        if (serial !== drawingSerial) return;
        if (history.error) throw history.error;
        st.history = history.data || [];
        if (st.taiLieuGoc?.path) {
          const signed = await sb.storage.from('ipqc-gia-cong-ban-ve').createSignedUrl(st.taiLieuGoc.path, 3600);
          if (serial !== drawingSerial) return;
          if (signed.error) st.drawingStatus='Chưa mở được file bản vẽ gốc. Kiểm tra quyền truy cập hoặc thử lại.';
          else st.drawingPreview = signed.data.signedUrl;
        }
      }
      ve();
    }
    function phienBanMoi() {
      const cur = st.versions.find(x => x.dang_dung && sameStep(x));
      if (!cur) return 'A';
      return /^[A-Y]$/.test(cur.phien_ban) ? String.fromCharCode(cur.phien_ban.charCodeAt(0) + 1) : cur.phien_ban + '.1';
    }
    // So bản nháp với bản đang dùng: ô đã sửa / hạng mục mới / hạng mục bị bỏ.
    const COT_SS = ['hang_muc', 'kieu', 'danh_nghia', 'dung_sai_tren', 'dung_sai_duoi', 'tieu_chuan', 'dung_cu', 'tan_suat',
      'ma_dac_tinh','don_vi','phuong_phap','lsl','usl','co_mau'];
    function giongNhau(a, b) {
      const x = String(a ?? '').trim(), y = String(b ?? '').trim();
      return x === y || (x !== '' && y !== '' && isFinite(+soVN(x)) && isFinite(+soVN(y)) && +soVN(x) === +soVN(y));
    }
    function soSanh(cur) {
      if (!cur) return null;
      const goc = {}; st.mucAll.filter(x => x.id_btk === cur.id).forEach(x => { goc[+x.muc_no] = x; });
      const doi = st.rows.map(r => { const g = goc[+r.muc_no]; return g ? COT_SS.filter(c => !giongNhau(r[c], g[c])).concat(
        !gc() && String(noText(r)) !== String(noText(g)) ? ['no_hien_thi'] : []) : null; });
      const nos = new Set(st.rows.map(r => +r.muc_no));
      return { cur, doi, bo: Object.values(goc).filter(g => !nos.has(+g.muc_no)) };
    }

    // Vẽ lại toàn bộ, giữ nguyên vị trí cuộn của bản vẽ đang phóng to.
    function ve() {
      const bvCu = main.querySelector('[data-bv]');
      const cuon = bvCu ? [bvCu.scrollLeft, bvCu.scrollTop] : null;
      veNoiDung();
      const bv = main.querySelector('[data-bv]'), im = bv && bv.querySelector('img');
      if (!cuon || !im) return;
      const traLai = () => { bv.scrollLeft = cuon[0]; bv.scrollTop = cuon[1]; };
      if (im.complete) traLai(); else im.addEventListener('load', traLai, { once: true });
    }
    const diemHtml = v => '<span class="b" style="left:' + v.x + '%;top:' + v.y + '%">' + esc(noText(st.rows.find(row => String(row.muc_no) === String(v.no)) || { muc_no: v.no })) + '</span>';
    // Chỉ vẽ lại các số vị trí đo (không vẽ lại cả trang → không thoát chế độ toàn màn hình).
    function veDiem() {
      const w = main.querySelector('[data-bv] .bvz');
      if (!w) return ve();
      w.querySelectorAll('.b').forEach(x => x.remove());
      w.insertAdjacentHTML('beforeend', st.viTri.map(diemHtml).join(''));
      const sel = main.querySelector('[data-nodat]'); if (sel) sel.value = String(st.noDat);
    }
    // Phóng to / thu nhỏ, giữ nguyên điểm (cx, cy) của khung (mặc định giữa khung).
    function datZoom(z, cx, cy) {
      const bv = main.querySelector('[data-bv]'), w = bv && bv.querySelector('.bvz');
      if (!w) return;
      z = Math.min(8, Math.max(1, Math.round(z * 100) / 100));
      if (cx == null) { cx = bv.clientWidth / 2; cy = bv.clientHeight / 2; }
      const rx = (bv.scrollLeft + cx) / w.offsetWidth, ry = (bv.scrollTop + cy) / w.offsetHeight;
      st.zoom = z; w.style.width = z * 100 + '%';
      bv.scrollLeft = rx * w.offsetWidth - cx; bv.scrollTop = ry * w.offsetHeight - cy;
      const pct = main.querySelector('[data-zpct]'); if (pct) pct.textContent = Math.round(z * 100) + '%';
    }

    function gcFields(dis) {
      const b=st.xem||{};
      return '<div class="hint">Tiêu chuẩn dùng để đối chiếu kết quả. File CMM/kết quả đo nhập tại IPQC Gia công → Nhập kết quả.</div>' +
        '<div class="flds" style="margin-top:10px">' +
        [['ma_ban_ve','Mã bản vẽ'],['buoc_gia_cong','Bước gia công']].map(([key,label])=>
          '<label class="f">'+label+'<input data-f="'+key+'" value="'+esc(field(key,b[key]||''))+'"'+dis+'></label>').join('') +
        '<span class="hint">Bước phân biệt nguyên công cùng Model/Revision; kết quả đo tự lấy theo tiêu chuẩn. Giữ trống nếu tiêu chuẩn cũ chưa phân loại.</span></div>';
    }
    function gcCells(row,dis,doi) {
      return ['ma_dac_tinh','don_vi','phuong_phap','lsl','usl','co_mau'].map(key=>
        '<td'+(doi?.includes(key)?' class="doi"':'')+'><input data-c="'+key+'" value="'+esc(row[key]??'')+'"'+
        (key==='co_mau'?' type="number" min="1" max="100" step="1"':'')+dis+' style="width:100px"></td>').join('')+
        '<td><input type="checkbox" data-c="da_xac_nhan" aria-label="Xác nhận đặc tính '+esc(row.muc_no)+'"'+
        (row.da_xac_nhan?' checked':'')+dis+'></td>';
    }
    function gcDrawing(sua) {
      const url=st.drawingPreview||st.banVe;
      return '<div class="card" data-gc-drawing style="flex:1 1 280px;min-width:0"><div class="ttl">Bản vẽ tiêu chuẩn Gia công</div>'+
        (url ? '<div data-drawing-viewer></div>':'<p class="hint">Chưa có bản vẽ gốc. Có thể soạn tiêu chuẩn thủ công.</p>')+
        (sua?'<label class="f">Bản vẽ PDF / JPG / PNG (tùy chọn)<input type="file" data-up accept="application/pdf,image/png,image/jpeg,.pdf,.jpg,.jpeg,.png"></label>'+
          '<p class="hint">Chỉ đính kèm để tham khảo. Nhập và xác nhận đặc tính thủ công ở bảng bên phải. File kết quả đo CMM nhập tại IPQC Gia công.</p>':'')+
        '<p data-drawing-status class="hint">'+esc(st.drawingStatus||'')+'</p></div>';
    }
    function mountGcDrawing() {
      const slot = main.querySelector('[data-drawing-viewer]');
      const url = st.drawingPreview || st.banVe;
      if (!slot || !url) return;
      if (st.drawingViewer?.url === url) { slot.replaceWith(st.drawingViewer.element);return; }
      st.drawingViewer?.controller.destroy();
      const name = st.drawingFile?.name || st.taiLieuGoc?.name || '';
      st.drawingViewer = {url,element:slot,controller:IpqcDrawingViewer.mount(slot,{
        url,name,pdf:/\.pdf(?:\?|$)/i.test(name || url)})};
    }
    function gcHistory() {
      return '<div class="card"><div class="ttl">Lịch sử lưu nội dung tiêu chuẩn</div><div class="tbl"><table><tr><th>Lần lưu</th><th>Thời điểm</th><th>Revision</th><th>Bản vẽ</th><th>Số đặc tính</th></tr>'+
        st.history.map(row=>'<tr><td>'+esc(row.id)+'</td><td>'+esc(ngayVN(row.thoi_diem))+'</td><td>'+esc(row.du_lieu?.tieu_chuan?.phien_ban||'')+'</td><td>'+
          esc(row.du_lieu?.tieu_chuan?.ma_ban_ve||'')+'</td><td>'+esc(row.du_lieu?.muc?.length||0)+'</td></tr>').join('')+'</table></div></div>';
    }
    function veNoiDung() {
      const p = st.products.find(x => x.ma_sp === st.ma) || {};
      const b = st.xem;
      const cur = st.versions.find(x => x.dang_dung && sameStep(x)) || null;
      const nhap = st.versions.find(x => x.trang_thai !== 'da_duyet' && sameStep(x)) || null;
      // T185: IPQC đo theo bản đã duyệt có ngày hiệu lực <= hôm nay (ipqc_tc_hieu_luc), có thể khác bản "đang dùng".
      const homNay = new Date(Date.now() + 7 * 3600e3).toISOString().slice(0, 10);
      const ngayVi = d => d ? d.split('-').reverse().join('/') : '';
      const hieuLuc = st.versions.filter(x => sameStep(x) && x.trang_thai === 'da_duyet' && (!x.ngay_hieu_luc || x.ngay_hieu_luc <= homNay))
        .sort((x, y) => String(y.ngay_hieu_luc || '').localeCompare(String(x.ngay_hieu_luc || ''))
          || String(y.phe_duyet_luc || '').localeCompare(String(x.phe_duyet_luc || '')) || y.id - x.id)[0] || null;
      const choHl = v => !!(v && v.dang_dung && v.ngay_hieu_luc && v.ngay_hieu_luc > homNay);
      const laNhap = !!(b && b.trang_thai !== 'da_duyet');
      const cu = b && !laNhap && !b.dang_dung;
      const ss = laNhap ? soSanh(cur) : null;
      const sua = q.soan && st.sua;   // đang ở chế độ chỉnh sửa
      const dis = sua ? '' : ' disabled';
      const tenPb = v => esc(v.phien_ban) + (gc()?' · '+esc(v.buoc_gia_cong||'Chưa phân loại bước'):'') + (choHl(v) ? ' (chờ hiệu lực ' + ngayVi(v.ngay_hieu_luc) + ')'
        : v.dang_dung ? ' (đang dùng)' : hieuLuc && v.id === hieuLuc.id ? ' (IPQC đang dùng)'
        : v.trang_thai !== 'da_duyet' ? ' (' + TT_NGAN[v.trang_thai] + ')' : ' (cũ)');
      let canhBao = '';
      if (cu) canhBao = 'Đang xem phiên bản cũ ' + esc(b.phien_ban) + ' (chỉ xem). Gửi duyệt sẽ tạo bản nháp từ nội dung này' + (nhap ? ', ghi đè bản nháp ' + esc(nhap.phien_ban) : '') + '.';
      else if (!laNhap && nhap) canhBao = 'Mã này đang có bản nháp ' + esc(nhap.phien_ban) + ' (' + esc(TT_NGAN[nhap.trang_thai]) + ') — chọn ở ô "Đang xem". Gửi duyệt từ đây sẽ ghi đè bản nháp đó.';
      else if (!cur) canhBao = 'Mã chưa có bảng tuần kiểm ' + CD[st.cd] + ' được duyệt — IPQC ' + CD[st.cd] + ' chưa đo theo bảng tuần kiểm cho mã này.';
      if (choHl(cur)) canhBao = (canhBao ? canhBao + ' ' : '') + 'Phiên bản ' + esc(cur.phien_ban) + ' đã duyệt, có hiệu lực từ ' + ngayVi(cur.ngay_hieu_luc) +
        ' — đến ngày đó IPQC vẫn đo theo ' + (hieuLuc ? 'phiên bản ' + esc(hieuLuc.phien_ban) : 'không có bảng tuần kiểm') + '.';
      const cdKhac = st.cd === 'duc' ? 'gia_cong' : 'duc';
      main.innerHTML =
        '<div class="card"><div class="flds">' +
          '<div style="flex:1 1 220px"><div style="font-size:11px;color:#64748B;font-weight:600">Biểu kiểm tra tuần kiểm · ' + esc(field('ma_bieu', (b && b.ma_bieu) || 'QP-82405-B')) + '</div>' +
          '<div style="font-size:19px;font-weight:800">' + esc(st.ma) + ' <span class="tag ' + (st.cd === 'duc' ? 'ok' : 'w') + '" style="font-size:12px;vertical-align:middle">' + CD[st.cd] + '</span> <span style="font-size:13px;color:#475569;font-weight:600">' + esc(p.ten_sp || '') + '</span></div>'+ (gc()?'<div class="hint">Khách hàng: '+esc(p.ten_khach_hang||'Chưa khai báo')+'</div>':'')+'</div>' +
          '<label class="f">Đang xem<select data-pb>' + (st.versions.length ? st.versions.map(v => '<option value="' + v.id + '"' + (b && v.id === b.id ? ' selected' : '') + '>' + tenPb(v) + ' — ' + esc(v.ngay_hieu_luc || '') + '</option>').join('') : '<option>Chưa có — lập mới</option>') + '</select></label>' +
          (q.soan ? '<button class="btn" type="button" data-nhap>Nhập từ Excel</button>' : '') + '<button class="btn" type="button" data-mau>Tải file mẫu</button>' +
          (b ? '<button class="btn" type="button" data-xuat>Xuất Excel</button>' : '') +
          (gc()&&b&&q.soan&&!sua?'<button class="btn" type="button" data-copy-model>Sao chép tiêu chuẩn sang Model khác</button>':'')+
          (q.huyMoi && st.versions.length && !sua ? '<button class="btn" type="button" data-doicd="' + cdKhac + '" title="Xếp lại: chuyển mọi phiên bản + kết quả đo + giới hạn kiểm soát của mã này sang công đoạn ' + CD[cdKhac] + '">Chuyển sang ' + CD[cdKhac] + '</button>' : '') +
        '</div>' +
        (laNhap ? khoiDuyet(b, q) : '') +
        (canhBao ? '<div class="msg ' + (cu || nhap ? 'err' : 'ok') + '">' + canhBao + '</div>' : '') +
        (gc()?gcFields(dis):'')+
        (gc()&&b?.nguon_sao_chep?'<div class="hint">Nguồn sao chép: '+esc(b.nguon_sao_chep.model_nguon)+' · Revision '+esc(b.nguon_sao_chep.phien_ban_nguon)+' · '+esc(b.nguon_sao_chep.nguoi_sao_chep)+' · '+esc(ngayVN(b.nguon_sao_chep.thoi_diem))+'. Đính kèm bản vẽ phù hợp Model đích.</div>':'')+
        '<div class="flds" style="margin-top:10px">' +
          '<label class="f">Phiên bản' + (sua && !laNhap ? ' mới' : '') + '<input data-f="phien_ban" value="' + esc(field('phien_ban', !sua&&b?b.phien_ban:nhap ? nhap.phien_ban : phienBanMoi())) + '" style="width:70px"' + dis + '></label>' +
          '<label class="f">Ngày hiệu lực<input type="date" data-f="ngay_hieu_luc" value="' + esc(field('ngay_hieu_luc', (laNhap||!sua) && b?.ngay_hieu_luc ? b.ngay_hieu_luc : new Date(Date.now() + 7 * 3600e3).toISOString().slice(0, 10))) + '"' + dis + '></label>' +
          '<label class="f">Số mẫu đo / lần<select data-f="so_mau"' + dis + '>' + [1, 2, 3, 4, 5].map(n => '<option value="' + n + '"' + (Number(field('so_mau', (b && b.so_mau) || 1)) === n ? ' selected' : '') + '>' + n + (n === 1 ? ' (I-MR)' : ' (X̄-R)') + '</option>').join('') + '</select></label>' +
          '<label class="f">Tần suất<input data-f="tan_suat" value="' + esc(field('tan_suat', (b && b.tan_suat) || '2h/lần')) + '" style="width:90px"' + dis + '></label>' +
          '<label class="f">Mã biểu<input data-f="ma_bieu" value="' + esc(field('ma_bieu', (b && b.ma_bieu) || 'QP-82405-B')) + '" style="width:110px"' + dis + '></label>' +
          '<label class="f" style="flex:1 1 200px">Nội dung sửa đổi<input data-f="noi_dung_sua_doi" value="' + esc(field('noi_dung_sua_doi', laNhap ? b.noi_dung_sua_doi || '' : cur ? '' : 'Lập mới')) + '" placeholder="VD: Sửa dung sai hạng mục 2"' + dis + '></label>' +
          (sua ? '<button class="btn p" type="button" data-luu>' + (nhap ? 'Cập nhật bản nháp ' + esc(nhap.phien_ban) + ' & gửi lại' : 'Gửi duyệt phiên bản mới') + '</button>' +
            (!gc() ? '<button class="btn" type="button" data-luu-nhap>Lưu bản nháp</button>' : '') +
            '<button class="btn" type="button" data-huysua>Huỷ chỉnh sửa</button>'
            : q.soan ? '<button class="btn p" type="button" data-sua>✏️ ' + (b ? 'Chỉnh sửa' : 'Lập bảng tuần kiểm') + '</button>' : '') +
        '</div>' +
        '<div class="hint">' + (sua ? 'Đang chỉnh sửa. Gửi duyệt → Trưởng phòng QC kiểm tra → Giám đốc SX phê duyệt. IPQC dùng bản đang dùng đến khi bản mới được phê duyệt.'
          : q.soan ? 'Đang ở chế độ xem. Bấm "Chỉnh sửa" để sửa rồi gửi duyệt.'
          : q.uid ? 'Chỉ nhân viên QC / Trưởng phòng QC được soạn bảng tuần kiểm.' : 'Đăng nhập để soạn / duyệt.') + '</div><div data-msg></div></div>' +
        '<div style="display:flex;flex-wrap:wrap;gap:12px;align-items:stretch">' +
          (gc()?gcDrawing(sua):'<div class="card bvcard" style="flex:1 1 280px;min-width:0"><div class="ttl"><span class="sp">Bản vẽ vị trí đo</span>' +
            (st.banVe ? '<div class="bvtool"><button class="btn sm" type="button" data-zoom="-" title="Thu nhỏ" aria-label="Thu nhỏ">−</button>' +
              '<span class="z" data-zpct>' + Math.round(st.zoom * 100) + '%</span><button class="btn sm" type="button" data-zoom="+" title="Phóng to" aria-label="Phóng to">+</button>' +
              '<button class="btn sm" type="button" data-zoom="1" title="Vừa khung">Vừa khung</button>' +
              '<button class="btn sm" type="button" data-zoom="fs" title="Toàn màn hình (Esc để thoát)" aria-label="Toàn màn hình">⛶</button></div>' : '') + '</div>' +
            '<div class="bv' + (st.banVe ? (sua ? '' : ' xem') : ' trong') + '" data-bv>' + (st.banVe ? '<div class="bvz" style="width:' + st.zoom * 100 + '%"><img src="' + esc(st.banVe) + '" alt="Bản vẽ" draggable="false">' + st.viTri.map(diemHtml).join('') + '</div>'
              : '<div>[Chưa có bản vẽ]' + (sua ? '<br><span style="font-size:11.5px">Tải ảnh PNG / JPG bản vẽ có các vị trí đo</span>' : '') + '</div>') + '</div>' +
            (sua ? '<div class="flds" style="margin-top:8px"><label class="btn sm" style="display:inline-flex">Tải ảnh bản vẽ<input type="file" accept="image/png,image/jpeg,image/webp" data-up hidden></label>' +
              (st.banVe ? '<label class="f">Đặt vị trí cho No<select data-nodat>' + st.rows.map(r => '<option value="' + esc(r.muc_no) + '"' + (+r.muc_no === +st.noDat ? ' selected' : '') + '>' + esc(noText(r)) + '</option>').join('') + '</select></label>' +
                '<button class="btn sm d" type="button" data-xoavt>Xoá vị trí</button>' : '') + '</div>' +
              '<div class="hint">' + (st.banVe ? 'Chọn No rồi bấm lên bản vẽ để đặt số. ' : '') + 'Bản vẽ + vị trí đo đi cùng khi gửi duyệt.</div>' : '') +
            (st.banVe ? '<div class="hint">Phóng to bằng nút + / − hoặc giữ Ctrl + lăn chuột trên bản vẽ; kéo chuột để di chuyển bản vẽ.</div>' : '') + '</div>') +
          '<div class="card" style="flex:3 1 520px;min-width:0"><div class="ttl"><span class="sp">Hạng mục kiểm tra</span>' + (sua ? '<button class="btn sm" type="button" data-them>+ Thêm hạng mục</button>' +
            '<button class="btn sm" type="button" data-dan-moi' + (dongDaSaoChep ? '' : ' disabled') + '>Dán thành dòng mới</button>' : '') + '</div>' +
            '<div class="tbl"><table style="min-width:860px"><tr><th>No</th><th>Hạng mục</th><th>Kiểu</th><th>Danh nghĩa</th><th>'+(gc()?'Sai lệch trên':'Dung sai +')+'</th><th>'+(gc()?'Sai lệch dưới':'Dung sai −')+'</th><th>Tiêu chuẩn (OK/NG)</th><th>Dụng cụ KT</th><th>Tần suất</th><th>LSL – USL</th>'+ (gc()?'<th>Mã đặc tính</th><th>Đơn vị</th><th>Phương pháp</th><th>LSL</th><th>USL</th><th>Cỡ mẫu</th><th>Xác nhận</th>':'')+'<th></th></tr>' +
            st.rows.map((r, i) => {
              const so = r.kieu === 'so';
              const sp = so ? (gc()?IpqcGcStandard.numericBounds(r):S().specMuc(r)) : null;
              const exact=gc()&&so?IpqcGcStandard.bounds(r):null;
              const specText=exact?(exact.lsl??'—')+' – '+(exact.usl??'—'):
                so&&(sp.usl!==null||sp.lsl!==null)?(sp.lsl!==null?S().fmt(sp.lsl,S().soLe(r)):'—')+' – '+(sp.usl!==null?S().fmt(sp.usl,S().soLe(r)):'—'):'—';
              const doi = ss ? ss.doi[i] : [];
              const td = c => '<td' + (doi && doi.includes(c) ? ' class="doi"' : '') + '>';
              const dso = so ? dis : ' disabled';
              return '<tr data-r="' + i + '"' + (ss && !doi ? ' class="moi"' : '') + '>' +
                td('no_hien_thi') + '<input aria-label="NO" data-c="' + (gc() ? 'muc_no' : 'no_hien_thi') + '" value="' +
                esc((gc() ? r.muc_no : noText(r)) ?? '') + '"' +
                (gc() ? ' style="width:44px" inputmode="numeric"' : ' style="width:58px"') + dis + '></td>' +
                td('hang_muc') + '<input data-c="hang_muc" value="' + esc(r.hang_muc || '') + '" style="width:150px"' + dis + '></td>' +
                td('kieu') + '<select data-c="kieu"' + dis + '><option value="so"' + (so ? ' selected' : '') + '>Đo số</option><option value="okng"' + (!so ? ' selected' : '') + '>OK / NG</option></select></td>' +
                td('danh_nghia') + '<input data-c="danh_nghia" value="' + esc(r.danh_nghia ?? '') + '" style="width:70px" inputmode="decimal"' + dso + '></td>' +
                td('dung_sai_tren') + '<input data-c="dung_sai_tren" value="' + esc(r.dung_sai_tren ?? '') + '" style="width:60px" inputmode="decimal"' + dso + '></td>' +
                td('dung_sai_duoi') + '<input data-c="dung_sai_duoi" value="' + esc(r.dung_sai_duoi ?? '') + '" style="width:60px" inputmode="decimal"' + dso + '></td>' +
                td('tieu_chuan') + '<input data-c="tieu_chuan" value="' + esc(r.tieu_chuan || '') + '" style="width:170px"' + (so ? ' placeholder="(tuỳ chọn)"' : '') + dis + '></td>' +
                td('dung_cu') + chonDungCu(r.dung_cu, dis) + '</td>' +
                td('tan_suat') + '<input data-c="tan_suat" value="' + esc(r.tan_suat || '') + '" style="width:70px"' + dis + '></td>' +
                '<td class="mono" style="white-space:nowrap;color:#475569"><span data-gc-bounds>'+esc(specText)+'</span>'+
                (gc()&&so?'<div class="hint" data-gc-dimension>'+esc(IpqcGcStandard.dimension(r))+'</div><div class="hint" style="color:#b91c1c" data-gc-limit-error>'+esc(IpqcGcStandard.validate(r))+'</div>':'')+'</td>' +
                (gc()?gcCells(r,dis,doi):'')+
                '<td style="white-space:nowrap"><button class="btn sm" type="button" data-sao-chep="' + i + '">Sao chép</button>' +
                  (sua ? ' <button class="btn sm" type="button" data-dan="' + i + '"' + (dongDaSaoChep ? '' : ' disabled') + '>Dán</button>' +
                    ' <button class="btn sm d" type="button" data-xoa="' + i + '" aria-label="Xoá hạng mục">✕</button>' : '') + '</td></tr>';
            }).join('') + '</table></div>' +
            (ss ? '<div class="hint"><b>So với bản đang dùng ' + esc(ss.cur.phien_ban) + ':</b> ô vàng = đã sửa, vạch xanh đầu dòng = hạng mục mới' +
              (ss.bo.length ? '; bỏ: ' + ss.bo.map(g => 'No ' + esc(gc() ? g.muc_no : noText(g)) + ' ' + esc(g.hang_muc)).join(', ') : '') +
              (b.so_mau !== ss.cur.so_mau ? '; số mẫu/lần ' + ss.cur.so_mau + ' → ' + b.so_mau : '') +
              (b.ban_ve_url !== ss.cur.ban_ve_url ? '; bản vẽ mới' : JSON.stringify(b.ban_ve_vi_tri || []) !== JSON.stringify(ss.cur.ban_ve_vi_tri || []) ? '; đổi vị trí đo trên bản vẽ' : '') + '.</div>' : '') +
            '<div class="hint">Sao chép rồi Dán vào dòng đích hoặc Dán thành dòng mới. Dán giữ nguyên No và vị trí đo của dòng đích.</div>' +
            '<div class="hint">'+(gc()?'Nhập đúng dấu sai lệch trên/dưới. USL = danh nghĩa + sai lệch trên; LSL = danh nghĩa + sai lệch dưới. Để trống là chưa có thông tin, không phải 0.':'Dung sai −: ghi độ lớn (VD 0.2 nghĩa là −0.2). Ghi 0 nếu dung sai bằng 0; để trống = không giới hạn phía đó. Hạng mục OK/NG chỉ theo dõi tỉ lệ NG.')+'</div></div>' +
        '</div>' +
        '<div class="card"><div class="ttl"><span class="sp">Lịch sử sửa đổi</span></div><div class="tbl"><table style="min-width:720px"><tr><th>Phiên bản</th><th>Trạng thái</th><th>Ngày hiệu lực</th><th>Nội dung sửa đổi</th><th>Người soạn</th><th>TP QC kiểm tra</th><th>GĐ SX phê duyệt</th></tr>' +
          (st.versions.map(v => {
            const tag = choHl(v) ? '<span class="tag w">chờ hiệu lực ' + ngayVi(v.ngay_hieu_luc) + '</span>'
              : v.dang_dung ? '<span class="tag ok">đang dùng</span>'
              : hieuLuc && v.id === hieuLuc.id ? '<span class="tag ok">IPQC đang dùng</span>' : v.trang_thai !== 'da_duyet' ? '<span class="tag ' + (v.trang_thai === 'tra_lai' ? 'ng' : 'w') + '">' + esc(TT[v.trang_thai]) + '</span>' : '<span class="hint">đã thay thế</span>';
            const ai = (ten, luc, gc) => ten ? esc(ten) + '<div class="hint" style="margin:0">' + esc(ngayVN(luc)) + '</div>' + (gc ? '<div class="hint" style="margin:0">📝 ' + esc(gc) + '</div>' : '') : '';
            return '<tr><td><b>' + esc(v.phien_ban) + '</b></td><td>' + tag + '</td><td>' + esc(v.ngay_hieu_luc || '') + '</td><td>' + esc(v.noi_dung_sua_doi || '') + '</td>' +
              '<td>' + ai(v.nguoi_lap, v.gui_luc || v.tao_luc) + '</td><td>' + ai(v.nguoi_kiem_tra, v.kiem_tra_luc, v.ghi_chu_kiem_tra) + '</td>' +
              '<td>' + (v.nguoi_phe_duyet ? ai(v.nguoi_phe_duyet, v.phe_duyet_luc, v.ghi_chu_phe_duyet) : esc(v.nguoi_xac_nhan || '')) + '</td></tr>';
          }).join('') || '<tr><td colspan="7" class="hint">Chưa có phiên bản nào.</td></tr>') +
        '</table></div></div>'+ (gc()?gcHistory():'');
      if(gc()&&st.sua){
        main.querySelectorAll('[data-f]').forEach(input=>{if(Object.hasOwn(st.fields,input.dataset.f))input.value=st.fields[input.dataset.f];});
      }
      if(gc())mountGcDrawing();
    }

    function docBang() {
      if(st.sua)main.querySelectorAll('[data-f]').forEach(input=>{st.fields[input.dataset.f]=input.value;});
      main.querySelectorAll('tr[data-r]').forEach(tr => {
        const r = st.rows[+tr.dataset.r];
        tr.querySelectorAll('[data-c]').forEach(i => { r[i.dataset.c] = i.type==='checkbox'?i.checked:i.value; });
      });
    }
    function payload() {
      docBang();
      const f = k => (main.querySelector('[data-f="' + k + '"]') || {}).value || '';
      return {
        phien_ban: f('phien_ban').trim(), ngay_hieu_luc: f('ngay_hieu_luc'), so_mau: +f('so_mau') || 1, tan_suat: f('tan_suat'),
        ma_bieu: f('ma_bieu'), noi_dung_sua_doi: f('noi_dung_sua_doi'),
        ban_ve_url: st.banVe || '', ban_ve_vi_tri: st.viTri,
        ...(gc()?{ma_sp:st.ma,dung_sai_co_dau:true,ma_ban_ve:f('ma_ban_ve'),buoc_gia_cong:f('buoc_gia_cong'),tai_lieu_goc:st.uploaded||st.taiLieuGoc}:{}),
        ...(!gc() ? { id_nguon: st.xem?.id } : {}),
        muc: st.rows.map(r => ({ muc_no: String(r.muc_no ?? '').trim(),
          ...(!gc() ? { no_hien_thi: String(noText(r)).trim() } : {}), hang_muc: r.hang_muc, kieu: r.kieu,
          danh_nghia: soVN(r.danh_nghia), dung_sai_tren: soVN(r.dung_sai_tren), dung_sai_duoi: soVN(r.dung_sai_duoi),
          tieu_chuan: r.tieu_chuan, dung_cu: r.dung_cu, tan_suat: r.tan_suat,
          ma_dac_tinh:r.ma_dac_tinh,don_vi:r.don_vi,phuong_phap:r.phuong_phap,
          lsl:r.lsl,usl:r.usl,co_mau:r.co_mau,nguon_nhan_dien:r.nguon_nhan_dien,da_xac_nhan:r.da_xac_nhan })),
      };
    }

    function copyModelDialog() {
      const sourceModel=st.ma,sourceVersions=st.versions.map(v=>({...v}));
      const dialog=document.createElement('dialog');dialog.className='bq-dlg bq';dialog.style.border='0';
      dialog.setAttribute('aria-label','Sao chép tiêu chuẩn sang Model khác');
      dialog.innerHTML='<form style="width:100%"><h3>Sao chép tiêu chuẩn sang Model khác</h3>'+
        '<label class="f">Phiên bản nguồn<select data-copy-source>'+sourceVersions.map(v=>'<option value="'+v.id+'"'+(v.id===st.xem?.id?' selected':'')+'>'+esc(v.ma_sp+' · '+v.phien_ban+' · '+(v.buoc_gia_cong||'Chưa phân loại bước'))+'</option>').join('')+'</select></label>'+
        '<label class="f">Model đích<select data-copy-target><option value="">Chọn Model đích</option>'+st.products.filter(p=>p.ma_sp!==sourceModel).map(p=>'<option value="'+esc(p.ma_sp)+'">'+esc(p.ma_sp+' · '+(p.ten_sp||'')+' · '+(p.ten_khach_hang||''))+'</option>').join('')+'</select></label>'+
        '<label class="f">Revision mới của Model đích<input data-copy-revision required></label>'+
        '<p data-copy-summary></p><p data-copy-warning class="hint"></p>'+
        '<p class="hint">Chỉ sao chép hạng mục từ phiên bản đã lưu. Không sao chép kết quả đo, phê duyệt hoặc bản vẽ nguồn. Đính kèm bản vẽ phù hợp Model đích trước khi gửi duyệt.</p>'+
        '<label><input type="checkbox" data-copy-confirm required> Tôi đã kiểm tra Model và phiên bản nguồn/đích.</label>'+
        '<p data-copy-message class="hint"></p><div style="display:flex;gap:8px;justify-content:flex-end;margin-top:12px">'+
        '<button class="btn" type="button" data-copy-cancel>Huỷ</button><button class="btn p" type="submit" data-copy-submit disabled>Sao chép</button></div></form>';
      document.body.append(dialog);dialog.showModal();
      const get=key=>dialog.querySelector('[data-copy-'+key+']');
      let serial=0,busy=false,blocked=true;
      const close=()=>{if(!busy){++serial;dialog.close();dialog.remove();}};
      get('cancel').onclick=close;dialog.oncancel=e=>{e.preventDefault();close();};
      async function refresh(){
        const current=++serial;blocked=true;get('submit').disabled=true;get('confirm').checked=false;
        const source=sourceVersions.find(v=>String(v.id)===get('source').value),target=get('target').value;
        const count=st.mucAll.filter(m=>m.id_btk===source?.id).length;
        get('summary').textContent='Nguồn: '+sourceModel+' / '+source.phien_ban+' ('+count+' hạng mục) → Đích: '+(target||'chưa chọn');
        get('warning').textContent='';get('message').textContent='';
        if(!target){get('revision').value='';return;}
        try{
          const result=await sbTaiHet(()=>sb.from('ipqc_btk').select('*').eq('cong_doan','gia_cong').eq('ma_sp',target).order('id'));
          if(current!==serial||!dialog.isConnected)return;
          if(result.error)throw result.error;
          const all=result.data||[],same=all.filter(v=>(v.buoc_gia_cong||'')===(source.buoc_gia_cong||''));
          const pending=same.find(v=>v.trang_thai!=='da_duyet');
          const previous=same.find(v=>v.dang_dung)||same.at(-1);
          let revision=previous?(/^[A-Y]$/.test(previous.phien_ban)?String.fromCharCode(previous.phien_ban.charCodeAt(0)+1):previous.phien_ban+'.1'):'A',index=0;
          while(same.some(v=>v.phien_ban===revision)){revision=(previous?.phien_ban||'A')+'.'+(++index);}
          get('revision').value=revision;
          get('warning').textContent=pending?'Model đích đã có bản nháp '+pending.phien_ban+' cho bước này. Không ghi đè; xử lý bản nháp hiện có trước.':
            all.length?'Model đích đã có tiêu chuẩn. Chỉ tạo bản nháp/Revision mới, không ghi đè phiên bản cũ.':'Tạo bản nháp độc lập cho Model đích.';
          blocked=!!pending;get('submit').disabled=blocked;
        }catch(error){if(current===serial)get('message').textContent='Chưa kiểm tra được Model đích. Thử lại.';console.error(error);}
      }
      get('source').onchange=refresh;get('target').onchange=refresh;
      dialog.querySelector('form').onsubmit=async e=>{
        e.preventDefault();if(busy||blocked||!get('confirm').checked)return;
        const target=get('target').value,version=get('revision').value.trim(),sourceId=Number(get('source').value);
        if(!target||!version)return;
        busy=true;dialog.querySelectorAll('input,select,button').forEach(input=>input.disabled=true);
        try{
          const result=await sb.rpc('ipqc_gc_sao_chep_tieu_chuan',{p_nguon_id:sourceId,p_ma_dich:target,p_phien_ban:version});
          if(result.error)throw result.error;if(!result.data?.ok)throw Error(result.data?.error||'Chưa sao chép được');
          busy=false;close();await taiDanhSach();await chonMa(target,result.data.id);baoDoi();
          msg(main.querySelector('[data-msg]'),'Đã tạo bản nháp '+target+' / '+result.data.phien_ban+'. Đính kèm bản vẽ đúng Model, sửa và xác nhận hạng mục rồi gửi duyệt.');
        }catch(error){busy=false;if(!dialog.isConnected){showFailure(error);return;}get('message').textContent=error.message;dialog.querySelectorAll('input,select,button').forEach(input=>input.disabled=false);get('submit').disabled=blocked;}
      };
      refresh();
    }
    async function upBanVe(file) {
      if(gc())return attachGcDrawing(file);
      const m = main.querySelector('[data-msg]');
      try {
        const ext = (file.name.split('.').pop() || 'png').toLowerCase();
        const path = st.ma.replace(/[^a-zA-Z0-9_-]/g, '_') + '/ban_ve_' + Date.now() + '.' + ext;
        const { error } = await sb.storage.from('ipqc-ban-ve').upload(path, file, { contentType: file.type, upsert: false });
        if (error) throw new Error(error.message);
        st.banVe = sb.storage.from('ipqc-ban-ve').getPublicUrl(path).data.publicUrl;
        st.viTri = [];
        docBang(); ve(); msg(main.querySelector('[data-msg]'), 'Đã tải bản vẽ — chọn No rồi bấm lên bản vẽ để đặt vị trí đo, xong bấm gửi duyệt.');
      } catch (e) { msg(m, 'Không tải được bản vẽ: ' + e.message, 'err'); }
    }
    function attachGcDrawing(file) {
      if(!q.soan||!st.sua||st.saveGate)return;
      if(!/\.(pdf|jpe?g|png)$/i.test(file.name)||file.size>20*1024*1024)
        return msg(main.querySelector('[data-msg]'),'Chọn bản vẽ PDF/JPG/PNG tối đa 20 MB.','err');
      releaseDrawing();
      st.drawingFile=file;st.uploaded=null;st.drawingPreview=previewUrl=URL.createObjectURL(file);
      st.drawingStatus='Đã chọn '+file.name+'. Gửi duyệt bản nháp để lưu file cùng tiêu chuẩn. Bảng đặc tính không thay đổi.';
      main.querySelector('[data-gc-drawing]').outerHTML=gcDrawing(true);
      mountGcDrawing();
    }
    async function uploadGcDrawing() {
      if(!st.drawingFile||st.uploaded)return;
      const path=q.uid+'/'+crypto.randomUUID()+'/'+st.drawingFile.name.replace(/[^a-zA-Z0-9._-]/g,'_');
      const file=st.drawingFile;
      const uploaded=await sb.storage.from('ipqc-gia-cong-ban-ve').upload(path,file,{
        contentType:file.type||(/\.pdf$/i.test(file.name)?'application/pdf':/\.png$/i.test(file.name)?'image/png':'image/jpeg'),upsert:false});
      if(uploaded.error)throw uploaded.error;
      st.uploaded={path,name:file.name,size:file.size};
    }
    // Sau khi duyệt / huỷ / gửi: nạp lại mã đang mở rồi hiện thông báo.
    async function xong(text, idXem) {
      await taiDanhSach(); await chonMa(st.ma, idXem);
      msg(main.querySelector('[data-msg]'), text);
      baoDoi();
    }

    el.addEventListener('input', e => {
      if (e.target.matches('[data-tim]')) veDanhSach();
      if(!gc()||!st.sua)return;
      if(e.target.matches('[data-f]'))st.fields[e.target.dataset.f]=e.target.value;
      const row=e.target.closest('[data-r]');
      if(row&&e.target.matches('[data-c]')&&e.target.dataset.c!=='da_xac_nhan'){
        st.rows[+row.dataset.r].da_xac_nhan=false;
        row.querySelector('[data-c="da_xac_nhan"]').checked=false;
        const data=st.rows[+row.dataset.r];
        row.querySelectorAll('[data-c]').forEach(input=>{data[input.dataset.c]=input.type==='checkbox'?input.checked:input.value;});
        data.dung_sai_co_dau=true;
        if(['danh_nghia','dung_sai_tren','dung_sai_duoi'].includes(e.target.dataset.c)){
          data.lsl=IpqcGcStandard.add(data.danh_nghia,data.dung_sai_duoi);
          data.usl=IpqcGcStandard.add(data.danh_nghia,data.dung_sai_tren);
          for(const key of ['lsl','usl'])row.querySelector('[data-c="'+key+'"]').value=data[key]??'';
        }
        const b=IpqcGcStandard.bounds(data),dimension=row.querySelector('[data-gc-dimension]');
        row.querySelector('[data-gc-bounds]').textContent=(b.lsl??'—')+' – '+(b.usl??'—');
        if(dimension)dimension.textContent=IpqcGcStandard.dimension(data);
        const warning=row.querySelector('[data-gc-limit-error]');if(warning)warning.textContent=IpqcGcStandard.validate(data);
      }
    });
    el.addEventListener('change', async e => {
      if(st.saveGate)return;
      try{
      const t = e.target;
      if (t.matches('[data-pb]')) { docBang(); await napPhienBan(st.versions.find(v => String(v.id) === t.value) || null); }
      else if (t.matches('[data-c="kieu"]')) { docBang(); ve(); }
      else if (t.matches('[data-c="danh_nghia"],[data-c="dung_sai_tren"],[data-c="dung_sai_duoi"]')) {
        docBang();
        if(!gc())ve();
      }
      else if(gc()&&t.matches('[data-c="lsl"],[data-c="usl"]')){docBang();st.rows[+t.closest('[data-r]').dataset.r].limitsManual=true;}
      else if (!gc() && t.matches('[data-c="no_hien_thi"]')) {
        docBang();
        const option = main.querySelector('[data-nodat]')?.options[+t.closest('[data-r]').dataset.r];
        if (option) {
          option.textContent = t.value;
          veDiem();
        }
      }
      else if (t.matches('[data-nodat]')) st.noDat = t.value;
      else if (t.matches('[data-up]') && t.files[0]) upBanVe(t.files[0]);
      }catch(error){showFailure(error);}
    });
    el.addEventListener('click', async e => {
      if(st.saveGate)return;
      try{
      const t = e.target;
      const li = t.closest('[data-ma]');
      if (li) return chonMa(li.dataset.ma);
      if(gc()&&q.soan&&t.closest('[data-copy-model]'))return copyModelDialog();
      if (t.closest('[data-mau]')) return taiFileMau(st.cd);
      if (t.closest('[data-nhap]')) return nhapExcel(st.cd, () => { taiDanhSach(); if (st.ma) chonMa(st.ma); baoDoi(); });
      const dc = t.closest('[data-doicd]');
      if (dc) {
        const den = dc.dataset.doicd;
        if (!confirm('Chuyển bảng tuần kiểm mã ' + st.ma + ' (mọi phiên bản, kết quả đo, giới hạn kiểm soát) từ ' + CD[st.cd] + ' sang ' + CD[den] + '?')) return;
        dc.disabled = true;
        const { data, error } = await sb.rpc('ipqc_tc_doi_cong_doan', { p_loai: 'btk', p_ma_sp: st.ma, p_tu: st.cd, p_den: den });
        if (error || !data || !data.ok) {
          dc.disabled = false;
          return msg(main.querySelector('[data-msg]'), (error && error.message) || (data && data.error) || 'Không chuyển được', 'err');
        }
        const ma = st.ma;
        await doiCongDoan(den); await chonMa(ma);
        msg(main.querySelector('[data-msg]'), 'Đã chuyển bảng tuần kiểm mã ' + ma + ' sang công đoạn ' + CD[den] + '.');
        return baoDoi();
      }
      if (t.closest('[data-xuat]')) return xuatExcel(st.ma, st.xem, st.rows);
      const copy = t.closest('[data-sao-chep]');
      if (copy) {
        docBang();
        const source = st.rows[+copy.dataset.saoChep];
        dongDaSaoChep = copyContent(source);
        if (!gc()) dongDaSaoChep.no_hien_thi = noText(source);
        el.querySelectorAll('[data-dan],[data-dan-moi]').forEach(button => { button.disabled = false; });
        return msg(main.querySelector('[data-msg]'), 'Đã sao chép dòng No ' + (gc() ? source.muc_no : noText(source)) + '. Chọn Dán hoặc Dán thành dòng mới.');
      }
      const zb = t.closest('[data-zoom]');
      if (zb) {
        const k = zb.dataset.zoom;
        if (k === 'fs') {
          const c = zb.closest('.bvcard');
          if (document.fullscreenElement) return document.exitFullscreen();
          return c.requestFullscreen && c.requestFullscreen().catch(() => {});
        }
        return datZoom(k === '+' ? st.zoom * 1.25 : k === '-' ? st.zoom / 1.25 : 1);
      }
      const dy = t.closest('[data-duyet]'), hy = t.closest('[data-huy]');
      if (dy || hy) {
        const id = st.xem.id;
        (dy || hy).disabled = true;
        try {
          const kq = dy ? await duyet('btk', id, dy.dataset.duyet) : await huy('btk', id);
          if (kq) return xong(kq, hy ? null : id);
        } catch (er) { msg(main.querySelector('[data-msg]'), er.message, 'err'); }
        (dy || hy).disabled = false;
        return;
      }
      if (!q.soan) return;
      if (t.closest('[data-sua]')) {
        st.fields={};
        if(gc())st.rows.forEach(row=>{row.da_xac_nhan=false;row.limitsManual=row.lsl!=null||row.usl!=null;});
        st.sua = true; return ve();
      }
      if (t.closest('[data-huysua]')) return napPhienBan(st.xem);
      if (!st.sua) return;
      const paste = t.closest('[data-dan]');
      if (paste || t.closest('[data-dan-moi]')) {
        if (!dongDaSaoChep) return;
        docBang();
        const copied = gc() ? copyContent(dongDaSaoChep) : dongDaSaoChep;
        if (paste) Object.assign(st.rows[+paste.dataset.dan], copied, { da_xac_nhan: false });
        else {
          const no = gc() ? Math.max(0, ...st.rows.map(row => +row.muc_no || 0)) + 1 : nextItemKey();
          st.rows.push({ ...(!gc() ? { no_hien_thi: copied.no_hien_thi ?? suggestedNo() } : {}),
            ...copied, muc_no: no });
        }
        return ve();
      }
      if (t.closest('[data-them]')) {
        docBang();
        const numbering = gc() ? { muc_no: Math.max(0, ...st.rows.map(r => +r.muc_no || 0)) + 1, dung_sai_co_dau: true }
          : { muc_no: nextItemKey(), no_hien_thi: suggestedNo() };
        st.rows.push({ ...numbering, kieu: 'so', tan_suat: '2h/lần' });
        return ve();
      }
      const x = t.closest('[data-xoa]');
      if (x) {
        docBang();
        const [removed] = st.rows.splice(+x.dataset.xoa, 1);
        if (!gc()) {
          st.viTri = st.viTri.filter(v => +v.no !== +removed.muc_no);
          if (+st.noDat === +removed.muc_no) st.noDat = st.rows[0]?.muc_no ?? null;
        }
        return ve();
      }
      if (t.closest('[data-xoavt]')) { st.viTri = st.viTri.filter(v => String(v.no) !== String(st.noDat)); return veDiem(); }
      const img = t.closest('[data-bv] img');
      if (img && st.vuaKeo) { st.vuaKeo = false; return; }   // vừa kéo để di chuyển, không đặt điểm
      if (img && st.noDat != null) {
        const r = img.getBoundingClientRect();
        const x2 = +((e.clientX - r.left) / r.width * 100).toFixed(1), y2 = +((e.clientY - r.top) / r.height * 100).toFixed(1);
        st.viTri = st.viTri.filter(v => String(v.no) !== String(st.noDat)).concat([{ no: +st.noDat, x: x2, y: y2 }]);
        const nos = st.rows.map(r2 => +r2.muc_no).filter(Boolean);
        if (gc()) nos.sort((a, b) => a - b);
        const k = nos.indexOf(+st.noDat); if (k >= 0 && k < nos.length - 1) st.noDat = nos[k + 1];
        return veDiem();
      }
      const saveDraft = !gc() && !!t.closest('[data-luu-nhap]');
      if (saveDraft || t.closest('[data-luu]')) {
        const m = main.querySelector('[data-msg]');
        const pl = payload();
        if (!gc()) {
          const seen = new Set();
          for (const row of pl.muc) {
            const no = row.no_hien_thi;
            if (!validCastingNo.test(no)) return msg(m, 'Nhập NO theo dạng 1 hoặc 1-1.', 'err');
            if (seen.has(no)) return msg(m, 'Trùng NO ' + no + ' trong phiên bản.', 'err');
            seen.add(no);
          }
        }
        const invalidLimits=gc()&&pl.muc.find(row=>IpqcGcStandard.validate({...row,dung_sai_co_dau:true}));
        if(invalidLimits)return msg(m,'No '+invalidLimits.muc_no+': '+IpqcGcStandard.validate({...invalidLimits,dung_sai_co_dau:true}),'err');
        if(gc()&&pl.muc.some(row=>!row.da_xac_nhan))return msg(m,'Đối chiếu và xác nhận từng đặc tính trước gửi duyệt.','err');
        const invalid = pl.muc.find(row => !dungCuHopLe(row.dung_cu));
        if (invalid) return msg(m, 'No ' + noText(invalid) + ': chọn dụng cụ kiểm tra trong danh sách cho phép.', 'err');
        if (!pl.noi_dung_sua_doi.trim()) return msg(m, 'Nhập nội dung sửa đổi.', 'err');
        const btn = t.closest('[data-luu],[data-luu-nhap]'); btn.disabled = true;
        let finishSave;
        st.saveGate=new Promise(resolve=>{finishSave=resolve;});
        const controls=[...el.querySelectorAll('input,select,button')].map(input=>[input,input===btn?false:input.disabled]);
        controls.forEach(([input])=>input.disabled=true);
        try {
          if(gc()){await uploadGcDrawing();pl.tai_lieu_goc=st.uploaded||st.taiLieuGoc;}
          const { data, error } = gc()?await sb.rpc('ipqc_gc_luu_tieu_chuan',{p_data:pl}):
            await sb.rpc('ipqc_duc_luu_bang_tuan_kiem', { p_ma_sp: st.ma, p_data: pl, p_luu_nhap: saveDraft });
          if (error) throw new Error(error.message);
          if (!data || !data.ok) throw new Error((data && data.error) || 'Không lưu được');
          await xong(saveDraft ? 'Đã lưu bản nháp ' + data.phien_ban :
            'Đã gửi duyệt phiên bản ' + data.phien_ban + ' — chờ Trưởng phòng QC kiểm tra. IPQC vẫn dùng bản đang dùng đến khi Giám đốc SX phê duyệt.', data.id);
        } catch (er) { msg(m, er.message, 'err'); btn.disabled = false; }
        finally{st.saveGate=null;finishSave();controls.forEach(([input,disabled])=>{if(input.isConnected)input.disabled=disabled;});}
      }
      }catch(error){showFailure(error);}
    });
    el.addEventListener('keydown', e => { const li = e.target.closest('[data-ma]'); if (!st.saveGate && li && e.key === 'Enter') chonMa(li.dataset.ma).catch(showFailure); });
    el.addEventListener('wheel', e => {
      const bv = e.target.closest('[data-bv]');
      if (!bv || !e.ctrlKey || !bv.querySelector('.bvz')) return;
      e.preventDefault();
      const r = bv.getBoundingClientRect();
      datZoom(st.zoom * (e.deltaY < 0 ? 1.15 : 1 / 1.15), e.clientX - r.left, e.clientY - r.top);
    }, { passive: false });
    // Kéo chuột trên bản vẽ để di chuyển (di > 4px mới tính là kéo, để bấm đặt điểm vẫn chạy).
    el.addEventListener('pointerdown', e => {
      const bv = e.target.closest('[data-bv]');
      if (!bv || !bv.querySelector('.bvz') || e.pointerType !== 'mouse' || e.button !== 0) return;
      const x0 = e.clientX, y0 = e.clientY, l0 = bv.scrollLeft, t0 = bv.scrollTop;
      st.vuaKeo = false;
      const mv = ev => {
        if (!st.vuaKeo && Math.abs(ev.clientX - x0) + Math.abs(ev.clientY - y0) < 5) return;
        st.vuaKeo = true; bv.classList.add('keo');
        bv.scrollLeft = l0 - (ev.clientX - x0); bv.scrollTop = t0 - (ev.clientY - y0);
      };
      const up = () => { bv.classList.remove('keo'); window.removeEventListener('pointermove', mv); window.removeEventListener('pointerup', up); };
      window.addEventListener('pointermove', mv); window.addEventListener('pointerup', up);
    });
    async function doiCongDoan(cd) {
      if(st.saveGate)await st.saveGate;
      if (!CD[cd] || cd === st.cd) return;
      ++selectionSerial;
      releaseDrawing();
      st.cd = cd; st.ma = null; st.versions = []; st.xem = null;
      el.querySelector('[data-sidettl]').textContent = 'Bảng tuần kiểm ' + CD[cd] + ' theo mã';
      veTrong();
      await taiDanhSach();
    }
    try{await taiDanhSach();}catch(error){showFailure(error);}
    return { mo: async (ma, cd, version) => {
      if(st.saveGate)await st.saveGate;
      try{if (cd) await doiCongDoan(cd); await chonMa(ma,version?Number(version):null);}catch(error){showFailure(error);}
    }, doiCongDoan };
  }

  // ── Excel: file mẫu / xuất / nhập ──────────────────────────────────────
  const cotExcel = cd => COT.map((label,index)=>cd==='gia_cong'?(index===8?'Sai lệch trên':index===9?'Sai lệch dưới':label):label);
  function taiFileMau(cd='duc') {
    if (typeof XLSX === 'undefined') return alert('Chưa tải được thư viện Excel — tải lại trang.');
    const rows = [cotExcel(cd),
      ['FCC-OUT-01', 'A', '2025-06-06', 1, 1, 'Chiều sâu', 'Đo số', 14.8, 0, 0.2, '', 'Thước kẹp', '2h/lần', 'Lập mới', 'Mr Dũng'],
      ['FCC-OUT-01', 'A', '2025-06-06', 1, 2, 'Kích thước', 'Đo số', 8.1, 0.1, 0, '', 'Thước kẹp', '2h/lần', '', ''],
      ['FCC-OUT-01', 'A', '2025-06-06', 1, 4, 'Kích thước', 'Đo số', 14, 0.25, 0.25, '', 'Thước kẹp', '2h/lần', '', ''],
      ['FCC-OUT-01', 'A', '2025-06-06', 1, 5, 'Đường kính', 'Đo số', 4.2, 0.1, 0.1, '', 'Thước kẹp', '2h/lần', '', ''],
      ['FCC-OUT-01', 'A', '2025-06-06', 1, 6, 'Lắp ghép linh kiện', 'OK-NG', '', '', '', 'Không có độ dơ', '', '2h/lần', '', '']];
    const hd = [['HƯỚNG DẪN NHẬP BẢNG TUẦN KIỂM'], [''],
      ['• Mỗi dòng = 1 hạng mục của 1 mã. Các dòng cùng Mã SP gộp thành 1 phiên bản bảng tuần kiểm.'],
      ['• Mã SP phải có trong Danh mục SP. Phiên bản để trống = tự tăng (A, B, ...). Phiên bản đã có sẽ bị từ chối.'],
      ['• Kiểu: "Đo số" (có Danh nghĩa + dung sai, vẽ biểu đồ kiểm soát) hoặc "OK-NG" (ghi Tiêu chuẩn, chỉ theo dõi tỉ lệ NG).'],
      ['• Dung sai −: ghi độ lớn dương (0.2 = −0.2). Ghi 0 nếu dung sai bằng 0; để trống = không giới hạn phía đó.'],
      ['• Danh nghĩa có thể ghi Ø4.2 — ký hiệu Ø sẽ được bỏ. Dùng dấu chấm hoặc phẩy thập phân đều được.'],
      ['• Số mẫu/lần: 1–5 (1 = biểu đồ I-MR; 2–5 = X̄-R). Ngày hiệu lực dạng yyyy-mm-dd.'],
      ['• Bản vẽ vị trí đo: tải ảnh trên màn hình QC Manager → Quản lý tiêu chuẩn sau khi nhập.'],
      ['• Dụng cụ KT chỉ chọn trong danh sách: ' + DUNG_CU.join('; ') + '.']];
    if(cd==='gia_cong'){
      for(const row of rows.slice(1))if(row[9]!=='')row[9]=-Math.abs(row[9]);
      hd[5]=['• Sai lệch trên/dưới: nhập đúng dấu thực tế. USL = danh nghĩa + sai lệch trên; LSL = danh nghĩa + sai lệch dưới. Ô trống không phải 0.'];
    }
    const wb = XLSX.utils.book_new();
    const ws = XLSX.utils.aoa_to_sheet(rows); ws['!cols'] = COT.map((c, i) => ({ wch: [14, 9, 12, 9, 5, 22, 14, 10, 9, 9, 22, 18, 9, 22, 14][i] }));
    XLSX.utils.book_append_sheet(wb, ws, 'Bang tuan kiem');
    const ws2 = XLSX.utils.aoa_to_sheet(hd); ws2['!cols'] = [{ wch: 110 }];
    XLSX.utils.book_append_sheet(wb, ws2, 'Huong dan');
    XLSX.writeFile(wb, 'Mau_nhap_bang_tuan_kiem.xlsx');
  }
  function xuatExcel(ma, b, rows) {
    if (typeof XLSX === 'undefined') return alert('Chưa tải được thư viện Excel — tải lại trang.');
    const aoa = [cotExcel(b?.cong_doan)].concat(rows.map(r => [ma, b ? b.phien_ban : '', b ? b.ngay_hieu_luc : '', b ? b.so_mau : 1, b?.cong_doan === 'duc' ? String(noText(r)) : r.muc_no, r.hang_muc,
      r.kieu === 'so' ? 'Đo số' : 'OK-NG', r.danh_nghia ?? '', r.dung_sai_tren ?? '', r.dung_sai_duoi ?? '', r.tieu_chuan || '', r.dung_cu || '', r.tan_suat || '',
      b ? b.noi_dung_sua_doi || '' : '', b ? b.nguoi_phe_duyet || b.nguoi_xac_nhan || '' : '']));
    const wb = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(aoa), 'Bang tuan kiem');
    XLSX.writeFile(wb, 'Bang_tuan_kiem_' + ma.replace(/[^\w-]/g, '_') + (b ? '_' + b.phien_ban : '') + '.xlsx');
  }
  function nhapExcel(cd, xong) {
    if (typeof XLSX === 'undefined') return alert('Chưa tải được thư viện Excel — tải lại trang.');
    const inp = document.createElement('input'); inp.type = 'file'; inp.accept = '.xlsx,.xls';
    inp.onchange = async () => {
      const f = inp.files[0]; if (!f) return;
      const wb = XLSX.read(await f.arrayBuffer(), { type: 'array', cellDates: true });
      const ws = wb.Sheets[wb.SheetNames.find(n => /tuan/i.test(n)) || wb.SheetNames[0]];
      const aoa = XLSX.utils.sheet_to_json(ws, { header: 1, defval: '' });
      const hi = aoa.findIndex(r => r.some(c => /mã\s*sp/i.test(String(c))));
      if (hi < 0) return alert('Không tìm thấy dòng tiêu đề có cột "Mã SP".');
      const norm = s => String(s).toLowerCase().normalize('NFC').replace(/\s+/g, ' ').trim();
      const H = aoa[hi].map(norm);
      const col = (...keys) => H.findIndex(h => keys.some(k => h.startsWith(k)));
      const C = { ma: col('mã sp'), pb: col('phiên bản'), nhl: col('ngày hiệu lực'), sm: col('số mẫu'), no: H.findIndex(h => h === 'no' || h === 'stt'),
        hm: col('hạng mục'), kieu: col('kiểu'), dn: col('danh nghĩa'), tren: col('sai lệch trên','dung sai +'), duoi: H.findIndex(h => /^sai lệch dưới|^dung sai\s*[−-]/.test(h)),
        tc: col('tiêu chuẩn'), dc: col('dụng cụ'), ts: col('tần suất'), nd: col('nội dung') };
      const { data: prods } = await sb.from('master_products').select('ma_sp');
      const coMa = new Set((prods || []).map(p => p.ma_sp));
      const nhom = {};
      aoa.slice(hi + 1).forEach((r, k) => {
        const v = i => i >= 0 ? r[i] : '';
        const ma = String(v(C.ma)).trim(); if (!ma) return;
        const g = nhom[ma] = nhom[ma] || { ma, loi: [], data: { muc: [] } };
        const d = g.data;
        if (!d.phien_ban && v(C.pb) !== '') d.phien_ban = String(v(C.pb)).trim();
        if (!d.ngay_hieu_luc && v(C.nhl) !== '') { const x = v(C.nhl); d.ngay_hieu_luc = x instanceof Date ? new Date(x.getTime() - x.getTimezoneOffset() * 60000).toISOString().slice(0, 10) : String(x).trim().replace(/^(\d{2})[./](\d{2})[./](\d{4})$/, '$3-$2-$1'); }
        if (!d.so_mau && v(C.sm) !== '') d.so_mau = +v(C.sm);
        if (!d.noi_dung_sua_doi && v(C.nd) !== '') d.noi_dung_sua_doi = String(v(C.nd));
        const kieuTxt = norm(v(C.kieu));
        const dn = soVN(v(C.dn));
        const kieu = /ok/.test(kieuTxt) ? 'okng' : /số|so|đo/.test(kieuTxt) ? 'so' : (dn !== '' && isFinite(+dn) ? 'so' : 'okng');
        const m = { muc_no: String(v(C.no)).trim(), hang_muc: String(v(C.hm)).trim(), kieu, danh_nghia: kieu === 'so' ? dn : '',
          dung_sai_tren: soVN(v(C.tren)), dung_sai_duoi: cd==='gia_cong'?soVN(v(C.duoi)):soVN(v(C.duoi)).replace(/^-/, ''), tieu_chuan: String(v(C.tc)).trim(),
          dung_cu: String(v(C.dc)).trim(), tan_suat: String(v(C.ts)).trim() };
        if(cd==='gia_cong'){
          d.dung_sai_co_dau=true;
          if(!H[C.duoi]?.startsWith('sai lệch'))Object.assign(m,IpqcGcStandard.toSigned(m));
          else m.dung_sai_co_dau=true;
        }
        const dong = 'Dòng ' + (hi + k + 2);
        if (!dungCuHopLe(m.dung_cu)) g.loi.push(dong + ': dụng cụ kiểm tra không có trong danh sách cho phép');
        if (!(cd === 'duc' ? validCastingNo : /^\d+$/).test(m.muc_no))
          g.loi.push(dong + (cd === 'duc' ? ': NO phải có dạng 1 hoặc 1-1' : ': No phải là số'));
        if (!m.hang_muc) g.loi.push(dong + ': thiếu Hạng mục');
        if (kieu === 'so' && (dn === '' || !isFinite(+dn))) g.loi.push(dong + ': Danh nghĩa không phải số');
        if (kieu === 'so' && m.dung_sai_tren === '' && m.dung_sai_duoi === '') g.loi.push(dong + ': thiếu dung sai');
        if (kieu === 'so' && [m.dung_sai_tren, m.dung_sai_duoi].some(x => x !== '' && !isFinite(+x))) g.loi.push(dong + ': dung sai không phải số');
        if (kieu === 'okng' && !m.tieu_chuan) g.loi.push(dong + ': hạng mục OK-NG cần cột Tiêu chuẩn');
        d.muc.push(m);
      });
      const ds = Object.values(nhom);
      ds.forEach(g => {
        if (!coMa.has(g.ma)) g.loi.unshift('Mã SP không có trong Danh mục SP');
        const nos = g.data.muc.map(m => m.muc_no); if (new Set(nos).size !== nos.length) g.loi.push('Trùng No');
      });
      xemTruoc(ds, cd, xong);
    };
    inp.click();
  }
  function xemTruoc(ds, cd, xong) {
    const ok = ds.filter(g => !g.loi.length);
    const mask = document.createElement('div'); mask.className = 'bq-mask';
    mask.innerHTML = '<div class="bq-dlg bq"><div style="display:block;width:100%"><div style="font-weight:800;font-size:16px;margin-bottom:8px">Nhập bảng tuần kiểm công đoạn ' + CD[cd] + ' — ' + ds.length + ' mã</div>' +
      '<table><tr><th>Mã SP</th><th>Phiên bản</th><th>Hạng mục</th><th>Kiểm tra</th></tr>' +
      ds.map(g => '<tr><td class="mono"><b>' + esc(g.ma) + '</b></td><td>' + esc(g.data.phien_ban || '(tự tăng)') + '</td><td>' + g.data.muc.length + ' (' + g.data.muc.filter(m => m.kieu === 'so').length + ' đo số)</td>' +
        '<td>' + (g.loi.length ? '<span class="tag ng">Lỗi</span> ' + g.loi.map(esc).join('<br>') : '<span class="tag ok">Hợp lệ</span>') + '</td></tr>').join('') + '</table>' +
      '<div data-kq></div><div style="display:flex;gap:8px;justify-content:flex-end;margin-top:12px"><button class="btn" type="button" data-dong>Đóng</button>' +
      '<button class="btn p" type="button" data-ghi' + (ok.length ? '' : ' disabled') + '>Gửi duyệt ' + ok.length + ' mã hợp lệ</button></div></div></div>';
    document.body.appendChild(mask);
    mask.querySelector('[data-dong]').onclick = () => mask.remove();
    mask.querySelector('[data-ghi]').onclick = async ev => {
      ev.target.disabled = true;
      const ten = await nguoi(), kq = [];
      for (const g of ok) {
        const { data, error } = cd === 'duc'
          ? await sb.rpc('ipqc_duc_luu_bang_tuan_kiem', { p_ma_sp: g.ma, p_data: g.data })
          : await sb.rpc('ipqc_btk_luu', { p_ma_sp: g.ma, p_data: g.data, p_nguoi: ten, p_cong_doan: cd });
        kq.push(g.ma + ': ' + (error ? error.message : data && data.ok ? 'đã gửi duyệt phiên bản ' + data.phien_ban : (data && data.error) || 'lỗi'));
      }
      mask.querySelector('[data-kq]').innerHTML = '<div class="msg ok">' + kq.map(esc).join('<br>') + '</div>';
      if (xong) xong();
    };
  }

  // ═══════════════════════════ BIỂU ĐỒ KIỂM SOÁT ═══════════════════════════
  async function mountChart(el) {
    css();
    const st = { dsMa: [], cache: {}, cd: 'duc', ma: null, no: null, may: '', khuon: '', ngay: 30, cvt: null, revision: '' };
    const dsCd = () => st.dsMa.filter(x => x.cong_doan === st.cd);
    const khoa = (ma, cd, ngay) => cd + '|' + ma + '|' + ngay;
    el.innerHTML = '<div class="bq" style="flex-direction:column;align-items:stretch">' +
      '<div class="card flds" data-loc></div>' +
      '<div style="display:flex;flex-wrap:wrap;gap:12px;align-items:flex-start">' +
        '<div style="flex:999 1 620px;min-width:0;display:flex;flex-direction:column;gap:12px" data-trai></div>' +
        '<div style="flex:1 1 290px;max-width:370px;min-width:0;display:flex;flex-direction:column;gap:12px" data-phai>' +
          '<div class="card"><div class="ttl"><span class="sp">Cảnh báo bất thường · 7 ngày</span></div><div data-canh><div class="hint">Đang tải…</div></div></div>' +
          '<div class="card" data-nl></div><div class="card" data-gh></div>' +
          '<div class="card"><div class="ttl"><span class="sp">Quy tắc phát hiện sớm</span></div><ol style="margin:0;padding-left:18px;display:flex;flex-direction:column;gap:4px;font-size:12.5px">' +
            '<li>1 điểm vượt UCL / LCL (±3σ)</li><li>9 điểm liên tiếp cùng một phía đường trung tâm</li><li>6 điểm liên tiếp tăng dần hoặc giảm dần</li>' +
            '<li>2 trong 3 điểm liên tiếp vượt ±2σ cùng phía</li><li>Cpk &lt; 1.33</li></ol>' +
            '<div class="hint">UCL/LCL tự khoá sau 30 lần đo đầu. Trước đó dùng giới hạn tạm tính từ dữ liệu đang có.</div></div>' +
        '</div></div></div>';
    const locEl = el.querySelector('[data-loc]'), trai = el.querySelector('[data-trai]');

    async function layDuLieu(ma, ngay, cd) {
      const k = khoa(ma, cd, ngay);
      if (st.cache[k]) return st.cache[k];
      const tu = ngay ? new Date(Date.now() - ngay * 86400e3).toISOString() : null;
      const { data, error } = await sb.rpc('ipqc_do_du_lieu', { p_ma_sp: ma, p_tu: tu, p_den: null, p_so_lan: null, p_cong_doan: cd });
      if (error) throw new Error(error.message);
      st.cache[k] = data; return data;
    }

    function machiningRevisions(data) {
      const revisions = new Map();
      if (data.btk?.id != null) revisions.set(String(data.btk.id),{ btk:data.btk,muc:data.muc || [] });
      for (const l of data.lan || []) {
        const key = String(l.id_btk);
        if (l.id_btk != null && l.tieu_chuan && l.muc_tieu_chuan?.length && !revisions.has(key))
          revisions.set(key,{ btk:l.tieu_chuan,muc:l.muc_tieu_chuan });
      }
      return revisions;
    }

    function machiningScope(data, revision, spec) {
      return { ...data, ...spec, gioi_han:[],
        lan:(data.lan || []).filter(l => String(l.id_btk) === revision) };
    }

    async function khoiDong() {
      const { data, error } = await sb.from('ipqc_btk').select('ma_sp,phien_ban,cong_doan').eq('dang_dung', true).order('ma_sp');
      if (error) { trai.innerHTML = '<div class="card msg err">' + esc(error.message) + ' — cần đăng nhập.</div>'; return; }
      st.dsMa = data || [];
      if (!st.dsMa.length) { trai.innerHTML = '<div class="card hint">Chưa có mã nào có bảng tuần kiểm — lập ở tab Quản lý tiêu chuẩn.</div>'; el.querySelector('[data-canh]').innerHTML = '<div class="hint">—</div>'; return; }
      if (!dsCd().length) st.cd = st.dsMa[0].cong_doan;
      st.ma = dsCd()[0].ma_sp;
      await ve();
      taiCanhBao();
    }

    function diemVaViPham(data, m, loc, cd = st.cd, cvt = st.cvt) {
      if (cd === 'duc') {
        // Positions are independent series; never treat their count as sample size or PCS.
        data = { ...data, gioi_han: cvt ? [] : data.gioi_han,
          btk: { ...data.btk, so_mau: cvt ? 1 : data.btk?.so_mau },
          lan: (data.lan || []).filter(l => l.id_btk === data.btk?.id).map(l => ({ ...l,
            kq: (l.kq || []).filter(k => cvt ? k.ma_cvt === cvt : k.ma_cvt == null) })) };
      }
      let soMau = (data.btk && data.btk.so_mau) || 1;
      const pts = S().chuoi(data, m.muc_no, loc);
      if (cd === 'gia_cong') {
        soMau = pts[0]?.vals.length || m.co_mau || soMau;
        const sp = S().specMuc(m);
        const comparable = pts.length > 0 && new Set(pts.map(p => p.may)).size === 1 &&
          soMau <= 5 && pts.every(p => p.vals.length === soMau);
        const lim = comparable ? S().gioiHan(data,m.muc_no,soMau,pts) : null;
        return { pts, lim, sp, vp:S().quyTac(pts.map(p => p.x),lim), soMau, comparable };
      }
      const lim = S().gioiHan(data, m.muc_no, soMau, S().chuoi(data, m.muc_no));
      const sp = S().specMuc(m);
      const vp = S().quyTac(pts.map(p => p.x), lim);
      return { pts, lim, sp, vp, soMau };
    }

    async function ve() {
      let data;
      try { data = await layDuLieu(st.ma, st.ngay, st.cd); } catch (e) { trai.innerHTML = '<div class="card msg err">' + esc(e.message) + '</div>'; return; }
      const revisions = st.cd === 'gia_cong' ? machiningRevisions(data) : new Map();
      if (st.cd === 'duc') data.muc?.sort(itemOrder);
      if (revisions.size) {
        if (!revisions.has(st.revision)) st.revision = revisions.keys().next().value;
        data = machiningScope(data,st.revision,revisions.get(st.revision));
      }
      const mucSo = (data.muc || []).filter(m => m.kieu === 'so');
      if (!st.no || !mucSo.some(m => m.muc_no === st.no)) st.no = mucSo.length ? mucSo[0].muc_no : null;
      const mays = [...new Set((data.lan || []).map(l => l.ma_may).filter(Boolean))].sort();
      const khuons = [...new Set((data.lan || []).map(l => l.so_khuon).filter(Boolean))].sort();
      const cvts = st.cd === 'duc' ? [...new Set((data.lan || []).flatMap(l => (l.kq || []).filter(k => k.muc_no === st.no && k.ma_cvt != null).map(k => k.ma_cvt)))].sort() : [];
      if (st.cvt === null || (st.cvt && !cvts.includes(st.cvt))) st.cvt = cvts[0] || '';
      locEl.innerHTML =
        '<label class="f">Công đoạn<select data-l="cd">' + Object.keys(CD).map(c => '<option value="' + c + '"' + (c === st.cd ? ' selected' : '') + '>' + CD[c] + ' (' + st.dsMa.filter(x => x.cong_doan === c).length + ' mã)</option>').join('') + '</select></label>' +
        '<label class="f">Mã SP<select data-l="ma">' + dsCd().map(x => '<option' + (x.ma_sp === st.ma ? ' selected' : '') + '>' + esc(x.ma_sp) + '</option>').join('') + '</select></label>' +
        '<label class="f">Hạng mục<select data-l="no">' + mucSo.map(m => '<option value="' + m.muc_no + '"' + (m.muc_no === st.no ? ' selected' : '') + '>' + esc(st.cd === 'duc' ? noText(m) : m.muc_no) + '. ' + esc(m.hang_muc) + ' ' + esc(st.cd==='gia_cong'?IpqcGcStandard.dimension(m):S().chuanText(m)) + '</option>').join('') + '</select></label>' +
        '<label class="f">Máy<select data-l="may"><option value="">Tất cả</option>' + mays.map(x => '<option' + (x === st.may ? ' selected' : '') + '>' + esc(x) + '</option>').join('') + '</select></label>' +
        '<label class="f">Khuôn<select data-l="khuon"><option value="">Tất cả</option>' + khuons.map(x => '<option' + (x === st.khuon ? ' selected' : '') + '>' + esc(x) + '</option>').join('') + '</select></label>' +
        '<label class="f">Khoảng thời gian<select data-l="ngay">' + [[7, '7 ngày'], [30, '30 ngày'], [90, '90 ngày'], [0, 'Tất cả']].map(([v, t]) => '<option value="' + v + '"' + (v === st.ngay ? ' selected' : '') + '>' + t + '</option>').join('') + '</select></label>' +
        '<div style="margin-left:auto;font-size:12px;color:#64748B">Bảng tuần kiểm ' + esc(data.btk ? data.btk.phien_ban : '') + ' · ' + (st.cd === 'duc' ? 'CVT nhập theo thực tế' : ((data.btk && data.btk.so_mau) || 1) + ' mẫu/lần') + ' · ' + (data.lan || []).length + ' lần đo</div>';
      if (revisions.size) locEl.insertAdjacentHTML('beforeend',
        '<label class="f">Bước / phiên bản<select data-l="revision">' +
        [...revisions].map(([id,spec]) => '<option value="' + esc(id) + '"' + (id === st.revision ? ' selected' : '') + '>' +
          esc((spec.btk.buoc_gia_cong || 'Dùng chung') + ' · ' + (spec.btk.phien_ban || id)) + '</option>').join('') + '</select></label>');
      const loc = l => (!st.may || l.ma_may === st.may) && (!st.khuon || l.so_khuon === st.khuon);
      if (st.cd === 'duc' && cvts.length) {
        locEl.insertAdjacentHTML('beforeend', '<label class="f">CVT (biểu đồ)<select data-l="cvt"><option value="">Kết quả cũ chưa có mã CVT</option>' +
          cvts.map(code => '<option value="' + esc(code) + '"' + (st.cvt === code ? ' selected' : '') + '>' + esc(code) + '</option>').join('') + '</select></label>');
        locEl.insertAdjacentHTML('beforeend', '<div class="hint">Biểu đồ theo một mã CVT và phiên bản tiêu chuẩn hiện tại. Lịch sử bên dưới giữ đầy đủ các phiên bản và CVT.</div>');
      }
      const m = mucSo.find(x => x.muc_no === st.no);
      if (!m) { trai.innerHTML = '<div class="card hint">Bảng tuần kiểm của mã này chưa có hạng mục đo số.</div><div class="card" data-tq></div>'; veTongQuan(data, loc); return; }
      const d = S().soLe(m);
      const { pts, lim, sp, vp, soMau, comparable = true } = diemVaViPham(data, m, loc);
      const vpIdx = new Set(vp.map(v => v.i));
      const mau = (p, i) => S().datGiaTri(p.x, sp) === false || p.vals.some(v => S().datGiaTri(v, sp) === false) ? '#DC2626' : vpIdx.has(i) ? '#D97706' : '#0F5FA5';
      const nhan = p => ngayVN(p.t) + ' · ' + (p.may || '') + (p.khuon ? ' · ' + p.khuon : '') + ' · ' + (p.nguoi || '') + ' · ' + p.vals.map(v => S().fmt(v, d)).join(' / ');
      const vung = vp.filter(v => v.quy_tac === 3).map(v => ({ tu: v.i - 5, den: v.i }));
      const ptsX = pts.map((p, i) => ({ x: p.x, mau: mau(p, i), nhan: nhan(p), tg: ngayVN(p.t) }));
      const rVals = soMau <= 1 ? pts.slice(1).map((p, i) => ({ x: Math.abs(p.x - pts[i].x), tg: ngayVN(p.t) })) : pts.map(p => ({ x: p.r, tg: ngayVN(p.t) }));
      trai.innerHTML =
        '<div class="card"><div class="ttl"><span class="sp" style="text-transform:none;font-size:14px;color:#0F172A;letter-spacing:0">' + (soMau <= 1 ? 'Biểu đồ giá trị đơn (I)' : 'Biểu đồ trung bình (X̄), ' + soMau + ' mẫu/lần') + ' — ' + esc(st.cd === 'duc' ? noText(m) : m.muc_no) + '. ' + esc(m.hang_muc) + ' ' + esc(st.cd==='gia_cong'?IpqcGcStandard.dimension(m):S().chuanText(m)) + '</span>' +
          (lim ? (lim.tam ? '<span class="tag w">Giới hạn tạm (' + lim.n + ' lần)</span>' : '<span class="tag ok">Giới hạn đã khoá</span>') : '<span class="tag no">Chưa đủ dữ liệu tính giới hạn</span>') + '</div>' +
          (pts.length ? S().bieuDo({ pts: ptsX, lim, usl: sp.usl, lsl: sp.lsl, d, h: 290, vung, aria: 'Biểu đồ kiểm soát ' + m.hang_muc }) : '<div class="hint">Chưa có lần đo nào trong khoảng đã chọn.</div>') +
          '<div class="lg"><span style="color:#B91C1C">- - USL / LSL (tiêu chuẩn)</span><span style="color:#B45309">··· UCL / LCL (±3σ)</span><span><span style="color:#DC2626">●</span> ngoài tiêu chuẩn</span><span><span style="color:#D97706">●</span> vi phạm quy tắc</span><span>Rê chuột lên điểm để xem chi tiết</span></div></div>' +
        '<div class="card"><div class="ttl"><span class="sp" style="text-transform:none;font-size:14px;color:#0F172A;letter-spacing:0">' + (soMau <= 1 ? 'Biểu đồ khoảng biến thiên (MR)' : 'Biểu đồ độ rộng (R)') + '</span></div>' +
          (rVals.length ? S().bieuDo({ pts: rVals, lim: lim ? { cl: lim.clR, ucl: lim.uclR, lcl: null } : null, d, h: 150, nhanGH: ['UCL', soMau <= 1 ? 'MR̄' : 'R̄', ''], aria: 'Biểu đồ biến thiên' }) : '<div class="hint">—</div>') + '</div>' +
        '<div class="card" data-tq></div>';
      veTongQuan(data, loc);
      // Năng lực
      const tatCa = []; pts.forEach(p => tatCa.push(...p.vals));
      const nl = S().nangLuc(tatCa, sp);
      el.querySelector('[data-nl]').innerHTML = '<div class="ttl"><span class="sp">Năng lực quá trình — hạng mục ' + esc(st.cd === 'duc' ? noText(m) : m.muc_no) + '</span></div><div class="kpi">' +
        '<div><div class="k">Số giá trị đo</div><div class="v">' + nl.n + '</div></div><div><div class="k">Trung bình</div><div class="v">' + S().fmt(nl.tb, d) + '</div></div>' +
        '<div><div class="k">Cp</div><div class="v">' + (!comparable || nl.cp === null ? '—' : nl.cp.toFixed(2)) + '</div></div>' +
        '<div style="background:' + (comparable && nl.cpk !== null && nl.cpk < 1.33 ? '#FEF2F2' : '#F8FAFC') + '"><div class="k">Cpk (mục tiêu ≥ 1.33)</div><div class="v" style="color:' + (comparable && nl.cpk !== null && nl.cpk < 1.33 ? '#B91C1C' : '#166534') + '">' + (!comparable || nl.cpk === null ? '—' : nl.cpk.toFixed(2)) + '</div></div></div>' +
        '<div class="hint">' + (comparable ? 'Tính trên ' + nl.n + ' giá trị đo trong khoảng + bộ lọc đang chọn.' : 'Chọn dữ liệu cùng một máy và cỡ mẫu (1–5) để đánh giá năng lực.') + '</div>';
      veGioiHan(m, lim, d);
    }

    function veTongQuan(data, loc) {
      const tq = el.querySelector('[data-tq]'); if (!tq) return;
      const lan = (data.lan || []).filter(loc);
      const casting = st.cd === 'duc';
      const current = casting ? lan.filter(l => l.id_btk === data.btk?.id) : lan;
      const rows = (data.muc || []).map(m => {
        const matches = current.map(l => (l.kq || []).filter(k => k.muc_no === m.muc_no));
        const saved = matches.flat().filter(k => typeof k.dat === 'boolean');
        const ng = saved.filter(k => !k.dat).length;
        const numeric = m.kieu === 'so';
        const measured = saved.filter(k => k.gia_tri != null && Number.isFinite(Number(k.gia_tri)));
        const scopes = casting ? [...new Set(measured.map(k => k.ma_cvt || ''))] : [''];
        const series = numeric ? scopes.map(code => diemVaViPham(data, m, loc, st.cd, code)) : [];
        const vals = series.flatMap(s => s.pts.flatMap(p => p.vals));
        const sp = S().specMuc(m);
        const average = S().nangLuc(vals, sp).tb;
        // CVT are independent positions. Report the lowest available Cpk instead of pooling positions.
        const cpks = series.filter(s => s.comparable !== false).map(s => S().nangLuc(s.pts.flatMap(p => p.vals), sp).cpk).filter(v => v !== null);
        const cpk = cpks.length ? Math.min(...cpks) : null;
        const ngoai = casting ? measured.filter(k => !k.dat).length : vals.filter(v => S().datGiaTri(v, sp) === false).length;
        const recent = series.some(s => s.vp.some(v => v.i >= s.pts.length - 10));
        const enough = series.length && series.every(s => s.pts.length >= 5 && s.lim?.ucl > s.lim?.lcl);
        const tags = [];
        if (ngoai || ng) tags.push('<span class="tag ng">Có điểm NG</span>');
        if (recent) tags.push('<span class="tag w">SPC bất thường</span>');
        if (cpk !== null && cpk < 1.33) tags.push('<span class="tag w">Cpk thấp</span>');
        if (numeric && !enough) tags.push('<span class="tag no">Chưa đủ dữ liệu</span>');
        if (!tags.length) tags.push(numeric ? '<span class="tag ok">Ổn định</span>' :
          saved.length ? '<span class="tag ok">OK</span>' : '<span class="tag no">Chưa kiểm</span>');
        const sessions = casting
          ? matches.filter(group => group.some(k => numeric ? k.gia_tri != null && Number.isFinite(Number(k.gia_tri)) : typeof k.dat === 'boolean')).length
          : numeric ? series[0].pts.length : saved.length;
        const link = numeric ? ' class="clk' + (m.muc_no === st.no ? ' sel' : '') + '" data-chonno="' + m.muc_no + '"' : '';
        const dimension = numeric ? ' <span class="mono">' + esc(casting ? S().chuanText(m) : IpqcGcStandard.dimension(m)) + '</span>' : '';
        const counts = casting ? '<td>' + saved.length + '</td><td>' + (saved.length - ng) + '</td><td>' + ng + '</td><td>' +
          (saved.length ? (100 * ng / saved.length).toFixed(1) + '%' : 'Chưa kiểm') + '</td>' : '';
        return '<tr' + link + '><td><span class="no">' + esc(casting ? noText(m) : m.muc_no) + '</span></td><td>' + esc(m.hang_muc) + dimension +
          '</td><td class="mono">' + sessions + '</td><td class="mono">' + S().fmt(average, S().soLe(m)) +
          '</td><td class="mono" style="font-weight:700;color:' + (cpk !== null && cpk < 1.33 ? '#B91C1C' : '#166534') + '">' + (cpk === null ? '—' : cpk.toFixed(2)) +
          '</td><td class="mono">' + (numeric ? ngoai : '—') + '</td>' + counts + '<td>' + tags.join(' ') + '</td></tr>';
      }).join('');
      tq.innerHTML = '<div class="ttl"><span class="sp">Tổng quan các hạng mục — ' + esc(st.ma) + '</span></div><div class="tbl"><table style="min-width:600px"><tr><th>No</th><th>Hạng mục</th><th>Số lần đo</th><th>X̄</th><th>Cpk</th><th>Ngoài TC</th>' +
        (casting ? '<th>Kết quả đo</th><th>OK</th><th>NG</th><th>Tỷ lệ NG</th>' : '') + '<th>Trạng thái</th></tr>' + rows + '</table></div>' +
        (casting ? '<p class="hint">Số liệu theo phiên bản hiện tại. Cpk là giá trị thấp nhất trong các nhóm CVT hoặc mẫu cũ có thể tính. SPC được đánh giá riêng cho từng nhóm.</p>' + IpqcCastingHistory.html(lan) : '');
    }

    async function veGioiHan(m, lim, d) {
      if (st.cd === 'duc' && st.cvt) {
        el.querySelector('[data-gh]').innerHTML = '<b>Giới hạn theo CVT ' + esc(st.cvt) + '</b><p>Giới hạn tạm tính riêng cho vị trí đo này. Giới hạn đã khóa của dữ liệu mẫu cũ được giữ riêng.</p>';
        return;
      }
      const box = el.querySelector('[data-gh]');
      const { data: ls } = await sb.from('ipqc_gioi_han').select('*').eq('ma_sp', st.ma).eq('cong_doan', st.cd).eq('muc_no', m.muc_no).order('tao_luc', { ascending: false }).limit(10);
      const CACH = { tu_dong: 'Tự khoá 30 lần đầu', tinh_lai: 'Tính lại', tay: 'Nhập tay' };
      const homNay = new Date(Date.now() + 7 * 3600e3).toISOString().slice(0, 10);
      box.innerHTML = '<div class="ttl"><span class="sp">Giới hạn kiểm soát — hạng mục ' + esc(st.cd === 'duc' ? noText(m) : m.muc_no) + '</span></div>' +
        (lim ? '<div class="mono" style="font-size:12.5px">UCL ' + S().fmt(lim.ucl, d) + ' · CL ' + S().fmt(lim.cl, d) + ' · LCL ' + S().fmt(lim.lcl, d) + '</div><div class="hint">' + (lim.tam ? 'Tạm tính từ ' + lim.n + ' lần đo (tự khoá khi đủ 30 lần).' : CACH[lim.cach] + ' · ' + esc(lim.raw.ghi_chu || '') + ' · ' + esc(ngayVN(lim.raw.tao_luc))) + '</div>' : '<div class="hint">Chưa đủ dữ liệu.</div>') +
        '<details style="margin-top:8px"><summary style="cursor:pointer;font-weight:700;color:#0F5FA5">Đặt lại giới hạn (cải tiến / điều chỉnh)</summary>' +
          '<div class="flds" style="margin-top:8px"><label class="f">Cách<select data-gc><option value="tinh_lai">Tính lại từ khoảng thời gian</option><option value="tay">Nhập tay</option></select></label></div>' +
          '<div class="flds" data-gtl style="margin-top:6px"><label class="f">Từ ngày<input type="date" data-gtu value="' + homNay + '"></label><label class="f">Đến ngày<input type="date" data-gden></label></div>' +
          '<div class="flds" data-gtay style="margin-top:6px;display:none"><label class="f">CL<input data-gcl style="width:80px"></label><label class="f">UCL<input data-gucl style="width:80px"></label><label class="f">LCL<input data-glcl style="width:80px"></label><label class="f">' + (((st.cache[khoa(st.ma, st.cd, st.ngay)] || {}).btk || {}).so_mau > 1 ? 'R̄' : 'MR̄') + '<input data-gr style="width:80px"></label></div>' +
          '<label class="f" style="margin-top:6px">Lý do (bắt buộc)<input data-gly placeholder="VD: Sửa khuôn ngày 20/10, đo lại 30 lần"></label>' +
          '<div style="margin-top:8px"><button class="btn p sm" type="button" data-gluu>Lưu giới hạn mới</button></div>' +
          '<div class="hint">Tính lại: dùng tối đa 30 lần đo đầu tiên từ "Từ ngày" (cần ≥ 10 lần). Chỉ QC Manager / admin.</div><div data-gmsg></div></details>' +
        (ls && ls.length ? '<div style="margin-top:8px;font-size:12px"><b>Lịch sử</b>' + ls.map(g => '<div style="border-top:1px solid #EEF1F5;padding:4px 0">' + (g.dang_dung ? '<span class="tag ok">đang dùng</span> ' : '') + esc(CACH[g.cach]) + ' · UCL ' + S().fmt(+g.ucl, d) + ' / CL ' + S().fmt(+g.cl, d) + ' / LCL ' + S().fmt(+g.lcl, d) +
          '<div class="hint" style="margin:0">' + esc(ngayVN(g.tao_luc)) + ' · ' + esc(g.nguoi || '') + ' · ' + esc(g.ghi_chu || '') + '</div></div>').join('') + '</div>' : '');
      box.querySelector('[data-gc]').onchange = e => {
        box.querySelector('[data-gtl]').style.display = e.target.value === 'tinh_lai' ? '' : 'none';
        box.querySelector('[data-gtay]').style.display = e.target.value === 'tay' ? '' : 'none';
      };
      box.querySelector('[data-gluu]').onclick = async () => {
        const g = s => box.querySelector(s).value.trim();
        const cach = g('[data-gc]');
        const tu = cach === 'tinh_lai' && g('[data-gtu]') ? g('[data-gtu]') + 'T00:00:00+07:00' : null;
        const den = cach === 'tinh_lai' && g('[data-gden]') ? g('[data-gden]') + 'T23:59:59+07:00' : null;
        const gt = cach === 'tay' ? { cl: soVN(g('[data-gcl]')), ucl: soVN(g('[data-gucl]')), lcl: soVN(g('[data-glcl]')), cl_r: soVN(g('[data-gr]')) || 0, ucl_r: (+soVN(g('[data-gr]')) || 0) * 3.267 } : null;
        const { data, error } = await sb.rpc('ipqc_gioi_han_dat', { p_ma_sp: st.ma, p_muc_no: m.muc_no, p_cach: cach, p_tu: tu, p_den: den, p_gt: gt, p_ghi_chu: g('[data-gly]'), p_nguoi: await nguoi(), p_cong_doan: st.cd });
        if (error || !data || !data.ok) return msg(box.querySelector('[data-gmsg]'), (error && error.message) || (data && data.error), 'err');
        st.cache = {}; await ve(); taiCanhBao();
      };
    }

    // Cảnh báo 7 ngày trên tất cả mã có bảng tuần kiểm.
    async function taiCanhBao() {
      const box = el.querySelector('[data-canh]');
      const moc = Date.now() - 7 * 86400e3, ds = [];
      for (const x of st.dsMa) {
        let data;
        try { data = await layDuLieu(x.ma_sp, 0, x.cong_doan); } catch (e) { continue; }
        const tenMa = x.ma_sp + (x.cong_doan === 'gia_cong' ? ' (Gia công)' : '');
        if (x.cong_doan === 'duc') (data.lan || []).filter(l => new Date(l.thoi_diem) >= moc).forEach(l =>
          (l.kq || []).filter(k => k.dat === false).forEach(k => ds.push({ ng: true, ma: x.ma_sp, cd: x.cong_doan,
            no: k.muc_no, t: l.thoi_diem, tieuDe: tenMa + ' · ' + noText((l.muc_tieu_chuan || []).find(m => m.muc_no === k.muc_no) || k) + ' · CVT ' + (k.ma_cvt ?? 'chưa ghi nhận') + ' NG',
            moTa: (l.ma_may || '') + ' · ' + (l.nguoi || '') + ' · Phiên bản ' + (l.tieu_chuan?.phien_ban || '') })));
        const scopes = x.cong_doan === 'duc' ? [['',data]] : [...machiningRevisions(data)].map(([id,spec]) => [id,machiningScope(data,id,spec)]);
        for (const [revision, scope] of scopes) (scope.muc || []).forEach(m => {
          const revisionLabel = revision ? ' · ' + (scope.btk.buoc_gia_cong || 'Dùng chung') + ' · ' + (scope.btk.phien_ban || revision) : '';
          if (m.kieu !== 'so') {
            (scope.lan || []).filter(l => x.cong_doan !== 'duc' && new Date(l.thoi_diem) >= moc).forEach(l => (l.kq || []).filter(k => k.muc_no === m.muc_no && !k.dat)
              .forEach(() => ds.push({ ng: true, ma: x.ma_sp, cd: x.cong_doan, revision, no: m.muc_no, t: l.thoi_diem, tieuDe: tenMa + revisionLabel + ' · ' + esc(st.cd === 'duc' ? noText(m) : m.muc_no) + '. ' + m.hang_muc + ' NG', moTa: (l.ma_may || '') + (l.so_khuon ? ' · ' + l.so_khuon : '') })));
            return;
          }
          const codes = x.cong_doan === 'duc' ? ['', ...new Set((data.lan || []).flatMap(l => (l.kq || []).filter(k => k.muc_no === m.muc_no && k.ma_cvt != null).map(k => k.ma_cvt)))] : [''];
          for (const code of codes) {
          const r = diemVaViPham(scope, m, null, x.cong_doan, code), d = S().soLe(m);
          r.pts.forEach((p, i) => {
            if (new Date(p.t) < moc) return;
            const ngoai = p.vals.filter(v => S().datGiaTri(v, r.sp) === false);
            if (ngoai.length && x.cong_doan !== 'duc') ds.push({ ng: true, ma: x.ma_sp, cd: x.cong_doan, revision, no: m.muc_no, t: p.t, tieuDe: tenMa + revisionLabel + ' · ' + esc(st.cd === 'duc' ? noText(m) : m.muc_no) + '. ' + m.hang_muc + ' = ' + ngoai.map(v => S().fmt(v, d)).join(' / ') + ' ngoài tiêu chuẩn', moTa: (p.may || '') + (p.khuon ? ' · ' + p.khuon : '') + ' · ' + (p.nguoi || '') });
          });
          r.vp.filter(v => new Date(r.pts[v.i].t) >= moc).forEach(v => ds.push({ ma: x.ma_sp, cd: x.cong_doan, revision, no: m.muc_no, t: r.pts[v.i].t, tieuDe: tenMa + revisionLabel + ' · ' + esc(st.cd === 'duc' ? noText(m) : m.muc_no) + '. ' + m.hang_muc + ' — ' + v.msg, moTa: 'Quy tắc ' + v.quy_tac + (r.lim && r.lim.tam ? ' (giới hạn tạm)' : '') + ' · ' + (r.pts[v.i].may || '') }));
          }
        });
      }
      ds.sort((a, b) => new Date(b.t) - new Date(a.t));
      // 1 chuỗi vi phạm kéo dài sinh cảnh báo ở mỗi điểm → giữ lần mới nhất mỗi (mã, hạng mục, quy tắc).
      const daCo = new Set();
      const gon = ds.filter(a => { if (a.ng) return true; const k = a.cd + '|' + a.ma + '|' + (a.revision || '') + '|' + a.no + '|' + a.moTa.split(' ·')[0]; if (daCo.has(k)) return false; daCo.add(k); return true; });
      ds.length = 0; ds.push(...gon);
      box.innerHTML = ds.length ? ds.slice(0, 40).map(a => '<div class="al' + (a.ng ? ' ng' : '') + '" data-al="' + esc(a.cd) + '|' + esc(a.ma) + '|' + a.no + '|' + esc(a.revision || '') + '" role="button" tabindex="0"><div class="h"><span class="tag ' + (a.ng ? 'ng' : 'w') + '">' + (a.ng ? 'NG' : 'Bất thường') + '</span><span style="flex:1">' + esc(a.tieuDe) + '</span></div>' +
        '<div class="s">' + esc(ngayVN(a.t)) + ' · ' + esc(a.moTa) + '</div></div>').join('') + (ds.length > 40 ? '<div class="hint">… và ' + (ds.length - 40) + ' cảnh báo khác</div>' : '')
        : '<div class="hint">Không có cảnh báo trong 7 ngày.</div>';
    }

    el.addEventListener('change', async e => {
      const t = e.target.closest('[data-l]'); if (!t) return;
      const k = t.dataset.l;
      if (['cd','ma','no'].includes(k)) st.cvt = null;
      if (k === 'cd') { st.cd = t.value; st.ma = (dsCd()[0] || {}).ma_sp || null; st.no = null; st.may = ''; st.khuon = ''; }
      if (k === 'ma') { st.ma = t.value; st.no = null; st.may = ''; st.khuon = ''; }
      if (k === 'cd' || k === 'ma') st.revision = '';
      if (k === 'revision') { st.revision = t.value; st.no = null; st.may = ''; }
      if (k === 'no') st.no = +t.value;
      if (k === 'may') st.may = t.value;
      if (k === 'khuon') st.khuon = t.value;
      if (k === 'ngay') st.ngay = +t.value;
      if (k === 'cvt') st.cvt = t.value;
      await ve();
    });
    el.addEventListener('click', async e => {
      const r = e.target.closest('[data-chonno]');
      if (r) { st.no = +r.dataset.chonno; return ve(); }
      const a = e.target.closest('[data-al]');
      if (a) { const [cd, ma, no, revision] = a.dataset.al.split('|'); st.cd = cd; st.ma = ma; st.no = +no; st.revision = revision; st.may = ''; st.khuon = ''; await ve(); el.scrollIntoView({ behavior: 'smooth', block: 'start' }); }
    });
    await khoiDong();
    return { taiLai: async () => { st.cache = {}; await ve(); taiCanhBao(); } };
  }

  window.IpqcBtkQc = { mountEditor, mountChart, quyen, khoiDuyet, duyet, huy, TT, DUNG_CU };
})();
