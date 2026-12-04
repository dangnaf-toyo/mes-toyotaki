/* Read-only casting history. Saved marks and the original revision travel with each inspection. */
(function () {
  const esc = (value) => window.IpqcSpc.esc(value);
  const hasValue = (k) => k.gia_tri != null && k.gia_tri !== "";
  const measured = (rows) => rows.filter((k) =>
    hasValue(k) && Number.isFinite(Number(k.gia_tri)) && typeof k.dat === "boolean");
  const status = (dat) => dat === true ? "OK" : dat === false ? "NG" : "—";
  const countNg = (values) => values.filter((k) => k.dat === false).length;
  const percent = (ng, total) => total ? ((100 * ng) / total).toFixed(1) + "%" : "—";
  const inspectionTime = new Intl.DateTimeFormat("vi-VN", {
    year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit",
    hourCycle: "h23", timeZone: "Asia/Ho_Chi_Minh",
  });

  function tolerance(m) {
    if (m.kieu !== "so") return "—";
    if (m.lsl != null || m.usl != null) {
      const { lsl, usl } = window.IpqcSpc.specMuc(m);
      if (lsl == null) return "≤ " + usl;
      if (usl == null) return "≥ " + lsl;
      return lsl + " – " + usl;
    }
    const top = m.dung_sai_tren, bottom = m.dung_sai_duoi;
    if (top != null && bottom != null && Number(top) === Number(bottom)) return "±" + top;
    return [top == null ? "" : "+" + top, bottom == null ? "" : "−" + bottom].filter(Boolean).join(" / ") || "—";
  }

  function column(k) {
    if (k.ma_cvt != null && k.ma_cvt !== "") return { key: "cvt:" + k.ma_cvt, name: k.ma_cvt, order: Number(k.mau) || 0 };
    if (hasValue(k)) {
      const sample = k.mau == null ? "" : String(k.mau);
      return {
        key: "sample:" + sample, name: sample ? "Mẫu " + sample : "Kết quả đo",
        note: "Chưa có mã CVT", order: Number(k.mau) || 0,
      };
    }
    return { key: "decision", name: "Đánh giá", order: Infinity };
  }

  function grid(l, { columnFor = column, toleranceFor = tolerance } = {}) {
    const rows = l.kq || [];
    const items = new Map((l.muc_tieu_chuan || []).map((m) => [String(m.muc_no), m]));
    const columns = new Map();
    const results = new Map();
    for (const k of rows) {
      const no = String(k.muc_no), c = columnFor(k);
      if (!items.has(no)) items.set(no, { muc_no: k.muc_no });
      if (!columns.has(c.key) || columns.get(c.key).order > c.order) columns.set(c.key, c);
      if (!results.has(no)) results.set(no, new Map());
      const values = results.get(no);
      if (!values.has(c.key)) values.set(c.key, []);
      values.get(c.key).push(k);
    }
    const order = (a, b) => (a.thu_tu_hien_thi ?? a.muc_no) - (b.thu_tu_hien_thi ?? b.muc_no);
    const sortedItems = [...items.values()].sort(order);
    const sortedCols = [...columns.values()].sort((a, b) => a.order - b.order);
    const header = ['STT', 'Hạng mục kiểm tra', 'Kích thước tiêu chuẩn', 'Dung sai', 'Dụng cụ đo']
      .map((label) => '<th scope="col">' + label + '</th>').join("");
    const cvtHeaders = sortedCols.map((c) => '<th scope="col" class="btk-cvt-head">' + esc(c.name) +
      (c.note ? '<small>' + c.note + '</small>' : "") + '</th>').join("");

    const body = sortedItems.map((m) => {
      const no = String(m.muc_no);
      const nominal = m.kieu === "so"
        ? [m.danh_nghia, m.don_vi].filter((v) => v != null && v !== "").join(" ") : m.tieu_chuan;
      const cells = sortedCols.map((c) => {
        const entries = results.get(no)?.get(c.key);
        if (!entries) return '<td class="btk-reading" aria-label="Chưa kiểm">—</td>';
        const readings = entries.map((k) => {
          const mark = k.dat === true ? "ok" : k.dat === false ? "ng" : "";
          return '<div class="btk-history-reading" data-result="' + mark + '"><span>' +
            esc(k.gia_tri ?? "—") + '</span><strong>' + status(k.dat) + '</strong></div>';
        }).join("");
        const result = entries.length === 1 ? (entries[0].dat === true ? "ok" : entries[0].dat === false ? "ng" : "") : "";
        return '<td class="btk-reading" data-result="' + result + '">' + readings + '</td>';
      }).join("");
      return '<tr data-item="' + esc(no) + '"><td>' + esc(m.no_hien_thi ?? no) +
        '</td><th scope="row">' + esc(m.hang_muc || "—") + '</th><td>' + esc(nominal || "—") +
        '</td><td>' + esc(toleranceFor(m)) + '</td><td>' + esc(m.dung_cu || "—") + '</td>' + cells + '</tr>';
    }).join("");
    const valid = measured(rows), ng = countNg(valid);
    const checked = l.so_muc_da_kiem ?? new Set(rows.filter((k) => typeof k.dat === "boolean").map((k) => String(k.muc_no))).size;
    const unchecked = l.so_muc_chua_kiem ?? Math.max(0, items.size - checked);
    const summary = ['Tổng hạng mục ' + (checked + unchecked), 'Đã kiểm ' + checked, 'Chưa kiểm ' + unchecked,
      'Kết quả đo ' + valid.length, 'OK ' + (valid.length - ng), 'NG ' + ng,
      'Tỷ lệ NG ' + percent(ng, valid.length), 'Kích thước ' + status(l.dat)];
    return '<div class="btkdo btk-history">' +
      (!l.muc_tieu_chuan?.length ? '<p>Chưa có thông tin hạng mục của phiên bản đã dùng.</p>' : "") +
      '<div class="btk-grid-scroll" role="region" aria-label="Kết quả đo kích thước" tabindex="0">' +
      '<table style="--btk-count:' + sortedCols.length + '"><thead><tr>' + header + cvtHeaders +
      '</tr></thead><tbody>' + body + '</tbody></table></div><div class="tong">' +
      summary.map((value) => '<span>' + value + '</span>').join("") + '</div></div>';
  }

  function session(l, open = false, deferred = false) {
    const timestamp = Date.parse(l.thoi_diem);
    const date = Number.isFinite(timestamp) ? inspectionTime.format(timestamp) : l.thoi_diem;
    const version = l.tieu_chuan?.phien_ban || l.revision?.phien_ban;
    const title = [l.ma_may, l.ma_sp, date, l.nguoi || "Chưa ghi nhận người kiểm",
      version ? "Phiên bản " + version : (l.id_btk != null ? "Tiêu chuẩn #" + l.id_btk : null)].filter(Boolean);
    return '<details data-inspection="' + esc(l.id_checkpoint) + '"' + (open ? " open" : "") +
      '><summary>' + title.map(esc).join(" · ") + '</summary><div data-inspection-body>' +
      (deferred ? "" : grid(l)) + '</div></details>';
  }

  function html(lan, openCheckpoint) {
    const values = lan.flatMap((l) => l.kq || []);
    const valid = measured(values), ng = countNg(valid);
    const cvt = valid.filter((k) => k.ma_cvt != null).length;
    return '<div class="card" data-casting-history><b>Lịch sử kiểm tra máy — chi tiết CVT</b><p>' +
      lan.length + " phiên · CVT đã đo: " + cvt + " · OK: " + (valid.length - ng) + " · NG: " + ng +
      " · Tỷ lệ NG: " + percent(ng, valid.length) + " kết quả đo</p>" +
      [...lan].reverse().map((l) => session(l, l.id_checkpoint === openCheckpoint)).join("") +
      (lan.length ? "" : "<p>Chưa có kết quả.</p>") + "</div>";
  }

  async function loadSession(l) {
    // A saved snapshot takes priority. Otherwise read only the original id_btk.
    const original = l.id_btk == null ? null : l.id_btk;
    const [standard, items, values] = await Promise.all([
      l.tieu_chuan || l.revision || original === null ? { data: l.tieu_chuan || l.revision } :
        sb.from("ipqc_btk").select("*").eq("id", original).maybeSingle(),
      Array.isArray(l.muc_tieu_chuan) || original === null ? { data: l.muc_tieu_chuan } :
        sbTaiHet(() => sb.from("ipqc_btk_muc").select("*").eq("id_btk", original).order("muc_no")),
      sbTaiHet(() => sb.from("ipqc_do_kq").select("*").eq("id_checkpoint", l.id_checkpoint).order("muc_no").order("mau")),
    ]);
    if (standard.error || items.error || values.error) throw standard.error || items.error || values.error;
    return { ...l, tieu_chuan: standard.data, muc_tieu_chuan: items.data, kq: values.data };
  }

  async function load(el, checkpoint, related) {
    el.textContent = "Đang tải kết quả đo kích thước…";
    try {
      const selected = await sb.from("ipqc_do_lan").select("*").eq("id_checkpoint", checkpoint).maybeSingle();
      if (selected.error) throw selected.error;
      const current = selected.data ? await loadSession(selected.data) : null;
      el.innerHTML = current ? html([current], checkpoint) : "<p>Lượt kiểm này chưa có dữ liệu đo kích thước.</p>";
      const machine = current?.ma_may || related?.machine;
      if (!related || !machine) return;
      const list = document.createElement("section");
      list.className = "btk-history-related";
      list.innerHTML = "<h3>Các phiên Đúc khác trên máy</h3>";
      el.append(list);
      try {
        const result = await sbTaiHet(() => sb.from("ipqc_do_lan").select("*,revision:ipqc_btk(id,phien_ban)")
          .eq("ma_may", machine).eq("cong_doan", "duc")
          .order("thoi_diem", { ascending: false }).order("id_checkpoint"));
        if (result.error) throw result.error;
        const others = (result.data || []).filter((l) => l.id_checkpoint !== checkpoint);
        if (!others.length) { list.remove(); return; }
        list.insertAdjacentHTML("beforeend", others.map((l) => session(l, false, true)).join(""));
        list.querySelectorAll("details").forEach((details, i) => {
          let opened = false;
          details.addEventListener("toggle", async () => {
            if (!details.open || opened) return;
            opened = true;
            const body = details.querySelector("[data-inspection-body]");
            body.textContent = "Đang tải kết quả đo kích thước…";
            try {
              const full = await loadSession(others[i]);
              if (full.tieu_chuan?.phien_ban && !others[i].tieu_chuan?.phien_ban && !others[i].revision?.phien_ban) {
                const summary = details.querySelector("summary");
                summary.textContent = summary.textContent.replace(/ · Tiêu chuẩn #\d+$/, "") +
                  " · Phiên bản " + full.tieu_chuan.phien_ban;
              }
              body.innerHTML = grid(full);
            } catch (_) {
              opened = false;
              body.textContent = "Chưa tải được phiên này. Thu gọn và mở lại để thử lại.";
            }
          });
        });
      } catch (_) {
        list.append("Chưa tải được các phiên khác.");
      }
    } catch (_) {
      el.textContent = "Chưa tải được kết quả đo. Đóng và mở lại chi tiết để thử lại.";
    }
  }
  window.IpqcCastingHistory = { html, load, tolerance, grid };
})();
