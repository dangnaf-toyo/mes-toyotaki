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
    $("gcQueue").hidden = tab !== "measure" || !!(session || preview);
    $("gcMeasureForm").hidden = !(tab === "manual" || (tab === "measure" && (session || preview)));
    if (tab === "dashboard") loadDashboard().catch(fail);
    if (tab === "measure" && !session && !preview) loadQueue();
  }
  const stepOf = (b) => String(b?.buoc_gia_cong || "").trim();
  const identity = ["gcMeasureProduct", "gcInspectionDate", "gcMachine", "gcShift", "gcMeasureStep"];
  const canWrite = () => ["admin", "qc_manager", "giam_doc_sx", "ipqc"].includes(rights.role) || rights.pheDuyet;
  const M = IpqcMachiningMonitor;
  let session = null, preview = null, stationResolution = null, files = [], queueSerial = 0, previewSerial = 0, switching = false, defectRows = [];
  let canInspect = false, savedDraft = {}, draftRequest = null, draftTimer = null, recurrence = {}, photoGroup = "";
  let activeTab = "measure", queueRows = [], queueFilter = "", restoring = false;
  const selectedOperations = new Map();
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
      const beforeClose = (r.due_at && Date.parse(r.due_at) < Date.parse(r.deadline_at)) || r.started_at;
      const modelName = products.find(p => p.ma_sp === r.ma_sp)?.ten_sp;
      const operation = r.buoc == null ? "Chưa xác định OP" : M.operation(r.buoc);
      return '<article class="gc-card" data-state="' + r.st + '" data-station="' + index + '">' +
        '<div class="gc-card-top"><button type="button" class="gc-machine-link" data-preview>' + E(r.ma_may) + '</button><div class="gc-card-pills">' +
        '<span class="gc-card-tag">' + E(checkLabels[r.loai_kiem]) + '</span><span class="gc-card-state">' + pendingLabels[r.st] + '</span></div></div>' +
        '<div class="gc-card-facts"><span><b>' + E(r.ma_sp) + '</b>' + (modelName && modelName !== r.ma_sp ? ' · ' + E(modelName) : '') +
        '</span><span>' + E(r.ten_loai_may || "Gia công") + ' · <b>' + E(operation) + '</b></span><span>' + E(r.ca) + '</span></div>' +
        '<div class="gc-card-pills"><span class="gc-card-tag">' + E(M.byProcess[r.trang_thai] || "") + '</span>' +
        (r.ngoai_ke_hoach ? '<span class="gc-card-tag gc-outside-plan">Ngoài kế hoạch</span>' : '') + '</div>' +
        '<div class="gc-card-times"><span><small>Kiểm gần nhất</small><b>' + E(r.last_at ? stamp(r.last_at) + ' · ' + labelFor(r.last_result) : "Chưa ghi nhận trong ca") +
        '</b></span><span><small>Hạn kiểm</small><b>' + E(beforeClose ? showClock(r.due_at) : r.due_at ? "Sau khi kết ca" : "—") + '</b></span></div>' +
        '<div class="gc-card-clock"><span class="gc-card-time">' + (r.st === "stop" ? E(M.byProcess[r.trang_thai]) :
          beforeClose ? '<span data-check-time="' + E(r.started_at || r.due_at) + '"' +
          (r.started_at ? ' data-started="1"' : '') + '></span>' : 'Ca kết thúc trước hạn') + '</span>' +
        (r.nguoi_kiem ? '<span>' + E(r.nguoi_kiem) + '</span>' : '') + '</div><div class="gc-card-actions"></div></article>';
    }).join("");
    if (!filtered.length) $("gcActive").textContent = rows.length ? "Không tìm thấy máy theo bộ lọc." : "Chưa có máy Gia công mở trạm trong ca hiện tại.";
    for (const card of $("gcActive").querySelectorAll("[data-station]")) {
      const r = filtered[Number(card.dataset.station)];
      const actions = card.querySelector(".gc-card-actions");
      card.querySelector("[data-preview]").onclick = () => showStation(r);
      card.onclick = event => { if (!event.target.closest("a,button")) showStation(r); };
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
    if (activeTab !== "measure" || session || preview) return;
    const serial = ++queueSerial;
    try {
      const [stations, active] = await Promise.all([M.due(), canInspect ? rpc("ipqc_gc_open_sessions") : []]);
      if (serial !== queueSerial) return;
      queueRows = stations || [];
      renderQueue();
      const resumed = (active || []).filter((row) => !queueRows.some((r) => r.session_id === row.id));
      $("gcResume").hidden = !resumed.length;
      $("gcResume").replaceChildren(...resumed.map((row) => {
        const button = document.createElement("button");
        button.type = "button";
        button.textContent = "Xem phiên " + row.ma_may + " · " + row.ma_sp;
        button.onclick = () => readSession(row.id).then(current => showStation({...current,session_id:row.id,op_options:[]})).catch(fail);
        return button;
      }));
    } catch (error) {
      if (serial === queueSerial) $("gcActive").textContent = "Không tải được danh sách máy: " + error.message;
    }
  }
  const groupReview = () => Object.fromEntries([...$("gcDefects").querySelectorAll("[data-group]")].map(group => {
    const mark = group.dataset.mark;
    return [group.dataset.group, { mark, codes:mark === "NG" ? [...group.querySelectorAll("input:checked")].map(input => input.value) : [],
      note:mark === "NG" ? group.querySelector("textarea").value : "" }];
  }).filter(([,row]) => row.mark));
  const draftKey = () => "ipqc-gia-cong:" + rights.uid + ":" + session.id;
  const collectDraft = () => {
    const data = measureEntry?.draft();
    return {
      appearance:groupReview(),note:$("gcInspectionNote").value,version:measureStandard?.id ?? null,
      readings:data ? Object.fromEntries(Object.entries(data).map(([key,value]) => [key,Object.fromEntries(value)])) : null,
      photos:Object.fromEntries(files.filter(f => f.uploaded).map(f => [f.path,f.group || ""])),
      recurrence:{...recurrence},
    };
  };
  function same(a,b) {
    if (a === b) return true;
    if (a == null || b == null || typeof a !== "object" || typeof b !== "object" || Array.isArray(a) !== Array.isArray(b)) return false;
    const keys = Object.keys(a);
    return keys.length === Object.keys(b).length && keys.every(key => Object.hasOwn(b,key) && same(a[key],b[key]));
  }
  function mergeDraft(base,local,remote,takeLocal,conflicts,path = []) {
    if (same(local,base)) return remote;
    if (same(remote,base) || same(remote,local)) return local;
    const isMap = value => value != null && typeof value === "object" && !Array.isArray(value);
    // A changed mark and its defect details must be chosen together.
    const changedMark = path[0] === "appearance" && path.length === 2 &&
      (local?.mark !== base?.mark || remote?.mark !== base?.mark);
    if (!changedMark && [base,local,remote].every(value => value === undefined || isMap(value))) {
      const keys = new Set([...Object.keys(base || {}), ...Object.keys(local || {}), ...Object.keys(remote || {})]);
      return Object.fromEntries([...keys].map(key => [key,mergeDraft(base?.[key],local?.[key],remote?.[key],takeLocal,conflicts,[...path,key])])
        .filter(([,value]) => value !== undefined));
    }
    conflicts.push(path.join(" / "));
    return takeLocal ? local : remote;
  }
  function applyDraft(draft, keepPendingPhotos = false) {
    const wasRestoring = restoring;
    restoring = true;
    try {
      $("gcInspectionNote").value = draft.note || "";
      recurrence = { ...(draft.recurrence || {}) };
      for (const group of $("gcDefects").querySelectorAll("[data-group]")) {
        const answer = draft.appearance?.[group.dataset.group];
        group.querySelector("textarea").value = answer?.note || "";
        for (const input of group.querySelectorAll("input")) input.checked = answer?.codes?.includes(input.value) || false;
        setGroupMark(group,answer?.mark || "");
      }
      if (draft.readings && String(draft.version) === String(measureStandard?.id)) {
        measureEntry?.restoreDraft(Object.fromEntries(Object.entries(draft.readings).map(([key,values]) =>
          [key,Object.entries(values).map(([id,value]) => [key === "values" ? id : Number(id),value])])));
      }
      const localFiles = new Map(files.map(file => [file.path,file]));
      const pending = keepPendingPhotos ? files.filter(file => !file.uploaded) : [];
      files = Object.entries(draft.photos || {}).map(([path,group]) => ({...(localFiles.get(path) || {}),path,group,uploaded:true}));
      files.push(...pending);
      renderEvidence();
      updateVisual();
    } finally { restoring = wasRestoring; }
  }
  function saveDraft() {
    if (!session || restoring || measureSaving) return;
    clearTimeout(draftTimer);
    try { sessionStorage.setItem(draftKey(),JSON.stringify({ version:session.draft_version,base:savedDraft, draft:collectDraft() })); } catch {}
    if (!$("gcResolveDraft").hidden) return;
    $("gcDraftStatus").textContent = "Đang lưu nháp…";
    draftTimer = setTimeout(() => flushDraft().catch(showDraftError),500);
  }
  function showDraftError(error) {
    $("gcDraftStatus").textContent = error.message || "Chưa lưu được bản nháp.";
  }
  async function flushDraft(takeLocal) {
    clearTimeout(draftTimer);
    const current = session;
    if (!current) return;
    while (draftRequest) await draftRequest.catch(() => {});
    if (session !== current) return;
    const run = async () => {
      await uploadEvidence();
      const data = collectDraft();
      if (same(data,savedDraft)) return;
      try {
        current.draft_version = await rpc("ipqc_gc_save_draft",{p_id:current.id,p_version:current.draft_version,p_draft:data});
        savedDraft = data;
      } catch (error) {
        if (error.code !== "40001") throw error;
        const remote = await readSession(current.id);
        const conflicts = [];
        const local = collectDraft();
        const merged = mergeDraft(savedDraft,local,remote.draft_data,takeLocal,conflicts);
        if (conflicts.length && takeLocal === undefined) {
          $("gcResolveDraft").hidden = false;
          throw Error("Có thay đổi trùng ở " + conflicts.join(", ") + ". Bản bạn nhập vẫn đang mở. Chọn Đối chiếu bản mới.");
        }
        current.draft_version = await rpc("ipqc_gc_save_draft",{p_id:current.id,p_version:remote.draft_version,p_draft:merged});
        savedDraft = merged;
        const during = mergeDraft(local,collectDraft(),merged,true,[]);
        applyDraft(during,true);
      }
      $("gcResolveDraft").hidden = true;
      $("gcDraftStatus").textContent = "Đã lưu nháp";
      try { sessionStorage.setItem(draftKey(),JSON.stringify({version:current.draft_version,base:savedDraft,draft:collectDraft()})); } catch {}
      if (files.some(file => !file.uploaded) || !same(collectDraft(),savedDraft)) saveDraft();
      loadContributions().catch(() => {});
    };
    const request = run();
    draftRequest = request;
    try { await request; } finally { if (draftRequest === request) draftRequest = null; }
  }
  $("gcSaveDraft").onclick = () => flushDraft().catch(showDraftError);
  $("gcResolveDraft").onclick = () => {
    const takeLocal = confirm("Giữ giá trị bạn nhập ở những ô đã sửa trùng? Chọn Cancel để dùng giá trị đã lưu cho các ô đó. Các thay đổi ở ô khác được giữ.");
    flushDraft(takeLocal).catch(showDraftError);
  };
  async function loadContributions() {
    const current = session;
    if (!current) return;
    const rows = await M.checked(sb.from("ipqc_gc_session_history").select("actor_name,at,action,before_data,after_data")
      .eq("session_id",current.id).order("id",{ascending:false}).limit(20));
    if (session !== current) return;
    $("gcContributions").querySelector("div").innerHTML = (rows || []).map(row =>
      '<details><summary>' + E(stamp(row.at) + " · " + row.actor_name + " · " +
        ({start:"Bắt đầu",save:"Lưu nháp",finish:"Kết thúc"}[row.action] || row.action)) + '</summary><pre>' +
        E(JSON.stringify({ "Trước":row.before_data,"Sau":row.after_data },null,2)) + '</pre></details>').join("");
  }
  const readSession = id => rpc("ipqc_gc_read_draft",{p_id:id});
  async function switchSession(getId, button) {
    if (measureSaving || switching) return;
    switching = true;
    button.disabled = true;
    try {
      const id = await getId();
      const [next, catalog, standard] = await Promise.all([
        readSession(id),defectRows.length ? defectRows : M.defects(),rpc("ipqc_gc_session_standard", {p_id:id}),
      ]);
      defectRows = catalog;
      session = next;
      preview = null;
      savedDraft = next.draft_data || {};
      stationResolution = standard.status;
      restoring = true;
      fillStation(session);
      setSessionMode();
      await loadMeasureStandard(true,standard);
      applyDraft(savedDraft);
      try {
        const local = JSON.parse(sessionStorage.getItem(draftKey()) || "null");
        if (local && !same(local.draft,local.base)) {
          const conflicts = [];
          const merged = mergeDraft(local.base,local.draft,savedDraft,true,conflicts);
          applyDraft(merged);
          if (conflicts.length) {
            savedDraft = local.base;
            session.draft_version = local.version;
            $("gcResolveDraft").hidden = false;
            $("gcDraftStatus").textContent = "Bản nháp trên máy có thay đổi trùng với bản đã lưu.";
          } else saveDraft();
        }
      } catch {}
      $("gcSourceIncident").hidden = !session.id_su_co_nguon;
      $("gcSourceIncident").textContent = session.id_su_co_nguon ? "Kiểm sau sự cố #" + session.id_su_co_nguon : "";
      changeTab("measure");
      $("gcMeasureForm").scrollIntoView({block:"start"});
      loadNgHistory().catch(fail);
      loadContributions().catch(() => {});
    } catch (error) { fail(error); }
    finally {
      switching = restoring = false;
      button.disabled = false;
      updateVisual();
      if (session && !same(collectDraft(),savedDraft) && $("gcResolveDraft").hidden) saveDraft();
    }
  }
  function fillStation(row) {
    $("gcMeasureProduct").value = row.ma_sp;
    $("gcInspectionDate").value = row.ngay_kiem || row.ngay || today();
    $("gcMachine").value = row.ma_may;
    $("gcShift").value = row.ca;
  }
  async function showStation(row) {
    if (switching || measureSaving || session) return;
    preview = row;
    fillStation(row);
    setSessionMode();
    changeTab("measure");
    const actions = $("gcPreviewActions");
    const key = row.id_tram + "|" + row.ma_sp;
    const selector = document.createElement("select");
    selector.setAttribute("aria-label","Công đoạn");
    selector.hidden = row.buoc != null || !row.op_options?.length || !!row.session_id;
    selector.add(new Option("Chọn công đoạn",""));
    for (const op of row.op_options || []) selector.add(new Option(M.operation(op),op));
    selector.value = selectedOperations.get(key) ?? "";
    const resolvedOp = () => row.buoc ?? (selector.value ? Number(selector.value) : null);
    const reload = async () => {
      selectedOperations.set(key,selector.value);
      const op = resolvedOp();
      const ticket = ++previewSerial;
      const standard = !selector.hidden && op == null ? {status:"chon_buoc",message:"Chọn công đoạn để xem tiêu chuẩn."} :
        row.session_id ? await rpc("ipqc_gc_session_standard",{p_id:row.session_id}) :
        await rpc("ipqc_gc_preview_standard",{p_model:row.ma_sp,p_day:$("gcInspectionDate").value,p_op:op});
      if (preview !== row || ticket !== previewSerial) return;
      $("gcSessionMeta").textContent = [M.operation(op),row.ca,dayLabel(row.ngay_kiem || row.ngay || today())].join(" · ");
      await loadMeasureStandard(true,standard);
      if (preview === row && ticket === previewSerial) await loadNgHistory(op);
    };
    selector.onchange = () => reload().catch(fail);
    const begin = (kind,label) => {
      const button = document.createElement("button");
      button.type = "button";
      button.textContent = label;
      button.className = kind === row.loai_kiem ? "primary" : "";
      button.onclick = () => {
        if (!selector.hidden && !selector.value) { selector.focus(); return; }
        switchSession(() => row.session_id || rpc("ipqc_gc_start",{
          p_tram:row.id_tram,p_model:row.ma_sp,p_operation:resolvedOp(),p_due:row.due_at,p_kind:kind,
        }),button);
      };
      return button;
    };
    actions.replaceChildren(selector);
    if (canInspect && (row.session_id || row.st !== "stop")) {
      actions.append(begin(row.loai_kiem,row.session_id ? "Tiếp tục kiểm tra" : "Bắt đầu kiểm tra"));
      if (!row.session_id && row.loai_kiem === "dinh_ky") actions.append(begin("sau_thay_doi","Kiểm sau thay đổi"));
    }
    try {
      defectRows = defectRows.length ? defectRows : await M.defects();
      if (preview === row) { renderGroups(); await reload(); }
    } catch(error) { fail(error); }
    $("gcMeasureForm").scrollIntoView({block:"start"});
  }
  function setGroupMark(group,mark) {
    group.dataset.mark = mark;
    group.querySelector("[data-defect-details]").hidden = mark !== "NG";
    for (const button of group.querySelectorAll("[data-mark]"))
      button.setAttribute("aria-pressed",String(button.dataset.mark === mark));
  }
  function renderGroups() {
    const groups = Array.from({length:8},(_,index) => defectRows.filter(row => row.nhom === index+1));
    $("gcDefects").innerHTML = groups.map((rows,index) =>
      '<fieldset class="gc-appearance-group" data-group="' + (index+1) + '" data-mark=""><legend>' + E(groupLabels[index]) + '</legend>' +
      '<p>' + E(rows.map(r => r.ten).join(", ")) + '</p><div class="gc-appearance-actions">' +
      (session ? '<button type="button" data-mark="OK" aria-pressed="false">Đạt</button><button type="button" data-mark="NG" aria-pressed="false">Không đạt</button>' :
        '<span class="muted">Chưa kiểm</span>') + '</div><div data-defect-details hidden>' +
      rows.map(r => '<label class="checkline"><input type="checkbox" value="' + E(r.code) + '"> ' + E(r.ten) + '</label>').join("") +
      '<label>Ghi chú <textarea rows="1" maxlength="4000"></textarea></label>' +
      '<button type="button" data-group-photo>+ Ảnh minh chứng</button><div data-group-gallery></div></div></fieldset>').join("");
  }
  function setSessionMode() {
    const current = session || preview;
    $("gcMeasureTitle").textContent = current ? current.ma_may + " · " + current.ma_sp : "Đo kích thước ngoài hàng đợi";
    $("gcSessionMeta").textContent = current ? [checkLabels[current.loai_kiem],M.operation(current.buoc),current.ca,dayLabel(current.ngay_kiem || current.ngay)].filter(Boolean).join(" · ") : "";
    for (const id of ["gcSessionInfo","gcAssessment","gcDraftBar","gcContributions","gcVisualActions"]) $(id).hidden = !session;
    $("gcVisual").hidden = $("gcNgHistory").hidden = !current;
    $("gcPreviewActions").hidden = !preview;
    $("gcDraftStatus").textContent = session?.draft_version ? "Đã tải bản nháp" : "";
    $("gcResolveDraft").hidden = true;
    $("gcSourceIncident").hidden = true;
    $("gcEntryFields").hidden = !!current;
    $("gcSaveMeasure").hidden = !!current;
    $("gcInspectionNote").value = "";
    for (const id of identity) $(id).disabled = !!current;
    files = [];
    recurrence = {};
    renderGroups();
    renderEvidence();
    sessionClock();
  }
  function updateVisual() {
    if (!session) return;
    const dimensional = measureEntry?.status();
    const dims = stationResolution === "none" ? "Không áp dụng" : dimensional?.hasNg ? "NG" : dimensional?.filled ? "OK" : "Chưa kiểm";
    const groups = Object.values(groupReview());
    const appearance = groups.some(row => row.mark === "NG") ? "NG" : groups.length ? "OK" : "Chưa kiểm";
    const failed = dims === "NG" || appearance === "NG";
    const message = dimensional?.invalid ? "Sửa giá trị đo chưa hợp lệ." :
      groups.some(row => row.mark === "NG" && !row.codes.length) ? "Chọn lỗi cụ thể cho nhóm không đạt." :
      !groups.length && !dimensional?.filled ? "Cần ít nhất một kết quả đo hoặc đánh giá ngoại quan." : "";
    $("gcAssessmentStatus").innerHTML = [["Kích thước",dims],["Ngoại quan",appearance],["Kết luận",failed ? "NG" : message ? "Chưa kiểm" : "OK"]]
      .map(([label,mark]) => '<span class="gc-verdict" data-mark="' + E(mark) + '">' + label + ' · ' + E(mark) + '</span>').join("");
    $("gcAssessmentHelp").textContent = message;
    $("gcFinishInspection").textContent = failed ? "Kết thúc kiểm tra · NG – Dừng máy" : "Kết thúc kiểm tra";
    for (const button of $("gcAssessment").querySelectorAll("button")) {
      button.disabled = switching || measureSaving || measureLoading || !!message || (button.dataset.decision === "CANH_BAO" && !failed);
    }
    updateRecurrenceControls();
    return {failed,complete:!message};
  }
  function renderEvidence() {
    const targets = [[ "",$("gcEvidence") ], ...[...$("gcDefects").querySelectorAll("[data-group]")].map(group =>
      [group.dataset.group,group.querySelector("[data-group-gallery]")])];
    for (const [scope,target] of targets) {
      target.classList.add("gc-photos");
      target.replaceChildren(...files.filter(file => (file.group || "") === scope).map(file => {
        const item = document.createElement("span");
        item.className = "gc-evidence-item";
        const gallery = document.createElement("span");
        if (file.url) {
          const preview = document.createElement("button"), image = document.createElement("img");
          preview.type = "button";
          preview.className = "ipqc-gc-photo";
          image.src = file.url;
          image.alt = "Minh chứng";
          preview.append(image);
          preview.onclick = () => Qc02View.photo(file.url);
          gallery.append(preview);
        }
        const remove = document.createElement("button");
        remove.type = "button";
        remove.textContent = "Bỏ ảnh";
        remove.onclick = () => {
          if (measureSaving) return;
          if (file.url) URL.revokeObjectURL(file.url);
          files = files.filter(item => item !== file);
          renderEvidence();
          saveDraft();
        };
        item.append(gallery,remove);
        if (!file.url) M.gallery(gallery,[file.path]);
        return item;
      }));
    }
  }
  async function uploadEvidence() {
    for (const entry of files) {
      if (entry.uploaded) continue;
      entry.request ||= M.checked(sb.storage.from(M.bucket).upload(entry.path,entry.file,{contentType:entry.file.type}));
      try { await entry.request; entry.uploaded = true; } finally { entry.request = null; }
    }
    return files.filter(entry => entry.uploaded).map(entry => entry.path);
  }
  async function loadNgHistory(op) {
    const current = session || preview;
    const box = $("gcNgHistory").querySelector("div");
    box.textContent = "Đang tải lịch sử…";
    if (!current) return;
    const rows = await rpc("ipqc_gc_ng_history",{p_may:current.ma_may,p_model:current.ma_sp,p_op:op ?? current.buoc ?? null});
    if (current !== (session || preview)) return;
    box.replaceChildren();
    if (!rows?.length) { box.textContent = "Chưa có kết quả NG phù hợp."; return; }
    for (const row of rows) {
      const article = document.createElement("article");
      article.className = "gc-ng-record";
      const heading = document.createElement("b");
      heading.textContent = [stamp(row.completed_at),row.ma_sp,M.operation(row.cong_doan)].join(" · ");
      const info = document.createElement("p");
      info.textContent = [row.id_su_co ? (row.gio_tro_lai ? "Đã xử lý" : "Sự cố đang mở") : labelFor(row.xu_ly || "NG"),
        row.noi_dung_xu_ly || row.ghi_chu].filter(Boolean).join(" · ");
      const list = document.createElement("ul");
      const lines = new Map();
      for (const point of row.points || []) {
        const key = row.id + ":size:" + point.no;
        if (!lines.has(key)) lines.set(key,{name:[point.label,point.item].filter(Boolean).join(" · "),values:[]});
        lines.get(key).values.push((point.cvt || "CVT " + point.mau) + ": " + (point.value == null ? "NG" : [point.value,point.unit].filter(value => value != null).join(" ")));
      }
      for (const code of row.defect_codes || []) lines.set(row.id + ":defect:" + code,{name:defectRows.find(d => d.code === code)?.ten || code,values:[]});
      for (const [key,item] of lines) {
        const li = document.createElement("li");
        li.textContent = [item.name,...item.values].join(" · ");
        if (session) {
          const buttons = document.createElement("span");
          buttons.dataset.recurrence = key;
          for (const [value,label] of [["tai_phat","Tái phát"],["khong_tai_phat","Không tái phát"]]) {
            const button = document.createElement("button");
            button.type = "button";
            button.textContent = label;
            button.dataset.answer = value;
            button.onclick = () => {
              if (recurrence[key] === value) delete recurrence[key]; else recurrence[key] = value;
              updateRecurrenceControls();
              saveDraft();
            };
            buttons.append(button);
          }
          li.append(buttons);
        }
        list.append(li);
      }
      const gallery = document.createElement("div");
      gallery.className = "gc-photos";
      article.append(heading,info,list,gallery);
      box.append(article);
      M.gallery(gallery,row.evidence || []);
    }
    updateRecurrenceControls();
  }
  function updateRecurrenceControls() {
    const controls = $("gcNgHistory").querySelectorAll("[data-recurrence]");
    if (!controls.length) return;
    const groups = groupReview();
    let measured = [];
    try { measured = measureEntry?.payload(true) || []; } catch {}
    const verdicts = new Map();
    for (const reading of measured) {
      const m = measureRows.find(r => Number(r.muc_no) === reading.muc_no);
      const {lsl,usl} = IpqcGcStandard.bounds(m);
      const pass = m.kieu === "so" ? (lsl == null || IpqcGcStandard.compare(reading.gia_tri,lsl)>=0) &&
        (usl == null || IpqcGcStandard.compare(reading.gia_tri,usl)<=0) : reading.dat;
      verdicts.set(reading.muc_no,(verdicts.get(reading.muc_no) ?? true) && pass);
    }
    for (const box of controls) {
      const [,kind,id] = box.dataset.recurrence.split(":");
      const group = groups[defectRows.find(row => row.code === id)?.nhom];
      const state = kind === "size" ? verdicts.get(Number(id)) : group?.mark === "OK" ? true : group?.codes.includes(id) ? false : undefined;
      const choice = state === undefined ? "" : state ? "khong_tai_phat" : "tai_phat";
      if (recurrence[box.dataset.recurrence] && recurrence[box.dataset.recurrence] !== choice) delete recurrence[box.dataset.recurrence];
      for (const button of box.querySelectorAll("button")) {
        button.disabled = button.dataset.answer !== choice;
        button.setAttribute("aria-pressed", String(button.dataset.answer === recurrence[box.dataset.recurrence]));
      }
    }
  }
  async function resetSession(completed = false, tab = "measure") {
    if (session) {
      if (completed) {
        clearTimeout(draftTimer);
        try { sessionStorage.removeItem(draftKey()); } catch {}
      } else await flushDraft();
      for (const file of files) if (file.url) URL.revokeObjectURL(file.url);
    }
    session = preview = stationResolution = null;
    previewSerial++;
    $("gcMeasureProduct").value = "";
    $("gcInspectionDate").value = today();
    setSessionMode();
    changeTab(tab);
    await loadMeasureStandard(true);
  }
  document.querySelectorAll("[data-tab]").forEach((button) => {
    button.onclick = () => {
      if (measureSaving || switching) return;
      if ((session || preview) && button.dataset.tab !== "measure") resetSession(false,button.dataset.tab).catch(fail);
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
  $("gcVisual").addEventListener("input", () => { updateVisual(); saveDraft(); });
  $("gcDefects").onclick = event => {
    const button = event.target.closest("button"), group = button?.closest("[data-group]");
    if (!session || !group) return;
    if (button.hasAttribute("data-group-photo")) { photoGroup = group.dataset.group; return $("gcAlbum").click(); }
    if (button.dataset.mark) {
      setGroupMark(group,group.dataset.mark === button.dataset.mark ? "" : button.dataset.mark);
      updateVisual();
      saveDraft();
    }
  };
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
    $(trigger).onclick = () => { photoGroup = ""; $(picker).click(); };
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
        file,group:photoGroup, path: session.id + "/" + crypto.randomUUID() + "." + file.type.split("/")[1],
        url: URL.createObjectURL(file),
      })));
      renderEvidence();
      updateVisual();
      saveDraft();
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
      $("gcMeasureInput").hidden = !!((session || preview) && !selected);
      $("gcResultModeLabel").hidden = !!preview || (!!session && !canWrite());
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
          (session || preview) ? (resolved.message || "Chưa có tiêu chuẩn.") : resolved.status === "chon_buoc"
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
      const canMeasure = session ? canInspect : !preview && canWrite();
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
      (session || preview ? (state.invalid ? "Có giá trị chưa hợp lệ" : state.hasNg ? "Có kết quả NG" : state.filled ? "Đã kiểm một phần" : "Chưa kiểm") : state.complete ? (state.dat ? "Lần kiểm: OK" : "Lần kiểm: NG") : "Chưa đủ mẫu");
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
      preview || !(session ? canInspect : canWrite()) || measureSaving || measureLoading || switching ||
      (session ? $("gcFinishInspection").disabled : (!measureStandard ||
      measureStandard.ma_sp !== $("gcMeasureProduct").value.trim() || measureDay !== $("gcInspectionDate").value))
    )
      return;
    const assessment = session ? updateVisual() : null;
    const action = event.submitter?.dataset.decision || "AUTO";
    if (session && !assessment?.complete) return;
    if (session && assessment.failed && action === "AUTO" && !confirm("Kết quả NG. Xác nhận ghi sự cố chất lượng và dừng máy Gia công?")) return;
    measureSaving = true;
    const inputStates = [...$("gcMeasureForm").querySelectorAll("input,select,button,textarea")].map((el) => [
      el,
      el.disabled,
    ]);
    for (const [el] of inputStates) el.disabled = true;
    const button = $("gcSaveMeasure");
    button.disabled = true;
    try {
      const kq = measureEntry?.payload(!!session);
      const payload = kq ? {
        ma_sp: measureStandard.ma_sp,
        id_btk: measureStandard.id,
        ma_may: $("gcMachine").value,
        ca: $("gcShift").value,
        ngay_kiem: $("gcInspectionDate").value,
        co_mau_thuc_te: measureEntry.sampleCounts(),
        ...(!session ? await measureImport.prepareSave() : {}),
        kq,
      } : null;
      if (session) {
        await flushDraft();
        const assessment = updateVisual();
        if (!assessment.complete || (action === "CANH_BAO" && !assessment.failed)) throw Error("Kiểm tra lại nội dung phiên sau khi đồng bộ bản nháp.");
        const checked = groupReview(), evidence = await uploadEvidence();
        for (const [id,row] of Object.entries(checked)) row.photos = files.filter(file => file.group === id && file.uploaded).map(file => file.path);
        const result = await rpc("ipqc_gc_finish_shared",{p_id:session.id,p_version:session.draft_version,p_data:{
          measurement:measureEntry ? {id_btk:measureStandard.id,kq:measureEntry.payload(true),...(canWrite() ? await measureImport.prepareSave() : {})} : null,
          appearance:checked,handling:action,note:$("gcInspectionNote").value,evidence,recurrence,
        }});
        notify("Đã kết thúc kiểm tra · " + result + (action === "CANH_BAO" ? " · Cảnh báo sản xuất" : ""));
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
      const ks = r.kq.filter((k) => String(k.muc_no) === no && Number.isFinite(IpqcSpc.num(k.gia_tri))),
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
    const login = await MesAuth.requireAuth();
    rights = { ...(await IpqcBtkQc.quyen()), uid:login.user.id };
    canInspect = (await rpc("ipqc_gc_active_account")) === true;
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
