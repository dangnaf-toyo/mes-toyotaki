/* Entry and history for visual IQC inspections. Chemical IQC keeps its own form. */
(() => {
  const $id = (id) => document.getElementById(id),
    form = $id("lotForm");
  const side = form.querySelector(".iqc-report-side");
  const Time = IqcActualTime;
  const checks = document.createElement("div");
  checks.className = "iqc-checks";
  checks.innerHTML = `
    <label class="field">LOT đang kiểm <select id="iqcMultiLot"><option value="">LOT mới</option></select></label>
    <div class="iqc-round-times">
      <strong id="iqcMultiRoundMode"></strong>
      <p id="iqcMultiLegacyTime" class="help" hidden>Chưa có thời gian thực tế xác nhận.</p>
      <label>Ngày kiểm <input id="iqcMultiDate" type="date"></label>
      <label>Ngày kết thúc qua ngày <input id="iqcMultiEndDate" type="date"></label>
      <label>Giờ bắt đầu <input id="iqcMultiStart" type="time" step="1"></label>
      <label>Giờ kết thúc <input id="iqcMultiEnd" type="time" step="1"></label>
      <label>Nghỉ (phút) <input id="iqcMultiPause" type="number" min="0" step="1" value="0"></label>
      <label>Thực kiểm <output id="iqcMultiHours">—</output></label>
      <label>Số người kiểm <input id="iqcMultiPeople" type="number" min="1" step="1" value="1"></label>
      <label>PCS/giờ <output id="iqcMultiRate">—</output></label>
      <label id="iqcMultiHelpersField" hidden>Người kiểm cùng
        <input id="iqcMultiHelpers" placeholder="MãNV_Tên, ngăn cách bằng dấu ;">
        <small id="iqcMultiLaborRate"></small>
      </label>
    </div>
    <div class="iqc-round-quantities">
      <label class="field">SL kiểm lần này <input id="iqcMultiChecked" type="number" min="1" step="1"></label>
      <label class="field">OK <input id="iqcMultiOk" type="number" readonly></label>
      <label class="field" title="Tự cộng từ số lỗi. Nếu một PCS có nhiều lỗi, nhập số PCS NG thực tế.">NG <input id="iqcMultiNg" type="number" min="0" step="1" value="0"></label>
    </div>
    <p class="help" id="iqcMultiNgNotice" role="status" hidden></p>
    <button type="button" id="iqcMultiNgAuto" class="button btn-secondary btn-small" hidden>Tính lại NG từ lỗi</button>
    <dl id="iqcMultiSummary" class="iqc-round-summary" aria-label="Tổng hợp LOT">
      <div><dt>Đã kiểm</dt> <dd id="iqcTotalChecked">0</dd></div>
      <div><dt>Còn lại</dt> <dd id="iqcTotalRemaining">—</dd></div>
      <div><dt>OK</dt> <dd id="iqcTotalOk">0</dd></div>
      <div><dt>NG</dt> <dd id="iqcTotalNg">0</dd></div>
      <div><dt>% OK</dt> <dd id="iqcTotalOkRate">—</dd></div>
      <div><dt>% NG</dt> <dd id="iqcTotalNgRate">—</dd></div>
      <div><dt>Tổng lỗi</dt> <dd id="iqcTotalDefects">0</dd></div>
    </dl>
    <p id="iqcMultiProgress" class="help">LOT mới</p>
    <p id="iqcLotStartedAt" class="help"></p>`;
  side.querySelector(".iqc-report-extra").before(checks);
  const detailsActions = document.createElement("div");
  detailsActions.className = "iqc-lot-detail-actions";
  detailsActions.hidden = true;
  detailsActions.innerHTML =
    '<button type="button" class="button btn-secondary btn-small" id="iqcSaveLotDetails">Lưu thông tin LOT</button><button type="button" class="button btn-secondary btn-small" id="iqcEditSavedDefects">Lỗi và minh chứng đã lưu</button><span id="iqcLotDetailsStatus" role="status"></span>';
  side.querySelector(".iqc-report-extra").after(detailsActions);

  const section = document.createElement("section");
  section.id = "iqcMultiEntry";
  section.innerHTML = `
    <div class="iqc-defect-toolbar">
      <h3>Lỗi IQC</h3>
      <input id="iqcMultiDefectSearch" type="search" aria-label="Tìm mã hoặc tên lỗi" placeholder="Tìm mã hoặc tên lỗi">
      <span id="iqcMultiCatalogStatus" class="help"></span>
    </div>
    <datalist id="iqcMultiDefects"></datalist><div id="iqcMultiRows" class="iqc-defect-catalog"></div>
    <section class="iqc-other-defects"><div class="iqc-other-title"><h4>Lỗi khác</h4><button type="button" id="iqcMultiAdd" class="button btn-secondary">+ Thêm lỗi khác</button></div><div class="iqc-other-head"><b>Tên lỗi</b><b>Chi tiết</b><b>Số lượng</b><b></b></div><div id="iqcMultiOtherRows"></div></section>
    <div id="iqcMultiHistory"></div><p id="iqcMultiStatus" role="status"></p><button type="button" id="iqcMultiRetry" hidden>Tải lại LOT đã lưu</button>`;
  side.after(section);
  $id("receivedDate").required = false;
  $id("receivedDate").closest(".field").classList.add("iqc-hide-received");
  for (const id of ["pickupDate", "completionDate"]) $id(id).closest(".field").classList.add("iqc-hide-received");
  $id("inspector").required = false;
  $id("inspector").closest(".field").querySelector("label").textContent = "Người kiểm (khi kiểm)";
  $id("inspectionType").closest(".field").after($id("location").closest(".field"));
  $id("inspectionType").required = false;
  $id("inspectionType").closest(".field").querySelector("label").textContent = "Hình thức kiểm";
  if (!$id("inspectionType").value) $id("inspectionType").value = "Kiểm tra 100%";

  $id("aqlField").classList.add("iqc-hide-received");
  $id("sampleQty").closest(".field").classList.add("iqc-hide-received");
  for (const id of ["resultField", "okQtyField", "ngQtyField", "okPctField", "ngPctField"])
    $id(id).classList.add("iqc-hide-received");
  const chemistryHistory = document.createElement("details");
  chemistryHistory.innerHTML = "<summary>Lịch sử kết quả phân tích của LOT</summary><div></div>";
  $id("iqc-chemical-entry").append(chemistryHistory);
  const chemistryRegister = document.createElement("div");
  chemistryRegister.innerHTML =
    '<h4>Đăng ký LOT chưa phân tích</h4><label>Số lượng LOT <input id="iqcChemLotQty" type="number" min="0.001" step="any"></label> <label>Đơn vị <select id="iqcChemLotUnit"><option value="kg">kg</option><option value="PCS">PCS</option><option value="tấn">tấn</option></select></label> <button type="button" id="iqcChemRegister">Đăng ký LOT</button><p id="iqcChemRegisterStatus" role="status"></p>';
  $id("iqc-chemical-entry").prepend(chemistryRegister);
  let chemistryRegisterId = crypto.randomUUID(),
    chemistryRegisterBusy = false;
  $id("iqcChemRegister").onclick = async () => {
    if (chemistryRegisterBusy) return;
    try {
      await IqcMaterialCatalog.load(true);
      const item = IqcMaterialCatalog.resolve($id("productCode").value),
        qty = Number($id("iqcChemLotQty").value);
      if (!item || item.kind !== "nvl" || !["nhom", "kem"].includes(item.group))
        throw Error("Chọn mã Nhôm/Kẽm trong danh mục.");
      if (!$id("lotNo").value.trim() || !$id("iqcChemSupplier").value.trim() || !Number.isFinite(qty) || qty <= 0)
        throw Error("Nhập LOT, nhà cung cấp và số lượng.");
      chemistryRegisterBusy = true;
      $id("iqcChemRegister").disabled = true;
      const r = await sb.rpc("iqc_dang_ky_lot_hoa_hoc", {
        p_request_id: chemistryRegisterId,
        p_ma_nvl: item.code,
        p_lot_no: $id("lotNo").value.trim(),
        p_supplier: $id("iqcChemSupplier").value.trim(),
        p_so_luong: qty,
        p_don_vi: $id("iqcChemLotUnit").value,
      });
      if (r.error) throw r.error;
      $id("iqcChemRegisterStatus").textContent = "Đã đăng ký LOT chưa kiểm.";
      chemistryRegisterId = crypto.randomUUID();
      resetForm();
      await loadDashboard();
      showPage("iqc");
    } catch (e) {
      $id("iqcChemRegisterStatus").textContent =
        "Chưa xác nhận được đăng ký: " + (e.message || e) + ". Giữ dữ liệu và thử lại.";
    } finally {
      chemistryRegisterBusy = false;
      $id("iqcChemRegister").disabled = false;
    }
  };
  async function loadChemistryHistory(lotId) {
    const target = chemistryHistory.querySelector("div");
    target.replaceChildren();
    if (!lotId) return;
    const q = await sbTaiHet(() =>
      sb.from("iqc_phan_tich_hoa_hoc_lich_su").select("*").eq("lot_id", lotId).order("id", { ascending: true }),
    );
    if (q.error) {
      target.textContent = "Không tải được lịch sử phân tích: " + q.error.message;
      return;
    }
    for (const h of q.data || []) {
      const line = document.createElement("p");
      const elements = (h.noi_dung?.nguyen_to || [])
        .map((x) => `${x.element}: ${x.value ?? "—"} ${x.unit || ""} (${x.result || "chưa kết luận"})`)
        .join(" · ");
      line.textContent = `${h.ngay_kiem || "—"} · ${h.inspector || "—"} · ${h.ket_qua || "Chưa kết luận"} · ${elements}`;
      const f = h.noi_dung?.file;
      if (f?.bucket && f?.path) {
        const b = document.createElement("button");
        b.type = "button";
        b.textContent = "Xem file";
        b.onclick = async () => {
          const r = await sb.storage.from(f.bucket).createSignedUrl(f.path, 60);
          if (r.error) alert(r.error.message);
          else window.open(r.data.signedUrl, "_blank", "noopener");
        };
        line.append(b);
      }
      target.append(line);
    }
    if (!target.childNodes.length)
      target.textContent = "Chưa có bản lưu lịch sử mới; kết quả hiện tại vẫn được giữ trong LOT.";
  }
  let lots = [],
    rounds = [],
    defects = [],
    plans = [],
    catalog = [],
    selectedLot = null,
    editRound = null,
    requestId = crypto.randomUUID(),
    saving = false,
    committedLot = null;
  let dirtyVisual = false,
    manualNg = false,
    editingLotDetails = false,
    metadataVersion = null,
    savingDetails = false;
  const access = MesAuth.getSession()
    .then(async (session) => {
      const id = session?.user?.id;
      if (!id) return {};
      const { data } = await sb.from("user_roles").select("role,chuc_danh").eq("user_id", id);
      return {
        id,
        manager: (data || []).some((x) =>
          [x.role, x.chuc_danh].some((role) => ["admin", "qc_manager", "giam_doc_sx"].includes(role)),
        ),
      };
    })
    .catch(() => ({}));
  let viewer = {};
  access.then((value) => {
    viewer = value;
    applyLotLock();
    renderHistory();
  });
  const timeFields = ["iqcMultiDate", "iqcMultiEndDate", "iqcMultiStart", "iqcMultiEnd", "iqcMultiPause"];
  const today = () => Time.day(Date.now());
  const timeValue = (id) => $id(id).value;
  function formTiming() {
    const date = timeValue("iqcMultiDate"),
      endDate = timeValue("iqcMultiEndDate") || date;
    const start = timeValue("iqcMultiStart"),
      end = timeValue("iqcMultiEnd");
    return {
      ngay_kiem: date,
      bat_dau_luc: date && start ? date + "T" + start + "+07:00" : "",
      ket_thuc_luc: endDate && end ? endDate + "T" + end + "+07:00" : "",
      phut_nghi: timeValue("iqcMultiPause"),
      so_nguoi_kiem: Number(timeValue("iqcMultiPeople")),
      nguoi_kiem_cung: timeValue("iqcMultiHelpers")
        .split(";")
        .map((x) => x.trim())
        .filter(Boolean),
    };
  }
  function refreshTime() {
    const f = formTiming(),
      seconds = Time.seconds(f.bat_dau_luc, f.ket_thuc_luc, f.phut_nghi);
    const checked = Number(timeValue("iqcMultiChecked"));
    $id("iqcMultiHours").textContent = Time.duration(seconds);
    $id("iqcMultiRate").textContent = checked > 0 ? Time.format(Time.rate(checked, seconds)) : "—";
    $id("iqcMultiHelpersField").hidden = f.so_nguoi_kiem < 2;
    $id("iqcMultiLaborRate").textContent =
      checked > 0 && seconds > 0 && f.so_nguoi_kiem > 0
        ? Time.format(Time.rate(checked, seconds * f.so_nguoi_kiem)) + " PCS/người/giờ"
        : "";
  }
  function resetStart(round = null) {
    const timing = round && Time.timing(round);
    const start = timing ? Time.input(timing.start) : "",
      end = timing ? Time.input(timing.end) : "";
    $id("iqcMultiDate").value = start.slice(0, 10) || (round ? "" : today());
    $id("iqcMultiEndDate").value = end.slice(0, 10) !== start.slice(0, 10) ? end.slice(0, 10) : "";
    $id("iqcMultiStart").value = start.slice(11);
    $id("iqcMultiEnd").value = end.slice(11);
    $id("iqcMultiPause").value = timing ? round.phut_nghi : 0;
    $id("iqcMultiPeople").value = timing ? round.so_nguoi_kiem : 1;
    $id("iqcMultiHelpers").value = (round?.nguoi_kiem_cung || []).join("; ");
    for (const id of timeFields) $id(id).readOnly = !!round && !viewer.manager;
    $id("iqcMultiLegacyTime").hidden = !round || !!timing;
    refreshTime();
  }
  form.addEventListener("input", (e) => {
    if (IqcChemicalEntry.isChemical()) return;
    if (!["iqcMultiDefectSearch", "iqcMultiLot", "iqcAqlLevel", "iqcAqlValue", "iqcAqlMode"].includes(e.target.id))
      dirtyVisual = true;
    if (timeFields.includes(e.target.id) || ["iqcMultiPeople", "iqcMultiChecked"].includes(e.target.id)) refreshTime();
  });
  const text = (tag, value) => {
    const n = document.createElement(tag);
    n.textContent = value;
    return n;
  };
  const input = (cls, type = "text") => {
    const n = document.createElement("input");
    n.className = cls;
    n.type = type;
    if (type === "number") {
      n.min = "0";
      n.step = "1";
    }
    return n;
  };
  function addOtherDefect(row = {}) {
    const div = document.createElement("div");
    div.className = "iqc-other-row";
    const name = input("name"),
      detail = input("detail"),
      qty = input("qty", "number"),
      del = text("button", "Xóa");
    name.placeholder = "Tên lỗi";
    detail.placeholder = "Chi tiết";
    qty.placeholder = "SL";
    qty.value = row.so_luong ?? "";
    name.value = row.ten_loi ?? "";
    detail.value = row.chi_tiet ?? "";
    del.type = "button";
    del.className = "button btn-secondary";
    del.onclick = () => {
      div.remove();
      dirtyVisual = true;
      refreshDefectFeedback();
    };
    div.append(name, detail, qty, del);
    $id("iqcMultiOtherRows").append(div);
    return div;
  }
  function catalogDefect(c, row = {}) {
    const div = document.createElement("div");
    div.className = "iqc-catalog-defect";
    div.dataset.catalog = "1";
    div.dataset.code = c.ma_loi || c.code || "";
    div.dataset.group = c.defect_group || "";
    const name = input("name"),
      detailButton = text("button", "Chi tiết"),
      qty = input("qty", "number"),
      detail = text("div", ""),
      detailInput = input("detail");
    const code = div.dataset.code,
      label = String(c.label || "").replace(
        new RegExp("^" + code.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + "\\s*[-–—:·]?\\s*", "i"),
        "",
      );
    div.dataset.label = label;
    name.readOnly = true;
    name.value = `${code ? code + " " : ""}${label}`;
    qty.value = row.so_luong ?? 0;
    detailInput.value = row.chi_tiet ?? "";
    detailInput.placeholder = "Chi tiết / vị trí";
    detail.className = "iqc-catalog-detail";
    detail.hidden = true;
    detail.append(detailInput);
    name.title = name.value;
    qty.setAttribute("aria-label", `Số lượng ${name.value}`);
    detailInput.setAttribute("aria-label", `Chi tiết ${name.value}`);
    detailButton.type = "button";
    detailButton.className = "button btn-secondary btn-small";
    detailButton.setAttribute("aria-expanded", "false");
    detailButton.onclick = () => {
      detail.hidden = !detail.hidden;
      detailButton.setAttribute("aria-expanded", String(!detail.hidden));
      if (!detail.hidden) detailInput.focus();
    };
    if (detailInput.value) {
      detail.hidden = false;
      detailButton.setAttribute("aria-expanded", "true");
    }
    div.append(name, detailButton, qty, detail);
    return div;
  }
  $id("iqcMultiAdd").onclick = () => addOtherDefect();
  function readDefects() {
    const known = [...$id("iqcMultiRows").querySelectorAll(".iqc-catalog-defect")]
      .map((row) => ({
        ma_loi: row.dataset.code || null,
        ten_loi: row.dataset.label,
        chi_tiet: row.querySelector(".detail").value.trim(),
        nhom_loi: row.dataset.group || null,
        so_luong: Number(row.querySelector(".qty").value),
      }))
      .filter((x) => x.so_luong !== 0 || x.chi_tiet);
    const others = [...$id("iqcMultiOtherRows").children]
      .map((row) => ({
        ma_loi: null,
        ten_loi: row.querySelector(".name").value.trim(),
        chi_tiet: row.querySelector(".detail").value.trim(),
        nhom_loi: "Lỗi khác",
        so_luong: Number(row.querySelector(".qty").value),
      }))
      .filter((x) => x.ten_loi || x.chi_tiet || x.so_luong);
    return [...known, ...others];
  }
  const countDefects = (rows) => rows.reduce((sum, d) => sum + Math.max(0, Number(d.so_luong) || 0), 0);
  function refreshDefectFeedback() {
    for (const row of $id("iqcMultiRows").querySelectorAll(".iqc-catalog-defect"))
      row.classList.toggle("has-ng", Number(row.querySelector(".qty").value) > 0);
    for (const row of $id("iqcMultiOtherRows").children)
      row.classList.toggle("has-ng", Number(row.querySelector(".qty").value) > 0);
    const defectsTotal = countDefects(readDefects()),
      lotQty = Number(selectedLot?.lotQty || $id("lotQty").value) || 0;
    const ngInput = $id("iqcMultiNg"),
      okInput = $id("iqcMultiOk");
    if (!manualNg) ngInput.value = String(defectsTotal);
    const thisChecked = Number($id("iqcMultiChecked").value) || 0,
      thisNg = Number(ngInput.value) || 0;
    const valid =
      thisChecked > 0 &&
      ngInput.value !== "" &&
      Number.isSafeInteger(thisChecked) &&
      Number.isSafeInteger(thisNg) &&
      thisNg >= 0 &&
      thisNg <= thisChecked;
    const thisOk = valid ? thisChecked - thisNg : 0;
    okInput.value = valid ? String(thisOk) : "";
    const notice = $id("iqcMultiNgNotice");
    const exceeds = thisChecked > 0 && thisNg > thisChecked;
    notice.hidden = !exceeds;
    notice.textContent = exceeds ? "Số NG vượt số đã kiểm. Nếu một PCS có nhiều lỗi, nhập số PCS NG thực tế." : "";
    $id("iqcMultiNgAuto").hidden = !manualNg;
    let checked = thisChecked,
      ok = thisOk,
      ng = thisNg;
    if (selectedLot) {
      const t = totals(selectedLot);
      if (t.checked != null) {
        checked += t.checked - Number(editRound?.so_kiem || 0);
        ok += t.ok - Number(editRound?.so_ok || 0);
        ng += t.ng - Number(editRound?.so_ng || 0);
      }
    }
    const remaining = Math.max(0, lotQty - checked),
      pct = (x) => (checked ? ((x / checked) * 100).toFixed(1) + "%" : "—");
    $id("iqcTotalChecked").textContent = checked;
    $id("iqcTotalRemaining").textContent = lotQty ? remaining : "—";
    $id("iqcTotalOk").textContent = ok;
    $id("iqcTotalNg").textContent = ng;
    $id("iqcTotalOkRate").textContent = pct(ok);
    $id("iqcTotalNgRate").textContent = pct(ng);
    $id("iqcTotalDefects").textContent = defectsTotal;
  }
  $id("iqcMultiRows").addEventListener("input", refreshDefectFeedback);
  $id("iqcMultiOtherRows").addEventListener("input", refreshDefectFeedback);
  for (const id of ["iqcMultiChecked", "lotQty"]) $id(id).addEventListener("input", refreshDefectFeedback);
  $id("iqcMultiNg").addEventListener("input", () => {
    manualNg = true;
    refreshDefectFeedback();
  });
  $id("iqcMultiNgAuto").onclick = () => {
    manualNg = false;
    dirtyVisual = true;
    refreshDefectFeedback();
  };
  function resetDefects(saved = []) {
    $id("iqcMultiRows").replaceChildren();
    $id("iqcMultiOtherRows").replaceChildren();
    const rest = [...saved],
      groups = new Map();
    for (const c of catalog) {
      const group = c.defect_group || "Khác";
      if (!groups.has(group)) {
        const box = document.createElement("section"),
          heading = text("h4", group);
        box.className = "iqc-defect-group";
        box.append(heading);
        groups.set(group, { box, heading, count: 0 });
        $id("iqcMultiRows").append(box);
      }
      const g = groups.get(group),
        code = c.ma_loi || c.code || "",
        i = rest.findIndex((x) => (x.ma_loi || "") === code || (x.ten_loi === c.label && (x.nhom_loi || "") === group)),
        previous = i >= 0 ? rest.splice(i, 1)[0] : {};
      g.box.append(catalogDefect(c, previous));
      g.count++;
    }
    for (const g of groups.values()) g.heading.textContent = `${g.heading.textContent} (${g.count})`;
    rest.forEach(addOtherDefect);
    filterDefects();
    refreshDefectFeedback();
  }
  function filterDefects() {
    const q = $id("iqcMultiDefectSearch").value.trim().toLocaleLowerCase("vi");
    for (const group of $id("iqcMultiRows").children) {
      let visible = 0;
      for (const row of group.querySelectorAll(".iqc-catalog-defect")) {
        const name = (row.dataset.code + " " + row.querySelector(".name").value).toLocaleLowerCase("vi");
        row.hidden = !!q && !name.includes(q);
        if (!row.hidden) visible++;
      }
      group.hidden = !visible;
    }
  }
  $id("iqcMultiDefectSearch").addEventListener("input", filterDefects);

  async function loadDefectCatalog() {
    const r = await sbTaiHet(() =>
      sb
        .from("quality_defect_catalog")
        .select("code,ma_loi,label,defect_group")
        .overlaps("processes", ["IQC", "OQC", "OQC_SON"])
        .eq("is_active", true)
        .order("sort_order")
        .order("label"),
    );
    if (r.error) throw r.error;
    const map = new Map();
    for (const x of r.data || []) {
      const label = String(x.label || "").trim();
      if (!label) continue;
      const key = (label + "|" + (x.defect_group || "")).toLocaleLowerCase("vi");
      if (!map.has(key)) map.set(key, { ...x, label });
    }
    catalog = [...map.values()].sort((a, b) =>
      String(a.ma_loi || a.code || "").localeCompare(String(b.ma_loi || b.code || ""), "vi", {
        numeric: true,
        sensitivity: "base",
      }),
    );
    $id("iqcMultiDefects").replaceChildren(...catalog.map((x) => new Option(x.label, x.label)));
    $id("iqcMultiCatalogStatus").textContent = catalog.length
      ? `Danh mục lỗi dùng chung OQC/IQC · ${catalog.length} mã`
      : "Chưa có lỗi trong danh mục dùng chung.";
    if (!$id("iqcMultiRows").children.length) resetDefects();
    else resetDefects(readDefects());
  }
  function totals(lot) {
    const list = rounds.filter((r) => String(r.lot_id) === String(lot.id));
    const legacy = Number(lot.okQty || 0) + Number(lot.ngQty || 0);
    const known =
      !list.length &&
      lot.inspectionType === "Kiểm tra 100%" &&
      Number.isSafeInteger(legacy) &&
      legacy > 0 &&
      legacy <= lot.lotQty;
    const unknown =
      !list.length &&
      !known &&
      (lot.status === "Đã kiểm tra" ||
        (lot.inspectionType === "Kiểm tra AQL" && !["Chưa lấy hàng", "Đang chờ kiểm"].includes(lot.status)) ||
        lot.okQty ||
        lot.ngQty ||
        (dashboard.defects || []).some((d) => String(d.lotId) === String(lot.id)));
    const data = known
      ? [{ id: "legacy", checked: legacy, ok: lot.okQty, ng: lot.ngQty }]
      : list.map((r) => ({ id: r.id, checked: r.so_kiem, ok: r.so_ok, ng: r.so_ng }));
    return IqcInspectionTotals.summarize(lot.lotQty, data, { legacyUnknown: unknown, paused: lot.multiPaused });
  }
  function lotRounds(lotId) {
    return rounds.filter((r) => String(r.lot_id) === String(lotId)).sort((a, b) => Number(a.id) - Number(b.id));
  }
  function lotTiming(lot, history = lotRounds(lot.id)) {
    const target = lot.inspectionType === "Kiểm tra AQL" ? Number(lot.multiPlan?.mau_yeu_cau) : Number(lot.lotQty);
    return Time.summarize(history, target);
  }
  function renderHistory() {
    const target = $id("iqcMultiHistory");
    target.replaceChildren();
    const history = selectedLot ? lotRounds(selectedLot.id) : [];
    const number = history.filter((r) => r.loai !== "so_du_cu").length;
    if (!editRound) $id("iqcMultiRoundMode").textContent = "Thêm lần kiểm " + (number + 1);
    if (!selectedLot) {
      $id("iqcMultiProgress").textContent = "LOT mới";
      $id("iqcLotStartedAt").textContent = "";
      refreshDefectFeedback();
      return;
    }
    const t = totals(selectedLot),
      time = lotTiming(selectedLot, history);
    $id("iqcLotStartedAt").textContent =
      (time.unknown ? "Bắt đầu đã xác nhận " : "Bắt đầu LOT ") +
      Time.stamp(time.start) +
      " · Hoàn thành " +
      Time.stamp(time.completed);
    const ratio = (value) => (t.checked ? Time.format((value / t.checked) * 100) + "%" : "—");
    const aggregates =
      t.checked === null
        ? "Chưa xác định số đã kiểm của LOT cũ."
        : "LOT " +
          t.total +
          " · " +
          number +
          " lần · Đã kiểm " +
          t.checked +
          " · Còn " +
          t.remaining +
          " · OK " +
          t.ok +
          " (" +
          ratio(t.ok) +
          ") · NG " +
          t.ng +
          " (" +
          ratio(t.ng) +
          ") · " +
          t.progress;
    $id("iqcMultiProgress").textContent = aggregates;
    refreshDefectFeedback();
    if (selectedLot.inspectionType === "Kiểm tra AQL") {
      const p = selectedLot.multiPlan;
      $id("iqcMultiProgress").textContent += p
        ? " · Mẫu " +
          p.mau_yeu_cau +
          " · Ac " +
          p.ac +
          " / Re " +
          p.re +
          " · " +
          (t.checked === Number(p.mau_yeu_cau)
            ? "Đủ mẫu"
            : t.checked > Number(p.mau_yeu_cau)
              ? "Vượt mẫu — cần đối soát"
              : "Chưa đủ mẫu")
        : " · Chưa có kế hoạch lấy mẫu";
    }
    target.append(text("h4", "Lịch sử lần kiểm"));
    target.append(
      text(
        "p",
        "Thực kiểm " +
          Time.duration(time.net) +
          " · Giờ công " +
          Time.duration(time.labor) +
          " · " +
          Time.format(time.rate) +
          " PCS/giờ · " +
          Time.format(time.laborRate) +
          " PCS/người/giờ" +
          (time.unknown ? " · " + time.unknown + " bản ghi chưa có thời gian thực tế xác nhận" : ""),
      ),
    );
    if (!history.length && t.checked) target.append(text("p", "LOT cũ chỉ có số tổng hợp, chưa có chi tiết từng lần."));
    const oldDefects = (dashboard.defects || []).filter((d) => String(d.lotId) === String(selectedLot.id));
    if (oldDefects.length)
      target.append(
        text(
          "p",
          "Lỗi lưu theo LOT trước đây: " + oldDefects.map((d) => d.defectName + " (" + d.defectQty + ")").join(", "),
        ),
      );
    if (!history.length) return;
    const wrap = document.createElement("div");
    wrap.className = "table-wrap iqc-history-table";
    const table = document.createElement("table");
    const head = table.createTHead().insertRow(),
      body = table.createTBody();
    for (const title of [
      "Lần kiểm",
      "Ngày kiểm",
      "Người kiểm",
      "Bắt đầu",
      "Kết thúc",
      "Nghỉ (phút)",
      "Thực kiểm",
      "SL kiểm",
      "OK",
      "NG",
      "PCS/giờ",
      "PCS/người/giờ",
      "Lũy kế",
      "Còn lại",
      "Tạo báo cáo",
      "Cập nhật",
      "Thao tác",
    ]) {
      const th = text("th", title);
      th.scope = "col";
      head.append(th);
    }
    let accumulated = 0,
      roundNo = 0;
    for (const r of history) {
      const tr = body.insertRow(),
        tt = Time.timing(r),
        legacy = r.loai === "so_du_cu";
      const label = legacy ? "Số dư cũ" : "Lần " + ++roundNo;
      accumulated += Number(r.so_kiem);
      const values = [
        label,
        tt?.day || "—",
        Time.people(r).join(", ") + (tt?.people > 1 ? " (" + tt.people + ")" : ""),
        Time.stamp(tt?.start),
        Time.stamp(tt?.end),
        tt ? r.phut_nghi : "—",
        Time.duration(tt?.net),
        r.so_kiem,
        r.so_ok,
        r.so_ng,
        Time.format(tt?.rate),
        Time.format(tt?.laborRate),
        accumulated,
        Math.max(0, t.total - accumulated),
        legacy ? "—" : Time.stamp(r.tao_luc),
        legacy ? "—" : Time.stamp(r.sua_luc),
      ];
      values.forEach((value) => {
        tr.insertCell().textContent = value;
      });
      const actions = tr.insertCell();
      if (canEditRound(r)) {
        const edit = text("button", "Sửa");
        edit.type = "button";
        edit.onclick = () => {
          if (dirtyVisual && !confirm("Bỏ dữ liệu đang nhập để sửa lần kiểm?")) return;
          openRound(r, label);
          $id("iqcMultiStatus").textContent = "Đang sửa " + label.toLowerCase();
        };
        actions.append(edit);
      }
      const details = defects.filter((d) => String(d.lan_kiem_id) === String(r.id));
      const view = document.createElement("details");
      view.append(text("summary", "Chi tiết"));
      if (!tt) view.append(text("p", "Chưa có thời gian thực tế xác nhận."));
      const list = document.createElement("ul");
      for (const d of details)
        list.append(text("li", [d.ma_loi, d.ten_loi, d.nhom_loi, d.chi_tiet, d.so_luong].filter(Boolean).join(" · ")));
      view.append(details.length ? list : text("p", "Chưa có chi tiết lỗi."));
      actions.append(view);
    }
    wrap.append(table);
    target.append(wrap);
  }
  function populateLots() {
    const current = $id("iqcMultiLot").value;
    $id("iqcMultiLot").replaceChildren(
      new Option("LOT mới", ""),
      ...lots.filter((l) => l.method !== "hoa_hoc").map((l) => new Option(`${l.lotNo} · ${l.productCode}`, l.id)),
    );
    if ([...$id("iqcMultiLot").options].some((o) => o.value === current)) $id("iqcMultiLot").value = current;
  }
  function lockLot(locked) {
    for (const id of ["receivedDate", "productCode", "productName", "lotNo", "lotQty"]) $id(id).readOnly = locked;
    for (const id of ["supplier", "iqcScope", "inspectionType"]) $id(id).disabled = locked;
  }
  function canEditRound(round) {
    return (
      round.loai !== "so_du_cu" &&
      !selectedLot?.archived &&
      (viewer.manager || (viewer.id && viewer.id === round.nguoi_tao))
    );
  }
  function applyLotLock() {
    if (IqcChemicalEntry.isChemical()) return;
    lockLot(!!selectedLot);
    const canEditDetails = editingLotDetails && viewer.manager && !selectedLot?.archived;
    if (canEditDetails) {
      $id("lotQty").readOnly = false;
      $id("supplier").disabled = false;
    }
    $id("location").disabled = !!selectedLot && !canEditDetails;
    $id("note").readOnly = !!selectedLot && !canEditDetails;
    const canOpenDefects =
      editingLotDetails && dashboard.defects.some((d) => String(d.lotId) === String(selectedLot?.id));
    $id("iqcSaveLotDetails").hidden = !canEditDetails;
    $id("iqcEditSavedDefects").hidden = !canOpenDefects;
    detailsActions.hidden = !canEditDetails && !canOpenDefects;
    $id("saveBtn").disabled = saving || !!committedLot || (editingLotDetails && !editRound);
  }
  $id("iqcEditSavedDefects").onclick = () => {
    const first = dashboard.defects.find((d) => String(d.lotId) === String(selectedLot?.id));
    if (first) editDefect(first.id);
  };
  function openRound(r, label) {
    editRound = r;
    resetStart(r);
    $id("inspector").value = r.nguoi_kiem;
    $id("iqcMultiChecked").value = r.so_kiem;
    $id("iqcMultiNg").value = r.so_ng;
    const saved = defects.filter((d) => String(d.lan_kiem_id) === String(r.id));
    manualNg = Number(r.so_ng) !== countDefects(saved);
    resetDefects(saved);
    requestId = crypto.randomUUID();
    dirtyVisual = false;
    refreshTime();
    $id("iqcMultiRoundMode").textContent = "Đang sửa " + label.toLowerCase();
    $id("saveBtn").textContent = "Cập nhật lần kiểm";
    applyLotLock();
  }
  $id("iqcSaveLotDetails").onclick = async () => {
    if (!editingLotDetails || !selectedLot || !viewer.manager || savingDetails || saving) return;
    const qty = Number($id("lotQty").value),
      status = $id("iqcLotDetailsStatus");
    if (!Number.isSafeInteger(qty) || qty < 1 || !$id("supplier").value) {
      status.textContent = "Nhập nhà cung cấp và số lượng LOT hợp lệ.";
      return;
    }
    const lotId = selectedLot.id;
    savingDetails = true;
    $id("iqcSaveLotDetails").disabled = true;
    try {
      const r = await sb.rpc("iqc_sua_thong_tin_lot", {
        p_id: lotId,
        p_updated_at: metadataVersion,
        p_lot: {
          lot_qty: qty,
          supplier: $id("supplier").value,
          note: $id("note").value,
          location: $id("location").value,
        },
      });
      if (r.error) throw r.error;
      metadataVersion = r.data.updated_at;
      status.textContent = "Đã cập nhật thông tin LOT.";
      try {
        await loadDashboard();
      } catch (e) {
        status.textContent = "Đã lưu thông tin LOT. Tải lại danh sách để xem số tổng hợp.";
      }
    } catch (e) {
      status.textContent = e.message || String(e);
    } finally {
      savingDetails = false;
      $id("iqcSaveLotDetails").disabled = false;
    }
  };
  const oldGet = IqcApi.getDashboardData.bind(IqcApi);
  IqcApi.getDashboardData = async () => {
    const [d, rr, dr, pr, cr] = await Promise.all([
      oldGet(),
      sbTaiHet(() => sb.from("iqc_lan_kiem").select("*").order("id")),
      sbTaiHet(() => sb.from("iqc_lan_kiem_loi").select("*").order("id")),
      sbTaiHet(() => sb.from("iqc_aql_ke_hoach").select("*").order("lot_id")),
      sbTaiHet(() => sb.from("iqc_aql_lua_chon").select("*").order("lot_id")),
    ]);
    if (rr.error || dr.error || pr.error || cr.error) throw rr.error || dr.error || pr.error || cr.error;
    lots = d.lots;
    rounds = rr.data || [];
    defects = dr.data || [];
    plans = pr.data || [];
    for (const lot of lots) {
      lot.multiChoice = (cr.data || []).find((c) => String(c.lot_id) === String(lot.id)) || null;
      if (lot.multiChoice) lot.aql = lot.multiChoice.aql;
      lot.multiPlan = plans.find((p) => String(p.lot_id) === String(lot.id)) || null;
      const related = rounds.filter((r) => String(r.lot_id) === String(lot.id));
      if (related.length) {
        const t = IqcInspectionTotals.summarize(
          lot.lotQty,
          related.map((r) => ({ id: r.id, checked: r.so_kiem, ok: r.so_ok, ng: r.so_ng })),
          { paused: lot.multiPaused },
        );
        const oldNg = related.some((r) => r.loai === "so_du_cu" && r.ket_luan_cu === "NG");
        Object.assign(lot, {
          multi: t,
          okQty: t.ok,
          ngQty: t.ng,
          status: t.progress === "Đã kiểm hết" ? "Đã kiểm tra" : "Đang kiểm tra",
          result: lot.multiConclusion || (oldNg ? "NG" : ""),
        });
      }
    }
    populateLots();
    if (selectedLot) {
      selectedLot = lots.find((x) => String(x.id) === String(selectedLot.id)) || selectedLot;
      renderHistory();
    }
    return d;
  };
  async function continueLot(id) {
    const lot = lots.find((l) => String(l.id) === String(id));
    if (!lot || lot.method === "hoa_hoc") return;
    const opened = await editLot(id, "continue");
    if (opened === false) {
      $id("iqcMultiLot").value = selectedLot ? String(selectedLot.id) : "";
      return false;
    }
    const last = rounds
      .filter((r) => String(r.lot_id) === String(id) && r.loai !== "so_du_cu")
      .sort((a, b) => Number(b.id) - Number(a.id))[0];
    if (last?.nguoi_kiem) $id("inspector").value = last.nguoi_kiem;
    $id("iqcMultiDate").value = today();
    for (const id of ["iqcMultiChecked", "iqcMultiOk", "iqcMultiNg"]) $id(id).value = "";
    requestId = crypto.randomUUID();
    renderHistory();
    $id("formSection").scrollIntoView({ behavior: "smooth" });
  }
  const previousEdit = editLot;
  editLot = async (id, mode = "edit") => {
    if (savingDetails) return false;
    if (
      !saving &&
      !IqcChemicalEntry.isChemical() &&
      dirtyVisual &&
      !confirm("Đổi LOT sẽ bỏ dữ liệu chưa lưu. Tiếp tục?")
    )
      return false;
    if (!IqcChemicalEntry.isChemical()) lockLot(false);
    const fresh = await previousEdit(id);
    if (!fresh) return false;
    const lot = { ...lots.find((l) => String(l.id) === String(id)), ...fresh };
    editingLotDetails = mode === "edit" && lot.method !== "hoa_hoc";
    metadataVersion = fresh.updatedAt;
    $id("iqcLotDetailsStatus").textContent = "";
    if (lot.method !== "hoa_hoc") {
      selectedLot = lot;
      editRound = null;
      manualNg = false;
      resetStart();
      requestId = crypto.randomUUID();
      $id("iqcMultiLot").value = String(id);
      $id("iqcMultiChecked").value = "";
      resetDefects();
      applyLotLock();
      renderHistory();
      if (editingLotDetails) {
        const history = rounds
          .filter((r) => String(r.lot_id) === String(id) && r.loai !== "so_du_cu")
          .sort((a, b) => Number(a.id) - Number(b.id));
        const last = history.filter(canEditRound).at(-1);
        if (last) openRound(last, "Lần " + (history.indexOf(last) + 1));
        else $id("iqcMultiRoundMode").textContent = "Chưa có lần kiểm có thể chỉnh sửa";
      }
    } else {
      selectedLot = null;
      detailsActions.hidden = true;
      chemistryRegister.hidden = true;
      $id("location").disabled = false;
      $id("note").readOnly = false;
      $id("saveBtn").disabled = false;
      await loadChemistryHistory(id);
    }
    dirtyVisual = false;
    return true;
  };
  window.addEventListener("iqc-catalog-refreshed", () => {
    if (IqcChemicalEntry.isChemical() && editingId) loadChemistryHistory(editingId).catch(console.error);
  });
  $id("iqcMultiLot").onchange = async (e) => {
    if (e.target.value) await continueLot(e.target.value);
    else {
      if (dirtyVisual && !confirm("Bỏ dữ liệu chưa lưu để nhập LOT mới?")) {
        e.target.value = selectedLot ? String(selectedLot.id) : "";
        return;
      }
      resetForm();
      selectedLot = null;
      renderHistory();
    }
  };
  async function reloadSaved() {
    const d = await IqcApi.getDashboardData();
    renderDashboard(d);
    const opened = editingLotDetails ? await editLot(committedLot) : await continueLot(committedLot);
    if (opened === false) throw Error("Không mở được LOT đã lưu");
    committedLot = null;
    $id("iqcMultiRetry").hidden = true;
    applyLotLock();
  }
  $id("iqcMultiRetry").onclick = async () => {
    try {
      await reloadSaved();
    } catch (e) {
      $id("iqcMultiStatus").textContent = "Đã lưu; chưa tải lại được LOT: " + (e.message || e);
    }
  };
  form.addEventListener("reset", (e) => {
    if (e.defaultPrevented) return;
    selectedLot = null;
    editRound = null;
    editingLotDetails = false;
    metadataVersion = null;
    dirtyVisual = false;
    manualNg = false;
    applyLotLock();
    resetStart();
    chemistryRegister.hidden = false;
    requestId = crypto.randomUUID();
    chemistryRegisterId = crypto.randomUUID();
    queueMicrotask(() => {
      resetDefects();
      resetStart();
      if (!$id("inspectionType").value) {
        $id("inspectionType").value = "Kiểm tra 100%";
        $id("inspectionType").dispatchEvent(new Event("change"));
      }
      renderHistory();
    });
  });
  resetStart();
  renderHistory();
  loadDefectCatalog().catch((e) => {
    $id("iqcMultiCatalogStatus").textContent = "Không tải được danh mục lỗi IQC: " + (e.message || e);
  });
  form.addEventListener(
    "submit",
    async (e) => {
      if (IqcChemicalEntry.isChemical()) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      if (saving || savingDetails || committedLot || (editingLotDetails && !editRound)) return;
      saving = true;
      $id("saveBtn").disabled = true;
      try {
        refreshDefectFeedback();
        const raw = { checked: $id("iqcMultiChecked").value, ok: $id("iqcMultiOk").value, ng: $id("iqcMultiNg").value },
          rows = readDefects();
        const f = formTiming();
        const hasTime = !!(timeValue("iqcMultiStart") || timeValue("iqcMultiEnd") || timeValue("iqcMultiEndDate"));
        const createOnly =
          !selectedLot && !editRound && !raw.checked && !Number(raw.ok) && !Number(raw.ng) && !rows.length && !hasTime;
        const amount = createOnly ? null : IqcInspectionTotals.inspection(raw);
        if (rows.some((r) => !r.ten_loi || !Number.isSafeInteger(r.so_luong) || r.so_luong < 1))
          throw Error("Nhập tên và số lượng cho từng lỗi.");
        const inspector = $id("inspector").value.trim();
        if (!createOnly && !inspector) throw Error("Nhập người kiểm.");
        const people = inspector ? await Qc02Data.employees() : [];
        const person = people.find((p) => p.code + "_" + p.name === inspector);
        if (inspector && !person && inspector !== editRound?.nguoi_kiem)
          throw Error("Chọn người kiểm từ danh mục nhân sự.");
        let timing = {},
          reason = null;
        const previousTime = editRound && Time.timing(editRound);
        if (!createOnly && (!editRound || previousTime || hasTime)) {
          if (!f.bat_dau_luc || !f.ket_thuc_luc) throw Error("Nhập ngày kiểm, giờ bắt đầu và giờ kết thúc thực tế.");
          if (
            Time.seconds(f.bat_dau_luc, f.ket_thuc_luc, f.phut_nghi) === null ||
            Date.parse(f.ket_thuc_luc) > Date.now()
          )
            throw Error("Kiểm tra lại thứ tự ngày giờ và số phút nghỉ.");
          if (
            !Number.isSafeInteger(f.so_nguoi_kiem) ||
            f.so_nguoi_kiem < 1 ||
            f.nguoi_kiem_cung.length >= f.so_nguoi_kiem
          )
            throw Error("Kiểm tra số người và danh sách người kiểm cùng.");
          if (
            f.nguoi_kiem_cung.some(
              (name) =>
                !people.some((p) => p.code + "_" + p.name === name) &&
                !(editRound?.nguoi_kiem_cung || []).includes(name),
            )
          )
            throw Error("Nhập người kiểm cùng theo mã và tên trong danh mục (MãNV_Tên).");
          const timeChanged =
            editRound &&
            (!previousTime ||
              Date.parse(f.bat_dau_luc) !== Date.parse(previousTime.start) ||
              Date.parse(f.ket_thuc_luc) !== Date.parse(previousTime.end) ||
              Number(f.phut_nghi) !== Number(editRound.phut_nghi));
          if (timeChanged) {
            if (!viewer.manager) throw Error("Chỉ quản lý QC được sửa thời gian đã lưu.");
            reason = prompt("Lý do sửa thời gian:");
            if (reason === null) return;
            if (!reason.trim()) throw Error("Nhập lý do sửa thời gian.");
          }
          timing = { ...f, phut_nghi: Number(f.phut_nghi), ...(reason ? { ly_do_thoi_gian: reason } : {}) };
        }
        const lan = createOnly
          ? null
          : {
              nguoi_kiem: inspector,
              so_kiem: amount.checked,
              so_ok: amount.ok,
              so_ng: amount.ng,
              loi: rows,
              ...timing,
            };
        let result;
        if (editRound)
          result = await sb.rpc("iqc_sua_lan_kiem_thuc_te", {
            p_id: editRound.id,
            p_lan: lan,
            p_sua_luc: editRound.sua_luc,
            p_request_id: requestId,
          });
        else {
          let lot = null;
          if (!selectedLot) {
            await IqcMaterialCatalog.load(true);
            const product = IqcMaterialCatalog.resolve($id("productCode").value);
            if (!product) throw Error("Chọn mã sản phẩm hoặc NVL trong danh mục.");
            if (product.kind === "nvl" && ["nhom", "kem"].includes(product.group))
              throw Error("NVL này cần kiểm hóa học.");
            lot = {
              supplier: $id("supplier").value,
              product_code: product.code,
              product_name: product.name,
              lot_no: $id("lotNo").value,
              lot_qty: Number($id("lotQty").value),
              pham_vi: $id("iqcScope").value,
              doi_tuong: product.kind,
              ma_nvl: product.kind === "nvl" ? product.code : null,
              inspection_type: $id("inspectionType").value || "Kiểm tra 100%",
              aql: $id("aql").value,
              sample_qty: Number($id("sampleQty").value) || null,
              inspector,
              nguoi_kiem_id: person?.code || null,
              nguoi_kiem_ten: person?.name || null,
            };
          }
          result = await sb.rpc("iqc_luu_lan_kiem_thuc_te", {
            p_lot_id: selectedLot?.id || null,
            p_lot: lot,
            p_lan: lan,
            p_request_id: requestId,
          });
        }
        if (result.error?.code === "PGRST202") throw Error("Cơ sở dữ liệu chưa có API thời gian thực kiểm IQC.");
        if (result.error) throw result.error;
        requestId = crypto.randomUUID();
        editRound = null;
        dirtyVisual = false;
        committedLot = result.data.lot_id;
        $id("iqcMultiStatus").textContent = "Đã lưu lần kiểm.";
        try {
          await reloadSaved();
        } catch (err) {
          $id("iqcMultiRetry").hidden = false;
          $id("iqcMultiStatus").textContent = "Đã lưu; chưa tải lại được LOT: " + (err.message || err);
        }
      } catch (err) {
        $id("iqcMultiStatus").textContent =
          "Chưa xác nhận được lần lưu: " + (err.message || err) + ". Giữ dữ liệu và thử lại.";
      } finally {
        saving = false;
        applyLotLock();
      }
    },
    true,
  );
  window.IqcMultiEntry = {
    continueLot,
    totals,
    lotTiming,
    hasUnsaved: () => !IqcChemicalEntry.isChemical() && dirtyVisual,
    getData: () => ({ lots, rounds, defects, plans }),
  };
})();
