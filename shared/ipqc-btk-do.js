/* Casting measurements: spreadsheet entry; CVT identifies a position, never a PCS. */
(function () {
  const S = () => window.IpqcSpc;
  const esc = (s) => S().esc(s);
  const signedText = (v) => String(v).trim().replace(/^−/, "-");
  const decimalPattern = /^[-+]?(?:\d+(?:[.,]\d*)?|[.,]\d+)$/;
  const number = (v) =>
    decimalPattern.test(v) && Number.isFinite(Number(v.replace(",", ".")))
      ? Number(v.replace(",", "."))
      : null;
  const cvtLabel = (column) => "CVT " + column.slot;

  function signedBounds(m) {
    const { add, compare, normalized } = window.IpqcGcStandard;
    const lower = normalized(m.dung_sai_duoi);
    const subtraction = lower == null ? null : lower.startsWith("-") ? lower.slice(1) : "-" + lower;
    // Casting stores a lower tolerance as a magnitude, as in duc_submit_ipqc_cvt.
    const lsl = normalized(m.lsl) ?? add(m.danh_nghia, subtraction);
    const usl = normalized(m.usl) ?? add(m.danh_nghia, m.dung_sai_tren);
    const guidance = [m.tieu_chuan, m.phuong_phap].join(" ");
    return (lsl != null || usl != null) &&
      ((lsl != null && compare(lsl, "0") <= 0) || (usl != null && compare(usl, "0") <= 0) ||
        /(?:^|[^\p{L}])(?:lồi|lõm)(?=$|[^\p{L}])/iu.test(guidance))
      ? { lsl, usl }
      : null;
  }

  async function mount(el, cp, opt) {
    const root = document.createElement("div");
    el.replaceChildren(root);
    el.classList.add("hidden");
    const { data, error } = await sb.rpc("ipqc_do_du_lieu", {
      p_ma_sp: cp.ma_sp,
      p_tu: null,
      p_den: null,
      p_so_lan: 30,
      p_cong_doan: "duc",
    });
    if (root.parentNode !== el) return null;
    if (error) {
      el.classList.remove("hidden");
      root.textContent = "Không tải được tiêu chuẩn Đúc. Thử lại trước khi kiểm tra.";
      throw new Error(error.message);
    }
    if (!data?.btk) return null;
    const btk = data.btk,
      mucs = (data.muc || []).slice().sort((a, b) =>
        (a.thu_tu_hien_thi ?? a.muc_no) - (b.thu_tu_hien_thi ?? b.muc_no));
    const items = Object.fromEntries(mucs.map((m) => [m.muc_no, { rows: [], dat: null }]));
    const numeric = mucs.filter((m) => m.kieu === "so");
    const specs = new Map(numeric.map((m) => [m.muc_no, S().specMuc(m)]));
    const signedSpecs = new Map(numeric.map((m) => [m.muc_no, signedBounds(m)]));
    const inputByRow = new Map();
    let columns = [{ slot: 1, code: "" }];
    let enabled = false;
    const previous = (data.lan || []).filter((l) => l.id_btk === btk.id);
    const cell = (no, col) => items[no].rows[col]?.value ?? "";
    function setCell(no, col, value) {
      items[no].rows[col] = { value };
    }

    function hints(r) {
      const values = r.results.filter((x) => x.value !== null);
      const near = values.some((x) => S().satGioiHan(x.value, r.sp));
      const warnings = [];
      values.forEach((row) => {
        const points = previous.flatMap((l) =>
          (l.kq || [])
            .filter((k) => k.muc_no === r.m.muc_no && k.ma_cvt === row.code && k.gia_tri != null)
            .map((k) => ({ x: Number(k.gia_tri), r: 0 })),
        );
        const limits = S().gioiHan({ gioi_han: [] }, r.m.muc_no, 1, points);
        const xs = points.map((p) => p.x).concat(row.value);
        S()
          .quyTac(xs, limits)
          .filter((w) => w.i === xs.length - 1)
          .forEach((w) => warnings.push("CVT " + row.code + ": " + w.msg));
      });
      return (
        (near ? '<div class="sub">Sát giới hạn tiêu chuẩn.</div>' : "") +
        warnings.map((w) => '<div class="sub">' + esc(w) + " — báo QC Manager.</div>").join("")
      );
    }
    function danhGia() {
      let measured = 0, cvt = 0, ok = 0, ng = 0, failed = false;
      const errors = [], kq = [], selected = [];
      const results = mucs.map((m) => {
        const no = m.muc_no;
        const a = items[no];
        const sp = specs.get(no);
        const signed = signedSpecs.get(no);
        const r = { m, sp, status: "Chưa kiểm", results: [] };
        if (m.kieu !== "so") {
          if (a.dat === null) return r;
          kq.push({ muc_no: no, mau: 1, dat: a.dat });
          selected.push(no);
          measured++;
          failed ||= !a.dat;
          r.status = a.dat ? "OK" : "NG";
          return r;
        }
        const seen = new Set();
        let valid = 0;
        let itemNg = false;
        let incomplete = false;
        r.results = columns.map((column, i) => {
          const rawValue = signedText(cell(no, i));
          const code = column.code.trim() || cvtLabel(column);
          const value = number(rawValue);
          const result = { code, value, dat: null, error: "" };
          if (!rawValue || (signed && /^[+-]$/.test(rawValue))) return result;

          const key = code.toLocaleLowerCase("vi");
          const { compare, normalized } = window.IpqcGcStandard;
          const exact = signed && value !== null ? normalized(rawValue) : null;
          let error = "";
          if (value === null || (signed && exact === null)) error = "Giá trị đo không hợp lệ";
          else if (sp.lsl === null && sp.usl === null) error = "Tiêu chuẩn chưa có giới hạn đánh giá";
          else if ([...code].length > 80) error = "Nhập mã CVT hợp lệ";
          else if (seen.has(key)) error = "Trùng mã CVT " + code;
          if (error) {
            result.error = error;
            incomplete = true;
            errors.push("Hạng mục " + (m.no_hien_thi ?? no) + " · " + cvtLabel(column) + " · " + error);
            return result;
          }
          seen.add(key);
          result.dat = signed
            ? (signed.lsl == null || compare(exact, signed.lsl) >= 0) &&
              (signed.usl == null || compare(exact, signed.usl) <= 0)
            : S().datGiaTri(value, sp);
          valid++;
          cvt++;
          if (result.dat) ok++;
          else { ng++; itemNg = true; }
          // Keep decimal text when a JS number would lose precision or use scientific notation.
          const stored = exact != null && (!decimalPattern.test(String(value)) || compare(exact, value) !== 0)
            ? exact
            : value;
          kq.push({ muc_no: no, mau: column.slot, ma_cvt: code, gia_tri: stored });
          return result;
        });
        if (valid) {
          measured++;
          selected.push(no);
          failed ||= itemNg;
        }
        r.status = incomplete ? "Thiếu kết quả" : valid ? (itemNg ? "NG" : "OK") : "Chưa kiểm";
        return r;
      });
      if (!kq.length && !errors.length) errors.push("Nhập ít nhất một kết quả kiểm tra.");
      return {
        du: !errors.length && kq.length > 0,
        dat: kq.length ? !failed : null,
        measured, unchecked: mucs.length - measured, cvt, ok, ng, errors, items: results, kq, selected,
      };
    }

    root.innerHTML = '<section class="btkdo"><div class="btk-grid-bar"><b>Kích thước · bảng tuần kiểm ' +
      esc(btk.phien_ban) + '</b><div class="btk-grid-actions">' +
      (btk.ban_ve_url ? '<button type="button" data-bv>Xem bản vẽ</button>' : "") +
      (numeric.length ? '<button type="button" data-add>+ Thêm CVT</button>' : "") +
      '</div></div><p class="btk-scroll-hint">Vuốt ngang để xem và nhập kết quả CVT.</p>' +
      '<div class="btk-grid-scroll" role="region" aria-label="Bảng nhập kích thước"><table aria-label="Kết quả đo theo CVT"></table></div>' +
      '<div class="tong" data-tong></div><div data-feedback role="status"></div>' +
      '<details><summary>Lịch sử kiểm tra máy</summary>' +
      IpqcCastingHistory.html((data.lan || []).filter((l) => l.ma_may === cp.ma_may)) + '</details></section>';

    const scroller = root.querySelector(".btk-grid-scroll");
    const table = scroller.querySelector("table");
    const feedback = root.querySelector("[data-feedback]");
    const summary = root.querySelector("[data-tong]");
    function paintGrid() {
      const { scrollLeft, scrollTop } = scroller;
      table.style.setProperty("--btk-count", columns.length);
      const headers = columns.map((column, i) => {
        if (!numeric.length) return '<th scope="col">Kết quả</th>';
        const label = cvtLabel(column);
        return '<th scope="col" class="btk-cvt-head"><div class="btk-cvt-title"><span>' + label +
          '</span><button type="button" class="btk-remove" data-delete="' + i + '" aria-label="Xóa ' + label + '">×</button></div>' +
          '<input type="text" maxlength="80" data-header="' + i + '" aria-label="Mã ' + label + ' (tùy chọn)' +
          '" placeholder="Nhập mã CVT" value="' + esc(column.code) + '"></th>';
      }).join("");
      table.innerHTML = '<thead><tr><th scope="col">STT</th><th scope="col">Hạng mục kiểm tra</th>' +
        '<th scope="col">Kích thước<br>tiêu chuẩn</th><th scope="col">Dung sai</th>' +
        '<th scope="col">Dụng cụ đo</th>' + headers + '</tr></thead><tbody>' +
        mucs.map((m) => {
          const no = m.muc_no;
          const label = m.no_hien_thi ?? no;
          const nominal = m.kieu === "so" ? [m.danh_nghia, m.don_vi].filter((v) => v != null && v !== "").join(" ") : m.tieu_chuan;
          const results = m.kieu === "so" ? columns.map((column, i) => {
            const key = no + ":" + i;
            const name = " hạng mục " + label + ", " + cvtLabel(column);
            const direction = signedSpecs.get(no)
              ? '<select class="btk-sign" data-sign="' + key + '" aria-label="Dấu đo' + esc(name) +
                '"><option value="" disabled>Lồi / lõm</option><option value="+">Lồi (+)</option>' +
                '<option value="-">Lõm (−)</option></select>'
              : "";
            return '<td class="btk-reading">' + direction +
              '<div class="btk-value"><input type="text" inputmode="decimal" data-v="' + key + '" value="' +
              esc(cell(no, i)) + '" autocomplete="off" aria-label="Giá trị đo' + esc(name) +
              '" aria-describedby="btk-result-' + key + '"><span id="btk-result-' + key + '" data-row-result></span></div></td>';
          }).join("") : '<td colspan="' + columns.length + '"><div class="okng"><button type="button" data-ok="' +
            no + '">OK</button> <button type="button" data-ng="' + no + '">NG</button></div></td>';
          return '<tr data-it="' + no + '"><td>' + esc(label) + '</td><th scope="row"><span>' + esc(m.hang_muc) +
            '</span><small data-status></small><div data-hints></div></th><td>' + esc(nominal || "—") +
            '</td><td>' + esc(IpqcCastingHistory.tolerance(m)) + '</td><td>' + esc(m.dung_cu || "—") + '</td>' + results + '</tr>';
        }).join("") + '</tbody>';
      inputByRow.clear();
      numeric.forEach((m, i) => inputByRow.set(String(m.muc_no), {
        index: i,
        fields: [...table.querySelector('[data-it="' + m.muc_no + '"]').querySelectorAll("[data-v]")],
      }));
      scroller.scrollLeft = scrollLeft;
      scroller.scrollTop = scrollTop;
      lock(enabled);
      update();
    }

    function lock(value) {
      enabled = !!value;
      root.querySelectorAll(".btk-grid-bar button:not([data-bv]),table input,table select,table button").forEach((input) => {
        input.disabled = !enabled;
      });
    }
    function update() {
      const d = danhGia();
      d.items.forEach((r) => {
        const item = table.querySelector('[data-it="' + r.m.muc_no + '"]');
        item.querySelector("[data-status]").textContent = r.status;
        item.dataset.status = r.status;
        item.querySelector("[data-hints]").innerHTML = r.results.length ? hints(r) : "";
        item.querySelectorAll("[data-row-result]").forEach((node, i) => {
          const v = r.results[i];
          node.textContent = v.dat === null ? (v.error ? "!" : "") : (v.dat ? "OK" : "NG");
          node.title = v.error;
          const td = node.closest("td");
          td.dataset.result = v.dat === null ? "" : (v.dat ? "ok" : "ng");
          const sign = td.querySelector("[data-sign]");
          if (sign) sign.value = signedText(cell(r.m.muc_no, i)).match(/^[+-]/)?.[0] ?? "";
          node.parentElement.querySelector("input").setAttribute("aria-invalid", String(!!v.error));
        });
        const okButton = item.querySelector("[data-ok]");
        if (okButton) {
          okButton.setAttribute("aria-pressed", String(items[r.m.muc_no].dat === true));
          item.querySelector("[data-ng]").setAttribute("aria-pressed", String(items[r.m.muc_no].dat === false));
        }
      });
      summary.innerHTML = '<span>Tổng <b>' + mucs.length + '</b></span><span>Đã kiểm <b>' + d.measured +
        '</b></span><span>Chưa kiểm <b>' + d.unchecked + '</b></span><span>CVT đã đo <b>' + d.cvt +
        '</b></span><span class="ok">OK <b>' + d.ok + '</b></span><span class="ng">NG <b>' + d.ng +
        '</b></span><span>Kích thước <b>' + (d.dat === null ? "—" : d.dat ? "OK" : "NG") + '</b></span>';
      feedback.textContent = d.errors[0] || "";
      opt?.onChange?.(d);
      root.dispatchEvent(new CustomEvent("ipqc-measurements-change", { bubbles: true }));
    }
    root.addEventListener("input", (e) => {
      if (!enabled) return;
      const { header, v } = e.target.dataset;
      if (header != null) columns[header].code = e.target.value;
      else if (v) {
        const [no, col] = v.split(":");
        setCell(no, col, e.target.value);
      } else return;
      update();
    });
    root.addEventListener("change", (e) => {
      if (!enabled || !e.target.dataset.sign) return;
      const [no, col] = e.target.dataset.sign.split(":");
      const input = inputByRow.get(no).fields[col];
      input.value = e.target.value + signedText(input.value).replace(/^[+-]/, "");
      setCell(no, col, input.value);
      update();
      input.focus();
      input.setSelectionRange(1, input.value.length);
    });
    root.addEventListener("keydown", (e) => {
      if (!enabled || !e.target.dataset.v || e.isComposing || e.altKey || e.ctrlKey || e.metaKey) return;
      const [no, col] = e.target.dataset.v.split(":");
      const { index } = inputByRow.get(no);
      let next;
      if (e.key === "ArrowUp") {
        next = e.target.closest("td").querySelector("[data-sign]");
        if (!next) return;
        e.preventDefault();
      } else if (e.key === "Enter") {
        next = inputByRow.get(String(numeric[index + 1]?.muc_no))?.fields[col];
        e.preventDefault();
      } else if (e.key === "Tab") {
        const offset = index * columns.length + Number(col) + (e.shiftKey ? -1 : 1);
        next = inputByRow.get(String(numeric[Math.floor(offset / columns.length)]?.muc_no))?.fields[offset % columns.length];
        if (next) e.preventDefault();
      }
      if (next) {
        next.focus({ preventScroll: true });
        next.scrollIntoView?.({ block: "nearest", inline: "nearest" });
        next.select?.();
      }
    });
    root.addEventListener("paste", (e) => {
      if (!enabled || !e.target.dataset.v || !e.clipboardData) return;
      const text = e.clipboardData.getData("text/plain");
      if (!text) return;
      e.preventDefault();
      const [no, col] = e.target.dataset.v.split(":");
      const { index } = inputByRow.get(no);
      const startCol = Number(col);
      const grid = text.replace(/\r\n?/g, "\n").replace(/\n$/, "").split("\n").map((line) => line.split("\t"));
      if (index + grid.length > numeric.length || grid.some((line) => startCol + line.length > columns.length)) {
        feedback.textContent = "Vùng dán vượt quá bảng. Thêm cột CVT hoặc chọn vùng nhỏ hơn.";
        return;
      }
      if (grid.some((line) => line.some((v) => v.trim() && number(signedText(v)) === null))) {
        feedback.textContent = "Có giá trị đo không hợp lệ. Dữ liệu dán chưa được áp dụng.";
        return;
      }
      grid.forEach((line, i) => line.forEach((value, j) => {
        const row = numeric[index + i].muc_no;
        const column = startCol + j;
        setCell(row, column, value.trim());
        inputByRow.get(String(row)).fields[column].value = value.trim();
      }));
      update();
    });
    root.addEventListener("click", (e) => {
      const b = e.target.closest("button");
      if (!b) return;
      if (b.hasAttribute("data-bv")) {
        const dialog = document.createElement("dialog");
        dialog.className = "btkdo-bv";
        dialog.innerHTML =
          '<div class="drawing"><img alt="Bản vẽ vị trí đo" src="' +
          esc(btk.ban_ve_url) +
          '">' +
          (btk.ban_ve_vi_tri || [])
            .map(
              (v) =>
                '<span class="balloon" style="left:' +
                Math.max(0, Math.min(100, +v.x || 0)) +
                "%;top:" +
                Math.max(0, Math.min(100, +v.y || 0)) +
                '%">' +
                esc(mucs.find((m) => String(m.muc_no) === String(v.no))?.no_hien_thi ?? v.no) +
                "</span>",
            )
            .join("") +
          '</div><button type="button">Đóng</button>';
        document.body.append(dialog);
        dialog.querySelector("button").onclick = () => dialog.close();
        dialog.addEventListener("close", () => dialog.remove());
        dialog.showModal();
        return;
      }
      if (!enabled) return;
      const { add, delete: remove, ok, ng } = b.dataset;
      if (add != null) {
        columns.push({ slot: Math.max(...columns.map((column) => column.slot)) + 1, code: "" });
        paintGrid();
        table.querySelector('[data-header="' + (columns.length - 1) + '"]').focus();
      } else if (remove != null) {
        const count = numeric.filter((m) => cell(m.muc_no, remove).trim()).length;
        if (count > 1 && !window.confirm("Xóa cột CVT và " + count + " giá trị đo đang nhập?")) return;
        columns.splice(Number(remove), 1);
        if (!columns.length) columns.push({ slot: 1, code: "" });
        numeric.forEach((m) => items[m.muc_no].rows.splice(Number(remove), 1));
        paintGrid();
        table.querySelector('[data-header="' + Math.min(Number(remove), columns.length - 1) + '"]').focus();
      } else if (ok || ng) {
        const row = items[ok || ng];
        const value = !!ok;
        row.dat = row.dat === value ? null : value;
        update();
      }
    });

    el.classList.remove("hidden");
    paintGrid();
    return {
      btk,
      trangThai: danhGia,
      setEnabled: lock,
      duLieu() {
        const d = danhGia();
        if (!d.du) throw new Error(d.errors.join("\n"));
        return { id_btk: btk.id, muc_da_chon: d.selected, kq: d.kq };
      },
      draft() {
        return { id_btk: btk.id, columns: columns.map((column) => ({ ...column })), items: JSON.parse(JSON.stringify(items)) };
      },
      restore(draft) {
        if (!draft || draft.id_btk !== btk.id || !draft.items) return;
        const savedColumns = Array.isArray(draft.columns) && draft.columns.length ? draft.columns : null;
        const count = savedColumns?.length ?? Math.max(1, ...numeric.map((m) => {
          const a = draft.items[m.muc_no];
          return a?.chon && Array.isArray(a.rows) ? a.rows.length : 0;
        }));
        const savedItem = (no) => {
          const a = draft.items[no];
          return (savedColumns || a?.chon) ? a : null;
        };
        mucs.forEach((m) => {
          const dat = savedItem(m.muc_no)?.dat;
          items[m.muc_no] = { rows: [], dat: typeof dat === "boolean" ? dat : null };
        });
        // Bản nháp cũ có thể lưu nhiều mã trong cùng một cột. Tách theo mã thực tế,
        // ngay sau vị trí cũ, để mọi giá trị và mã vẫn chỉnh sửa được trên bảng mới.
        columns = [];
        let nextSlot = Math.max(0, ...(savedColumns || []).map((column) => column.slot || 0)) + 1;
        for (let i = 0; i < count; i++) {
          const header = String(savedColumns?.[i]?.code ?? "");
          const groups = new Map();
          const addColumn = (code) => {
            const slot = (groups.size === 0 && savedColumns?.[i]?.slot) || nextSlot++;
            groups.set(code.trim(), columns.length);
            columns.push({ slot, code });
          };
          if (header) addColumn(header);
          for (const m of numeric) {
            const row = savedItem(m.muc_no)?.rows?.[i];
            const value = String(row?.value ?? "");
            const override = String(row?.cvt ?? "");
            if (!value && !override) continue;
            const code = (override || header).trim();
            if (!groups.has(code)) addColumn(code);
            setCell(m.muc_no, groups.get(code), value);
          }
          if (!groups.size) addColumn("");
        }
        paintGrid();
      },
    };
  }
  window.IpqcBtkDo = { mount };
})();
