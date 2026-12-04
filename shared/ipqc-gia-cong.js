/* Machining IPQC: shared versioned standards, server judgement, snapshot dashboards. */
const IpqcGiaCong = (() => {
  const legacy = new URLSearchParams(location.search);
  if (legacy.has("standard")) {
    const target = new URL("qc-manager.html", location.href);
    target.search = new URLSearchParams({
      tab: "tieuchuan",
      cd: "gia_cong",
      type: "btk",
      ma: legacy.get("standard"),
      version: legacy.get("version") || "",
    });
    location.replace(target.href);
    return {};
  }
  const $ = (id) => document.getElementById(id),
    S = IpqcSpc,
    E = S.esc;
  const today = () => new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Ho_Chi_Minh" }).format(new Date());
  const stamp = (value) =>
    value
      ? new Date(value).toLocaleString("vi-VN", { timeZone: "Asia/Ho_Chi_Minh", hour12: false })
      : "Chưa ghi nhận";
  const inspectionDay = (row) =>
    row.ngay_kiem ||
    new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Ho_Chi_Minh" }).format(new Date(row.thoi_diem));
  const dayLabel = (value) => (value ? value.split("-").reverse().join("/") : "—");
  let products = [],
    machines = [],
    rights = {};
  let measureSerial = 0,
    measureRows = [],
    measureStandard = null,
    measureEntry = null,
    measureImport = null,
    measureSaving = false,
    measureLoading = false,
    measureDay = "",
    measureRequest = null,
    results = [],
    sessionResults = [],
    sessionDefects = new Map(),
    rowLimit = 100,
    dashboardSerial = 0;
  function notify(text, error = false) { if (window.mesBaoLoi && (error)) mesBaoLoi(text); /* T391 */
    $("gcMessage").textContent = text;
    $("gcMessage").className = "notice " + (error ? "bad" : "good");
    $("gcErrorDetails").hidden = true;
  }
  function fail(error) {
    console.error(error);
    notify(
      error.code === "P0001"
        ? error.message
        : error.code === "42501"
          ? "Bạn chưa có quyền thực hiện thao tác này. Liên hệ quản lý QC."
          : "Chưa thực hiện được. Xem chi tiết lỗi.",
      true,
    );
    $("gcErrorDetails").hidden = false;
    $("gcErrorDetails").querySelector("pre").textContent = [
      error.code,
      error.message,
      error.details,
      error.hint,
    ]
      .filter(Boolean)
      .join("\n");
  }
  async function rpc(name, args) {
    const r = await sb.rpc(name, args);
    if (r.error) throw r.error;
    if (r.data?.ok === false) throw Object.assign(Error(r.data.error), { code: "P0001" });
    return r.data;
  }
  function table(target, headers, data) {
    if (!data.length) {
      target.innerHTML = '<p class="muted">Chưa có dữ liệu</p>';
      return;
    }
    target.innerHTML =
      "<table><thead><tr>" +
      headers.map((h) => "<th>" + E(h) + "</th>").join("") +
      "</tr></thead><tbody>" +
      data.map((row) => "<tr>" + row.map((v) => "<td>" + E(v ?? "") + "</td>").join("") + "</tr>").join("") +
      "</tbody></table>";
  }
  function numeric(value) {
    return value === "" || value == null ? null : Number(String(value).replace(",", "."));
  }
  function bounds(row) {
    return IpqcGcStandard.numericBounds(row);
  }
  function changeTab(tab) {
    const panel = tab === "manual" ? "measure" : tab;
    document.querySelectorAll("[data-panel]").forEach((p) => (p.hidden = p.dataset.panel !== panel));
    document.querySelectorAll("[data-tab]").forEach((b) => b.classList.toggle("active", b.dataset.tab === tab));
    activeTab = tab;
    $("gcQueue").hidden = tab !== "measure" || !!session;
    $("gcMeasureForm").hidden = !(tab === "manual" || (tab === "measure" && session));
    if (tab === "dashboard") loadDashboard().catch(fail);
    if (tab === "measure" && !session) loadQueue();
  }
  const stepOf = (b) => String(b?.buoc_gia_cong || "").trim();
  const identity = ["gcMeasureProduct", "gcInspectionDate", "gcMachine", "gcShift", "gcMeasureStep"];
  const canWrite = () => ["admin", "qc_manager", "giam_doc_sx", "ipqc"].includes(rights.role) || rights.pheDuyet;
  const M = IpqcMachiningMonitor;
  let session = null, stationResolution = null, files = [], queueSerial = 0, switching = false, defectRows = [];
  let activeTab = "measure", queueRows = [], queueFilter = "", restoring = false;
  const draftFiles = new Map(), selectedOperations = new Map();
  const pendingLabels = { late:"Quá hạn", due:"Đến hạn", soon:"Sắp đến hạn", doing:"Đang kiểm tra", checked:"Đã kiểm tra", wait:"Chưa đến hạn", stop:"Máy dừng" };
  const checkLabels = { dinh_ky:"Định kỳ", sau_su_co:"Sau sự cố", sau_thay_doi:"Sau thay đổi / gá đặt", do:"Đo kích thước" };
  const groupLabels = ["Bề mặt","Dấu gia công","Bavia và cạnh","Công đoạn","Ren và lỗ","Khuyết tật vật liệu","Hình dạng","Vệ sinh"];
  const labelFor = (mark) => mark === "CANH_BAO" ? "Cảnh báo" : mark;
  const historyUrl = "qc-manager.html?tab=tracuu&bp=gia_cong";
  const showClock = (value) => value ? new Date(value).toLocaleTimeString("vi-VN", {
    timeZone:"Asia/Ho_Chi_Minh",hour:"2-digit",minute:"2-digit",hour12:false,
  }) : "—";
  const duration = (ms) => [Math.floor(ms / 3600000),Math.floor(ms / 60000) % 60, Math.floor(ms / 1000) % 60]
    .map((n) => String(n).padStart(2,"0")).join(":");
  function sessionClock() {
    const now = Date.now();
    if (session) $("gcSessionClock").textContent = duration(Math.max(0,now-Date.parse(session.started_at)));
    for (const cell of $("gcActive").querySelectorAll("[data-check-time]")) {
      const diff = Date.parse(cell.dataset.checkTime) - now;
      cell.textContent = (cell.dataset.started ? "Đã kiểm " : diff < 0 ? "Đã chờ " : "Còn ") + duration(Math.abs(diff));
    }
  }
  function renderQueue() {
    const phrase = $("gcQueueSearch").value.trim().toLocaleLowerCase("vi");
    const rows = queueRows.map(r => M.pending(r)).sort((a,b) => Object.keys(pendingLabels).indexOf(a.st) - Object.keys(pendingLabels).indexOf(b.st) ||
      Date.parse(a.due_at) - Date.parse(b.due_at));
    const filters = [["","Tất cả"], ...Object.entries(pendingLabels)].filter(([key]) => !key || rows.some(r => r.st === key));
    if (!filters.some(([key]) => key === queueFilter)) queueFilter = "";
    $("gcQueueFilters").innerHTML = filters.map(([key,label]) => '<button type="button" data-filter="' + key + '" aria-pressed="' +
      (key === queueFilter) + '">' + label + ' ' + (key ? rows.filter(r => r.st === key).length : rows.length) + '</button>').join("");
    const filtered = rows.filter(r => (!queueFilter || r.st === queueFilter) && [r.ma_may,r.ma_sp]
      .join(" ").toLocaleLowerCase("vi").includes(phrase));
    $("gcActive").innerHTML = filtered.map((r,index) => {
      const beforeClose = Date.parse(r.due_at) < Date.parse(r.deadline_at) || r.started_at;
      const modelName = products.find(p => p.ma_sp === r.ma_sp)?.ten_sp;
      const operation = r.buoc == null ? "Chưa xác định OP" : M.operation(r.buoc);
      return '<article class="gc-card" data-state="' + r.st + '" data-station="' + index + '">' +
        '<div class="gc-card-top"><strong>' + E(r.ma_may) + '</strong><div class="gc-card-pills">' +
        '<span class="gc-card-tag">' + E(checkLabels[r.loai_kiem]) + '</span><span class="gc-card-state">' + pendingLabels[r.st] + '</span></div></div>' +
        '<div class="gc-card-facts"><span><b>' + E(r.ma_sp) + '</b>' + (modelName && modelName !== r.ma_sp ? ' · ' + E(modelName) : '') +
        '</span><span>' + E(r.ten_loai_may || "Gia công") + ' · <b>' + E(operation) + '</b></span><span>' + E(r.ca) + '</span></div>' +
        '<div class="gc-card-pills"><span class="gc-card-tag">' + E(M.byProcess[r.trang_thai] || "") + '</span>' +
        (r.ngoai_ke_hoach ? '<span class="gc-card-tag gc-outside-plan">Ngoài kế hoạch</span>' : '') + '</div>' +
        '<div class="gc-card-times"><span><small>Kiểm gần nhất</small><b>' + E(r.last_at ? stamp(r.last_at) + ' · ' + labelFor(r.last_result) : "Chưa ghi nhận trong ca") +
        '</b></span><span><small>Hạn kiểm</small><b>' + E(beforeClose ? showClock(r.due_at) : "Sau khi kết ca") + '</b></span></div>' +
        '<div class="gc-card-clock"><span class="gc-card-time">' + (r.st === "stop" ? 'Đang dừng' :
          beforeClose ? '<span data-check-time="' + E(r.started_at || r.due_at) + '"' +
          (r.started_at ? ' data-started="1"' : '') + '></span>' : 'Ca kết thúc trước hạn') + '</span>' +
        (r.nguoi_kiem ? '<span>' + E(r.nguoi_kiem) + '</span>' : '') + '</div><div class="gc-card-actions"></div></article>';
    }).join("");
    if (!filtered.length) $("gcActive").textContent = rows.length ? "Không tìm thấy máy theo bộ lọc." : "Chưa có máy Gia công mở trạm trong ca hiện tại.";
    for (const card of $("gcActive").querySelectorAll("[data-station]")) {
      const r = filtered[Number(card.dataset.station)];
      const actions = card.querySelector(".gc-card-actions");
      const entry = document.createElement("select");
      if (canWrite() && (r.cua_toi || (!r.session_id && r.st !== "stop"))) {
        if (!r.session_id && r.buoc == null && r.op_options?.length) {
          entry.setAttribute("aria-label","Công đoạn " + r.ma_may);
          entry.add(new Option("Chọn công đoạn",""));
          for (const op of r.op_options) entry.add(new Option(M.operation(op),op));
          const key = r.id_tram + "|" + r.ma_sp;
          const selected = selectedOperations.get(key);
          if (r.op_options.includes(Number(selected))) entry.value = selected;
          entry.onchange = () => selectedOperations.set(key,entry.value);
          actions.append(entry);
        }
        const begin = (kind,label,primary) => {
          const button = document.createElement("button");
          button.type = "button";
          button.classList.toggle("primary",primary);
          button.textContent = label;
          button.onclick = () => {
            if (entry.isConnected && !entry.value) { entry.focus(); return notify("Chọn công đoạn của " + r.ma_may + ".",true); }
            switchSession(() => r.session_id || rpc("ipqc_gc_start",{
              p_tram:r.id_tram,p_model:r.ma_sp,p_operation:r.buoc ?? (entry.value ? Number(entry.value) : null),p_due:r.due_at,p_kind:kind,
            }),button);
          };
          actions.append(button);
        };
        begin(r.loai_kiem,r.session_id ? "Tiếp tục" : "Bắt đầu kiểm",true);
        if (!r.session_id && r.loai_kiem === "dinh_ky") begin("sau_thay_doi","Kiểm sau thay đổi",false);
      }
      for (const [label, url] of [
        ...(r.last_id ? [["Xem kết quả", historyUrl + "&lan_gc=" + encodeURIComponent(r.last_id)]] : []),
        ["Lịch sử", historyUrl + "&may=" + encodeURIComponent(r.ma_may)],
      ]) {
        const link = document.createElement("a");
        link.textContent = label;
        link.href = url;
        actions.append(link);
      }
    }
    sessionClock();
  }
  async function loadQueue() {
    if (activeTab !== "measure" || session) return;
    const serial = ++queueSerial;
    try {
      const [stations, active] = await Promise.all([M.due(), canWrite() ? rpc("ipqc_gc_open_sessions") : []]);
      if (serial !== queueSerial) return;
      queueRows = stations || [];
      renderQueue();
      const resumed = (active || []).filter((row) => !queueRows.some((r) => r.session_id === row.id));
      $("gcResume").hidden = !resumed.length;
      $("gcResume").replaceChildren(...resumed.map((row) => {
        const button = document.createElement("button");
        button.type = "button";
        button.textContent = "Tiếp tục " + row.ma_may + " · " + row.ma_sp;
        button.onclick = () => switchSession(() => row.id,button);
        return button;
      }));
    } catch (error) {
      if (serial === queueSerial) $("gcActive").textContent = "Không tải được danh sách máy: " + error.message;
    }
  }
  const draftFields = ["gcAppearance","gcVisualQty","gcNgPcs","gcInspectionNote","gcShots"];
  const draftKey = () => "ipqc-gia-cong:" + rights.uid + ":" + session.id;
  const selectedDefects = () => [...$("gcDefects").querySelectorAll(":checked")].map(input => input.value);
  function saveDraft() {
    if (!session || restoring || measureSaving) return;
    try {
      sessionStorage.setItem(draftKey(),JSON.stringify({
        fields:Object.fromEntries(draftFields.map(id => [id,$(id).value])), codes:selectedDefects(),
        version:measureStandard?.id, readings:measureEntry?.draft(),
      }));
    } catch { /* Session storage may be disabled on a shared terminal. */ }
  }
  function restoreDraft() {
    try {
      const draft = JSON.parse(sessionStorage.getItem(draftKey()) || "null");
      if (!draft) return;
      const saved = Array.isArray(draft.fields) ? Object.fromEntries(["gcAppearance","gcVisualQty","gcNgPcs","legacyCondition","gcInspectionNote"].map((id,i) => [id,draft.fields[i]])) : draft.fields;
      draftFields.forEach(id => { $(id).value = saved[id] ?? (id === "gcShots" ? "1" : ""); });
      for (const input of $("gcDefects").querySelectorAll("input")) input.checked = draft.codes.includes(input.value);
      if (draft.readings && draft.version === measureStandard?.id) measureEntry?.restoreDraft(draft.readings);
    } catch { /* Ignore obsolete drafts without affecting the saved inspection. */ }
  }
  async function switchSession(getId, button) {
    if (measureSaving || switching) return;
    switching = true;
    button.disabled = true;
    try {
      const id = await getId();
      if (session?.id === id) return;
      const [next, catalog, standard] = await Promise.all([
        M.checked(sb.from("ipqc_gc_inspection").select("id,ma_may,ma_sp,ca,ngay_kiem,buoc,started_at,loai_kiem,id_su_co_nguon").eq("id", id).single()),
        defectRows.length ? defectRows : M.defects(),
        rpc("ipqc_gc_session_standard", { p_id: id }),
      ]);
      defectRows = catalog;
      session = next;
      stationResolution = standard.status;
      restoring = true;
      $("gcMeasureProduct").value = session.ma_sp;
      $("gcInspectionDate").value = session.ngay_kiem;
      $("gcMachine").value = session.ma_may;
      $("gcShift").value = session.ca;
      setSessionMode();
      await loadMeasureStandard(true,standard);
      restoreDraft();
      changeTab("measure");
      $("gcMeasureForm").scrollIntoView({block:"start"});
      if (session.id_su_co_nguon) {
        const info = queueRows.find(r => r.incident_id === session.id_su_co_nguon);
        const box = $("gcSourceIncident");
        box.hidden = false;
        box.textContent = "Kiểm sau sự cố #" + session.id_su_co_nguon + (info?.incident_report ? " · " + info.incident_report : "");
      }
    } catch (error) {
      fail(error);
    } finally {
      switching = restoring = false;
      button.disabled = false;
      updateVisual();
    }
  }
  function setSessionMode() {
    const active = !!session;
    $("gcMeasureTitle").textContent = active ? session.ma_may + " · " + session.ma_sp : "Đo kích thước ngoài hàng đợi";
    $("gcSessionMeta").textContent = active ? [checkLabels[session.loai_kiem],M.operation(session.buoc),session.ca,dayLabel(session.ngay_kiem)].join(" · ") : "";
    for (const id of ["gcVisual","gcSessionInfo","gcAssessment"]) $(id).hidden = !active;
    $("gcSourceIncident").hidden = true;
    $("gcEntryFields").hidden = active;
    $("gcSaveMeasure").hidden = active;
    for (const id of identity) $(id).disabled = active;
    for (const id of draftFields) $(id).value = id === "gcShots" ? "1" : "";
    const groups = new Map();
    for (const row of defectRows) {
      if (!groups.has(row.nhom)) groups.set(row.nhom, []);
      groups.get(row.nhom).push(row);
    }
    $("gcDefects").innerHTML = [...groups].map(([group, rows]) => '<fieldset><legend>' + E(groupLabels[group-1] || group) + '</legend>' +
      rows.map((r) => '<label class="checkline"><input type="checkbox" value="' + E(r.code) + '"> ' + E(r.ten) + '</label>').join("") +
      '</fieldset>').join("");
    files = active ? draftFiles.get(session.id) || [] : [];
    renderEvidence();
    sessionClock();
  }
  function updateVisual() {
    if (!session) return;
    const dimensional = measureEntry?.status();
    const dimensions = stationResolution === "none" ? "Không áp dụng" : dimensional?.hasNg ? "NG" : dimensional?.complete ? "OK" : "Chưa đủ";
    const appearance = $("gcAppearance").value;
    const ng = appearance === "NG";
    const codes = selectedDefects();
    const shots = Number($("gcShots").value);
    const count = $("gcVisualQty").value === "" ? null : Number($("gcVisualQty").value);
    const ngCount = Number($("gcNgPcs").value);
    $("gcPcsField").hidden = $("gcNgPcs").disabled = !ng;
    const checks = [[stationResolution !== "none" && !dimensional?.complete,"nhập đủ kết quả kích thước"],
      [!appearance,"xác nhận ngoại quan"],[!Number.isInteger(shots) || shots<=0,"nhập số shot kiểm"],
      [count !== null && (!Number.isInteger(count) || count<=0),"nhập PCS kiểm thực tế hợp lệ"],
      [ng && (!codes.length || !Number.isInteger(ngCount) || ngCount<=0 || (count !== null && ngCount>count)),"chọn lỗi và nhập PCS NG hợp lệ"],
      [!ng && codes.length>0,"xác nhận ngoại quan NG hoặc bỏ lỗi đã chọn"],
      [!files.length,"thêm ảnh minh chứng"]];
    const failed = dimensions === "NG" || ng;
    checks.push([failed && $("gcInspectionNote").value.trim().length < 3,"ghi lý do NG hoặc cảnh báo"]);
    const remaining = checks.filter(([missing]) => missing).map(([, label]) => label);
    $("gcAssessmentStatus").innerHTML = [["Kích thước",dimensions],["Ngoại quan",appearance || "Chưa kiểm"],
      ["Kết luận",failed ? "NG" : remaining.length ? "Chưa đủ" : "OK"]]
      .map(([label,mark]) => '<span class="gc-verdict" data-mark="' + E(mark) + '">' + label + ' · ' + E(mark) + '</span>').join("");
    $("gcAssessmentHelp").textContent = remaining.length ? "Cần " + remaining.join(", ") + "." : "";
    for (const button of $("gcAssessment").querySelectorAll("button")) {
      const chosen = button.dataset.decision;
      button.disabled = switching || measureSaving || measureLoading || remaining.length>0 ||
        (chosen === "OK" && failed) || (["NG","CANH_BAO"].includes(chosen) && !failed);
    }
    return {failed,complete:!remaining.length};
  }
  function renderEvidence() {
    $("gcEvidence").replaceChildren(...files.map((file, index) => {
      const item = document.createElement("span");
      item.className = "gc-evidence-item";
      const image = document.createElement("img");
      image.src = file.url;
      image.alt = file.file.name;
      const preview = document.createElement("a");
      preview.href = file.url;
      preview.target = "_blank";
      preview.rel = "noopener";
      preview.setAttribute("aria-label", "Xem ảnh " + (index + 1));
      preview.append(image);
      const remove = document.createElement("button");
      remove.type = "button";
      remove.textContent = "Bỏ ảnh";
      remove.onclick = () => {
        if (measureSaving) return;
        URL.revokeObjectURL(file.url);
        files.splice(index, 1);
        renderEvidence();
        updateVisual();
      };
      item.append(preview, remove);
      return item;
    }));
  }
  async function uploadEvidence() {
    for (const entry of files) {
      if (entry.uploaded) continue;
      await M.checked(sb.storage.from(M.bucket).upload(entry.path, entry.file, { contentType: entry.file.type }));
      entry.uploaded = true;
    }
    return files.map((entry) => entry.path);
  }
  async function resetSession(completed = false, tab = "measure") {
    if (session) {
      if (completed) {
        try { sessionStorage.removeItem(draftKey()); } catch { /* storage unavailable */ }
        draftFiles.delete(session.id);
        for (const file of files) URL.revokeObjectURL(file.url);
      } else {
        saveDraft();
        if (files.length) draftFiles.set(session.id,files);
      }
    }
    session = stationResolution = null;
    $("gcMeasureProduct").value = "";
    $("gcInspectionDate").value = today();
    setSessionMode();
    changeTab(tab);
    await loadMeasureStandard(true);
  }
  document.querySelectorAll("[data-tab]").forEach((button) => {
    button.onclick = () => {
      if (measureSaving || switching) return;
      if (session && button.dataset.tab !== "measure") resetSession(false,button.dataset.tab).catch(fail);
      else changeTab(button.dataset.tab);
    };
  });
  $("gcReloadQueue").onclick = loadQueue;
  $("gcQueueSearch").oninput = renderQueue;
  $("gcQueueFilters").onclick = (event) => {
    const button = event.target.closest("[data-filter]");
    if (button) { queueFilter = button.dataset.filter; renderQueue(); }
  };
  $("gcManualMode").onclick = () => {
    if (!switching && !measureSaving) resetSession().catch(fail);
  };
  $("gcVisual").addEventListener("input", (event) => {
    if (event.target.closest("#gcDefects") && event.target.checked) $("gcAppearance").value = "NG";
    updateVisual();
    saveDraft();
  });
  $("gcViewDrawing").onclick = async () => {
    try {
      const file = measureStandard?.tai_lieu_goc;
      const url = file?.path
        ? (await M.checked(sb.storage.from("ipqc-gia-cong-ban-ve").createSignedUrl(file.path,300)))?.signedUrl
        : measureStandard?.file_pdf_url;
      if (!url || !Qc02View.safeUrl(url)) throw Error("Không mở được bản vẽ.");
      if (/^image\//.test(file?.mime || file?.type || "") || /\.(jpe?g|png|webp)$/i.test(file?.name || "")) Qc02View.photo(url);
      else Qc02View.pdf(url);
    } catch (error) { fail(error); }
  };
  for (const [picker, trigger] of [["gcCamera", "gcCameraButton"], ["gcAlbum", "gcAlbumButton"]]) {
    $(trigger).onclick = () => $(picker).click();
    $(picker).onchange = (event) => {
      const selected = [...event.target.files];
      event.target.value = "";
      if (!session || measureSaving || !selected.length) return;
      if (files.length + selected.length > 12 ||
          selected.some((file) => !/^image\/(jpeg|png|webp|heic|heif)$/.test(file.type) || file.size > 10485760)) {
        notify("Chọn tối đa 12 ảnh JPEG, PNG, WebP hoặc HEIC/HEIF, mỗi ảnh tối đa 10 MB.", true);
        return;
      }
      files.push(...selected.map((file) => ({
        file, path: session.id + "/" + crypto.randomUUID() + "." + file.type.split("/")[1],
        url: URL.createObjectURL(file),
      })));
      renderEvidence();
      updateVisual();
    };
  }
  function measureStep() {
    const v = $("gcMeasureStep").value;
    return $("gcMeasureStepWrap").hidden || !v ? null : v.slice(2);
  }
  function renderSteps(list, chosen) {
    $("gcMeasureStepWrap").hidden = list.length < 2;
    $("gcMeasureStep").innerHTML =
      '<option value="">— Chọn bước —</option>' +
      list.map((s) => '<option value="s:' + E(s) + '">' + E(s || "Không ghi bước") + "</option>").join("");
    $("gcMeasureStep").value = chosen === null ? "" : "s:" + chosen;
  }
  async function loadMeasureStandard(forceReset = false, sessionStandard = null) {
    const serial = ++measureSerial,
      model = $("gcMeasureProduct").value.trim(),
      day = $("gcInspectionDate").value,
      step = measureStep();
    // Native blur can repeat a Model change after its data already loaded. Do not
    // disable the destination input while focus is moving into the measurement grid.
    if (
      !forceReset &&
      measureEntry &&
      measureStandard?.ma_sp === model &&
      measureDay === day &&
      (step === null || stepOf(measureStandard) === step)
    ) {
      measureLoading = false;
      $("gcMeasureInput").disabled = false;
      return;
    }
    measureLoading = true;
    $("gcMeasureInput").disabled = true;
    try {
      const resolved = sessionStandard || (model && day
        ? await rpc("ipqc_gc_tieu_chuan_theo_ngay", { p_ma_sp: model, p_ngay_kiem: day, p_buoc: step })
        : { status: "none", message: model ? "Chọn ngày kiểm." : "Chọn Model." });
      if (serial !== measureSerial) return;
      const selected = resolved.status === "ok" ? resolved.btk : null;
      if (!forceReset && selected && String(selected.id) === String(measureStandard?.id) && measureEntry) {
        measureDay = day;
        return;
      }
      if (
        !forceReset &&
        measureEntry?.status().filled &&
        !confirm("Đổi tiêu chuẩn sẽ xóa kết quả chưa lưu. Tiếp tục?")
      ) {
        $("gcMeasureProduct").value = measureStandard.ma_sp;
        $("gcInspectionDate").value = measureDay;
        $("gcMeasureStep").value = "s:" + stepOf(measureStandard);
        return;
      }
      renderSteps(resolved.buoc || [], selected ? stepOf(selected) : null);
      $("gcMeasureInput").hidden = !!session && !selected;
      measureStandard = null;
      $("gcViewDrawing").hidden = true;
      measureImport?.reset();
      $("gcResultConfirmation").hidden = true;
      measureRequest = null;
      measureRows = [];
      measureEntry = null;
      $("gcAddSample").disabled = true;
      $("gcSaveMeasure").disabled = true;
      measureDay = day;
      if (!selected) {
        $("gcMeasureInfo").textContent =
          session ? resolved.message : resolved.status === "chon_buoc"
            ? "Chọn bước gia công."
            : model && day
              ? "Chưa có tiêu chuẩn."
              : model
                ? "Chọn ngày kiểm."
                : "Chọn Model.";
        $("gcMeasureInfo").title =
          resolved.status === "chon_buoc"
            ? "Model này có nhiều bước gia công đang có hiệu lực."
            : "";
        $("gcMeasureRows").replaceChildren();
        $("gcMeasureSummary").textContent = "";
        return;
      }
      measureRows = resolved.muc || [];
      measureStandard = selected;
      $("gcViewDrawing").hidden = !(selected?.tai_lieu_goc?.path || selected?.file_pdf_url);
      if (!measureRows.length) {
        $("gcMeasureInfo").textContent = "Tiêu chuẩn chưa có đặc tính.";
        $("gcMeasureRows").textContent = "Chưa có dữ liệu";
        return;
      }
      $("gcMeasureInfo").textContent = "Phiên bản " + selected.phien_ban + " · Hiệu lực " + dayLabel(selected.ngay_hieu_luc) + " · " + measureRows.length + " hạng mục";
      $("gcMeasureInfo").title =
        selected.ma_sp + " · Revision " + selected.phien_ban + " · Hiệu lực " + selected.ngay_hieu_luc;
      measureEntry = IpqcGcEntry.mount($("gcMeasureRows"), measureRows, selected, updateMeasureStatus);
      const canMeasure = canWrite();
      measureEntry.setDisabled(!canMeasure);
      $("gcAddSample").disabled = !canMeasure;
    } finally {
      if (serial === measureSerial) {
        measureLoading = false;
        $("gcMeasureInput").disabled =
          !measureEntry ||
          !measureRows.length ||
          measureStandard?.ma_sp !== $("gcMeasureProduct").value.trim() ||
          measureDay !== $("gcInspectionDate").value;
        if (measureEntry) updateMeasureStatus(measureEntry.status());
        updateVisual();
      }
    }
  }
  function updateMeasureStatus(state) {
    measureImport?.edited();
    $("gcMeasureSummary").textContent =
      "Đã nhập " +
      state.filled +
      "/" +
      state.total +
      " giá trị · " +
      (state.complete ? (state.dat ? "Lần kiểm: OK" : "Lần kiểm: NG") : "Chưa đủ mẫu");
    $("gcMeasureSummary").className = state.complete ? (state.dat ? "good" : "bad") : "muted";
    $("gcSaveMeasure").disabled =
      measureSaving ||
      measureLoading ||
      !state.complete ||
      !canWrite();
    updateVisual();
    saveDraft();
  }
  $("gcAddSample").onclick = () => measureEntry?.addSample();
  $("gcMeasureProduct").onchange = () => {
    $("gcMeasureStep").value = "";
    loadMeasureStandard().catch(fail);
  };
  $("gcInspectionDate").onchange = $("gcMeasureStep").onchange = () => loadMeasureStandard().catch(fail);
  $("gcMeasureForm").onsubmit = async (event) => {
    event.preventDefault();
    if (
      !canWrite() || measureSaving || measureLoading || switching ||
      (session ? $("gcFinishInspection").disabled : (!measureStandard ||
      measureStandard.ma_sp !== $("gcMeasureProduct").value.trim() || measureDay !== $("gcInspectionDate").value))
    )
      return;
    const assessment = session ? updateVisual() : null;
    const action = event.submitter?.dataset.decision || "AUTO";
    const decision = action === "AUTO" ? (assessment?.failed ? "NG" : "OK") : action;
    if (session && (assessment?.failed === (decision === "OK") || !assessment?.complete)) return;
    if (session && decision === "NG" && !confirm("Kết quả NG. Xác nhận ghi sự cố chất lượng và dừng máy Gia công?")) return;
    measureSaving = true;
    const inputStates = [...$("gcMeasureForm").querySelectorAll("input,select,button,textarea")].map((el) => [
      el,
      el.disabled,
    ]);
    for (const [el] of inputStates) el.disabled = true;
    const button = $("gcSaveMeasure");
    button.disabled = true;
    try {
      const kq = measureEntry?.payload();
      const payload = kq ? {
        ma_sp: measureStandard.ma_sp,
        id_btk: measureStandard.id,
        ma_may: $("gcMachine").value,
        ca: $("gcShift").value,
        ngay_kiem: $("gcInspectionDate").value,
        co_mau_thuc_te: measureEntry.sampleCounts(),
        ...(await measureImport.prepareSave()),
        kq,
      } : null;
      if (session) {
        const ng = $("gcAppearance").value === "NG";
        const verdict = await rpc("ipqc_gc_finish", { p_id: session.id, p_data: {
          measurement: payload, ngoai_quan: $("gcAppearance").value,
          defect_codes: ng ? [...$("gcDefects").querySelectorAll(":checked")].map((input) => input.value) : [],
          pcs_ng: ng ? Number($("gcNgPcs").value) : 0, so_shot_kiem:Number($("gcShots").value),
          so_mau_ngoai_quan:$("gcVisualQty").value === "" ? null : Number($("gcVisualQty").value),
          ket_luan:decision, ghi_chu:$("gcInspectionNote").value,
          evidence: await uploadEvidence(),
        } });
        notify("Đã kết thúc kiểm tra · " + (verdict === "CANH_BAO" ? "Cảnh báo" : verdict));
        await resetSession(true);
        return;
      }
      const signature = JSON.stringify(payload);
      if (measureRequest?.signature !== signature) measureRequest = { id: crypto.randomUUID(), signature };
      const id = await rpc("ipqc_gc_luu_do", { p_data: { ...payload, request_id: measureRequest.id } });
      const saved = await sb.from("ipqc_gc_lan").select("dat,thoi_diem").eq("id", id).single();
      if (saved.error) throw saved.error;
      notify("Lưu thành công · " + (saved.data.dat ? "OK" : "NG"));
      measureRequest = null;
      await loadMeasureStandard(true);
      await loadDashboard();
    } catch (error) {
      fail(error);
    } finally {
      measureSaving = false;
      for (const [el, disabled] of inputStates) if (el.isConnected) el.disabled = disabled;
      for (const id of identity) $(id).disabled = !!session;
      button.disabled = !measureEntry?.status().complete || !canWrite();
      updateVisual();
    }
  };
  function filteredResults() {
    const key = $("gcFilterFeature").value;
    if (!key) return results;
    const [version, no] = key.split("/");
    return results
      .filter((r) => String(r.id_btk) === version)
      .map((r) => ({ ...r, kq: r.kq.filter((k) => String(k.muc_no) === no) }))
      .filter((r) => r.kq.length)
      .map((r) => ({ ...r, dat: r.kq.every((k) => k.dat), so_mau: new Set(r.kq.map((k) => k.mau)).size }));
  }
  async function loadDashboard() {
    const serial = ++dashboardSerial;
    const readings = sbTaiHet(() => {
      let q = sb
        .from("ipqc_lan_tong_hop")
        .select("*")
        .gte("ngay_kiem", $("gcFrom").value)
        .lte("ngay_kiem", $("gcTo").value)
        .order("ngay_kiem")
        .order("thoi_diem")
        .order("id");
      for (const [id, column] of [
        ["gcDashboardProcess", "cong_doan"],
        ["gcFilterProduct", "ma_sp"],
        ["gcFilterMachine", "ma_may"],
        ["gcFilterShift", "ca"],
      ])
        if ($(id).value) q = q.eq(column, $(id).value);
      if ($("gcFilterInspector").value) q = q.ilike("nguoi_kiem", "%" + $("gcFilterInspector").value + "%");
      return q;
    });
    const machiningData = $("gcDashboardProcess").value === "duc" ? [[], new Map()] : Promise.all([
      M.checked(sbTaiHet(() => {
        let q = sb.from("ipqc_gc_history").select("*").gte("ngay_kiem",$("gcFrom").value)
          .lte("ngay_kiem",$("gcTo").value).order("ngay_kiem").order("id");
        for (const [id,field] of [["gcFilterProduct","ma_sp"],["gcFilterMachine","ma_may"],["gcFilterShift","ca"]])
          if ($(id).value) q = q.eq(field,$(id).value);
        if ($("gcFilterInspector").value) q=q.ilike("nguoi_kiem","%"+$("gcFilterInspector").value+"%");
        return q;
      })), M.catalog(),
    ]);
    const [result,[sessions,defects]] = await Promise.all([readings,machiningData]);
    if (result.error) throw result.error;
    if (serial !== dashboardSerial) return;
    results = result.data || [];
    sessionResults = (sessions || []).filter(r => r.started_at);
    sessionDefects = defects;
    rowLimit = 100;
    const old = $("gcFilterFeature").value,
      options = new Map();
    for (const r of results)
      for (const m of r.tieu_chuan?.muc || [])
        options.set(
          r.id_btk + "/" + m.muc_no,
          [r.ma_sp, r.revision, m.ma_dac_tinh || m.muc_no, m.hang_muc].join(" · "),
        );
    $("gcFilterFeature").innerHTML =
      '<option value="">Tất cả</option>' +
      [...options].map(([key, label]) => '<option value="' + E(key) + '">' + E(label) + "</option>").join("");
    if (options.has(old)) $("gcFilterFeature").value = old;
    renderDashboard();
  }
  function renderDashboard() {
    $("gcSessionStats").hidden = $("gcDashboardProcess").value === "duc";
    const breakdown = new Map();
    for (const row of sessionResults) for (const code of row.defect_codes || []) {
      breakdown.set(code,(breakdown.get(code) || 0)+1);
    }
    $("gcSessionMetrics").innerHTML = [
      ["Lượt kiểm",sessionResults.length],
      ["OK",sessionResults.filter(r => r.ket_qua === "OK").length],
      ["NG",sessionResults.filter(r => r.ket_qua === "NG").length],
      ["Cảnh báo",sessionResults.filter(r => (r.xu_ly || r.ket_qua) === "CANH_BAO").length],
      ["Shot kiểm",sessionResults.reduce((sum,r) => sum+(r.so_shot_kiem || 0),0)],
      ["PCS kiểm ngoại quan",sessionResults.reduce((sum,r) => sum+(r.so_mau_ngoai_quan || 0),0)],
      ["PCS NG ngoại quan",sessionResults.reduce((sum,r) => sum+(r.pcs_ng || 0),0)],
    ].map(([key,val]) => '<div class="metric">' + E(key) + '<b>' + val + '</b></div>').join("");
    table($("gcSessionDefects"),["Lỗi ngoại quan","Số lượt ghi nhận"],
      [...breakdown].sort((a,b) => b[1]-a[1]).map(([code,count]) => [sessionDefects.get(code) || code,count]));
    const data = filteredResults(),
      ok = data.filter((r) => r.dat).length,
      ng = data.length - ok,
      samples = data.reduce((n, r) => n + Number(r.so_mau || 0), 0);
    $("gcMetrics").innerHTML = [
      ["Lần kiểm", data.length],
      ["Số mẫu", samples],
      ["OK", ok],
      ["NG", ng],
      ["Tỷ lệ NG", data.length ? ((ng / data.length) * 100).toFixed(2) + "%" : "Chưa có dữ liệu"],
    ]
      .map(([key, value]) => '<div class="metric">' + E(key) + "<b>" + E(value) + "</b></div>")
      .join("");
    const detail = [],
      sourceRecords = [];
    const defects = new Map();
    for (const r of data)
      for (const k of r.kq || []) {
        const m = r.tieu_chuan?.muc?.find((m) => m.muc_no === k.muc_no) || {},
          limits = bounds(m);
        detail.push([
          r.cong_doan,
          r.ma_sp,
          r.revision,
          r.buoc_gia_cong,
          r.ma_may,
          r.ca,
          r.ma_lo,
          r.nguoi_kiem,
          dayLabel(inspectionDay(r)),
          stamp(r.thoi_diem),
          m.ma_dac_tinh || k.muc_no,
          m.hang_muc,
          k.ma_cvt || (r.cong_doan === "gia_cong" ? "CVT " + k.mau : k.mau),
          k.gia_tri ?? (k.dat ? "OK" : "NG"),
          limits.lsl,
          limits.usl,
          k.dat ? "OK" : "NG",
          sourceLabel(r.nguon_nhap),
          r.tep_ket_qua?.name || "—",
        ]);
        sourceRecords.push(r);
        if (!k.dat) {
          const key = [r.ma_sp, r.revision, m.ma_dac_tinh || k.muc_no, m.hang_muc].join(" · ");
          defects.set(key, (defects.get(key) || 0) + 1);
        }
      }
    table(
      $("gcDataRows"),
      [
        "Công đoạn",
        "Model",
        "Revision",
        "Bước",
        "Máy",
        "Ca",
        "Lô",
        "Người kiểm",
        "Ngày kiểm",
        "Tạo lúc",
        "Mã đặc tính",
        "Tên",
        "CVT / Mẫu",
        "Giá trị",
        "LSL",
        "USL",
        "Kết quả",
        "Nguồn nhập",
        "File gốc",
      ],
      detail.slice(0, rowLimit),
    );
    [...$("gcDataRows").querySelectorAll("tbody tr")].forEach((tr, index) => {
      const row = sourceRecords[index],
        file = row?.tep_ket_qua;
      if (!file?.path || file.bucket !== "ipqc-gia-cong-ket-qua") return;
      const button = document.createElement("button");
      button.type = "button";
      button.textContent = "Xem file gốc";
      button.title = file.name;
      button.onclick = async () => {
        const popup = window.open("about:blank", "_blank");
        if (popup) popup.opener = null;
        try {
          const result = await sb.storage.from(file.bucket).createSignedUrl(file.path, 300);
          if (result.error) throw result.error;
          const url = new URL(result.data.signedUrl);
          if (url.protocol !== "https:") throw Error("Đường dẫn file không hợp lệ.");
          if (popup) popup.location.assign(url.href);
          else notify("Trình duyệt đã chặn tab file. Cho phép mở tab và thử lại.");
        } catch (error) {
          popup?.close();
          fail(error);
        }
      };
      tr.lastElementChild.replaceChildren(button);
    });
    $("gcMoreRows").hidden = detail.length <= rowLimit;
    table(
      $("gcTopNg"),
      ["Đặc tính / Revision", "Số giá trị NG"],
      [...defects].sort((a, b) => b[1] - a[1]),
    );
    renderCharts(data);
  }
  function sourceLabel(source) {
    return { nhap_tay: "Nhập tay", tu_file: "Nhập từ file" }[source] || "Chưa ghi nhận";
  }
  function renderCharts(data) {
    const selected = $("gcFilterFeature").value;
    $("gcValueChart").replaceChildren();
    $("gcSpcChart").replaceChildren();
    $("gcCapability").textContent = "";
    if (!selected) {
      $("gcValueChart").textContent = "Chọn đặc tính.";
      return;
    }
    const [, no] = selected.split("/"),
      m = data[0]?.tieu_chuan?.muc?.find((m) => String(m.muc_no) === no);
    if (!m || m.kieu === "okng") {
      $("gcValueChart").textContent = "Đặc tính OK/NG không có giá trị số để vẽ SPC.";
      return;
    }
    const limits = bounds(m),
      values = [],
      groups = [];
    for (const r of data) {
      const ks = r.kq.filter((k) => String(k.muc_no) === no && k.gia_tri != null),
        vs = ks.map((k) => Number(k.gia_tri));
      ks.forEach((k) =>
        values.push({
          x: Number(k.gia_tri),
          tg: dayLabel(inspectionDay(r)),
          nhan: dayLabel(inspectionDay(r)) + " · " + (k.ma_cvt || (r.cong_doan === "gia_cong" ? "CVT " : "Mẫu ") + k.mau) + " · " + (k.dat ? "OK" : "NG"),
          mau: k.dat ? "#0f5fa5" : "#b91c1c",
        }),
      );
      if (vs.length)
        groups.push({
          x: vs.reduce((n, v) => n + v, 0) / vs.length,
          r: Math.max(...vs) - Math.min(...vs),
          vals: vs,
          tg: dayLabel(inspectionDay(r)),
        });
    }
    $("gcValueChart").innerHTML = S.bieuDo({
      pts: values,
      lsl: limits.lsl,
      usl: limits.usl,
      nominal: numeric(m.danh_nghia),
    });
    const n = groups[0]?.vals.length,
      same = groups.every((g) => g.vals.length === n),
      oneMachine = new Set(data.map((r) => r.ma_may)).size === 1;
    if (groups.length < 25 || !same || !oneMachine || n > 5) {
      $("gcSpcChart").textContent =
        "Chưa đủ điều kiện SPC: cần 25 nhóm, cùng cỡ mẫu (1–5), tiêu chuẩn và máy.";
      $("gcCapability").textContent = "Chưa đủ điều kiện đánh giá Cp/Cpk.";
      return;
    }
    const lim = S.gioiHan({ gioi_han: [] }, Number(no), n, groups);
    const violations = S.quyTac(
      groups.map((g) => g.x),
      lim,
    );
    $("gcSpcChart").innerHTML =
      "<p>" +
      (n === 1 ? "I–MR" : "Xbar–R") +
      ' · <span title="UCL/LCL khác giới hạn kỹ thuật LSL/USL.">UCL/LCL thống kê</span></p>' +
      S.bieuDo({ pts: groups, lim }) +
      S.bieuDo({
        pts:
          n === 1
            ? groups.slice(1).map((g, i) => ({ ...g, x: Math.abs(g.x - groups[i].x) }))
            : groups.map((g) => ({ ...g, x: g.r })),
        lim: { cl: lim.clR, ucl: lim.uclR, lcl: 0 },
        nhanGH: ["UCL", "Trung bình biên độ", "LCL"],
      });
    if (
      values.length >= 100 &&
      groups.length >= 30 &&
      !violations.length &&
      $("gcCapabilityConfirmed").checked
    ) {
      const cap = IpqcGcMath.capability(groups, limits);
      $("gcCapability").textContent = cap
        ? "Cp: " +
          (cap.cp?.toFixed(3) ?? "—") +
          " · Cpk: " +
          (cap.cpk?.toFixed(3) ?? "—") +
          " · σ trong nhóm: " +
          cap.sigma.toPrecision(4)
        : "Thiếu giới hạn kỹ thuật hoặc độ biến thiên để tính Cp/Cpk.";
    } else $("gcCapability").textContent = "Chưa đủ điều kiện Cp/Cpk.";
  }
  $("gcFilterFeature").onchange = () => {
    rowLimit = 100;
    $("gcCapabilityConfirmed").checked = false;
    renderDashboard();
  };
  $("gcCapabilityConfirmed").onchange = () => renderCharts(filteredResults());
  $("gcRefresh").onclick = () => {
    $("gcCapabilityConfirmed").checked = false;
    loadDashboard().catch(fail);
  };
  $("gcMoreRows").onclick = () => {
    rowLimit += 100;
    renderDashboard();
  };
  $("gcExcel").onclick = () => {
    const out = [];
    for (const r of filteredResults())
      for (const k of r.kq) {
        const m = r.tieu_chuan?.muc?.find((m) => m.muc_no === k.muc_no) || {},
          limits = bounds(m);
        out.push({
          "Công đoạn": r.cong_doan,
          Model: r.ma_sp,
          Revision: r.revision,
          Bước: r.buoc_gia_cong,
          Máy: r.ma_may,
          Ca: r.ca,
          "Mã lô": r.ma_lo,
          "Người kiểm": r.nguoi_kiem,
          "Ngày kiểm": inspectionDay(r),
          "Tạo lúc": stamp(r.thoi_diem),
          "Cập nhật lúc": r.cap_nhat_luc ? stamp(r.cap_nhat_luc) : "",
          "Đặc tính": m.ma_dac_tinh || k.muc_no,
          Tên: m.hang_muc,
          Mẫu: k.mau,
          CVT: k.ma_cvt || (r.cong_doan === "gia_cong" ? "CVT " + k.mau : ""),
          "Giá trị": k.gia_tri,
          LSL: limits.lsl,
          USL: limits.usl,
          "Kết quả": k.dat ? "OK" : "NG",
          "Nguồn nhập": sourceLabel(r.nguon_nhap),
          "File gốc": r.tep_ket_qua?.name || "",
        });
      }
    const workbook = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(workbook, XLSX.utils.json_to_sheet(out), "Kích thước");
    if ($("gcDashboardProcess").value !== "duc") {
      const overview = sessionResults.map(r => ({
        "Máy":r.ma_may, "Model":r.ma_sp, "Công đoạn":M.operation(r.cong_doan), "Ca":r.ca, "Loại kiểm":checkLabels[r.loai_kiem],
        "Người kiểm":r.nguoi_kiem, "Bắt đầu":stamp(r.started_at), "Kết thúc":stamp(r.completed_at),
        "Ngoại quan":r.ngoai_quan,"Shot kiểm":r.so_shot_kiem,"PCS kiểm":r.so_mau_ngoai_quan,"PCS NG":r.pcs_ng,
        "Xử lý":labelFor(r.xu_ly || r.ket_qua),
        "Lỗi":(r.defect_codes || []).map(c => sessionDefects.get(c) || c).join(", "),"Kết luận":labelFor(r.ket_qua),
        "Sự cố":r.id_su_co,"Ghi chú":r.ghi_chu,
      }));
      XLSX.utils.book_append_sheet(workbook,XLSX.utils.json_to_sheet(overview),"Lượt kiểm Gia công");
    }
    XLSX.writeFile(workbook, "IPQC-theo-bo-loc.xlsx");
  };
  async function boot() {
    MesNav.setTitle("IPQC Gia công");
    rights = await IpqcBtkQc.quyen();
    $("gcUser").textContent = (await MesAuth.getCurrentUserIdentity()) || "";
    [products, machines] = await Promise.all([
      Qc02Data.readAll("master_products"),
      (async () => {
        const r = await sbTaiHet(() => sb.from("master_machines").select("*").order("ma_may"));
        if (r.error) throw r.error;
        return r.data || [];
      })(),
    ]);
    $("gcProducts").innerHTML = products
      .map((p) => '<option value="' + E(p.ma_sp) + '">' + E(p.ten_sp || "") + "</option>")
      .join("");
    $("gcMachine").innerHTML = machines
      .filter((m) => m.bo_phan === "Gia công - Sơn")
      .map((m) => "<option>" + E(m.ma_may) + "</option>")
      .join("");
    $("gcMachines").innerHTML = machines.map((m) => "<option>" + E(m.ma_may) + "</option>").join("");
    $("gcFrom").value = $("gcTo").value = today();
    $("gcInspectionDate").value = today();
    await loadMeasureStandard();
    const params = new URLSearchParams(location.search);
    if (params.get("view") === "dashboard") changeTab("dashboard");
    if (params.get("view") === "manual") changeTab("manual");
    if (params.has("ma")) {
      $("gcMeasureProduct").value = params.get("ma");
      await loadMeasureStandard();
      changeTab("manual");
    }
    loadQueue();
    setInterval(() => { $("clock").textContent = stamp(new Date()); sessionClock(); }, 1000);
    setInterval(() => {
      if (document.hidden) return;
      if (activeTab === "measure") loadQueue();
    }, 15000);
    setInterval(() => {
      if (!document.hidden && activeTab === "dashboard") loadDashboard().catch(fail);
    }, 60000);
  }
  measureImport = IpqcResultImport.mount({
    entry: () => measureEntry,
    standard: () => measureStandard,
    features: () => measureRows,
    fail,
    onSync: () => {
      $("gcResultConfirmation").hidden = !measureImport.hasApplied();
    },
  });
  boot().catch(fail);
  return { refresh: loadDashboard };
})();
