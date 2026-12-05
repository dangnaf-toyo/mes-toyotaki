/* QC Manager workspace for grouped NCP cases. Legacy case links retain their original workflow. */
const NcpQuality = (() => {
  const m = NcpQualityMetrics;
  const search = NcpQualitySearch;
  const evidence = NcpFormEvidence;
  const sources = ["Nội bộ", "Khách hàng", "IPQC", "IQC", "OQC", "Khác"];
  const statuses = { draft:"Chưa trả lời", returned:"Cần bổ sung", review:"Chờ duyệt", approved:"Đã duyệt",
    implementing:"Đang thực hiện", closed:"Hoàn thành", cancelled:"Đã hủy" };
  const dueLabels = { none:"Chưa có hạn", on_time:"Còn hạn", soon:"Sắp đến hạn", overdue:"Quá hạn" };
  const actionFields = { ps_tam_thoi:"Phát sinh · Tạm thời", ps_lau_dai:"Phát sinh · Lâu dài",
    lx_tam_thoi:"Lưu xuất · Tạm thời", lx_lau_dai:"Lưu xuất · Lâu dài" };
  const events = { opened:"Mở vấn đề", edited:"Cập nhật thông tin", case_updated:"Cập nhật phiếu",
    info_file_added:"Thêm minh chứng lỗi",info_file_removed:"Xóa minh chứng lỗi",
    draft:"Lưu nháp", submit:"Gửi duyệt", approve:"Đã duyệt", return:"Trả lại", start:"Bắt đầu thực hiện",
    close:"Hoàn thành", cancel:"Hủy vấn đề", reopen:"Mở lại", request_update:"Yêu cầu bổ sung" };
  const tabs = { dashboard:"Dashboard NCP", list:"Danh sách phiếu", create:"Mở phiếu mới", mine:"Đối sách của tôi" };
  const pageSize = 10;
  const state = { tab:"dashboard", page:0, manager:false, canOpen:false, people:[], cases:[], issues:[], events:[],
    products:[], departments:[], defects:[], legacy:[], legacyStatus:"loading", filters:{}, listFilters:{}, dashboardFilters:{}, month:m.date(new Date()).slice(0,7), query:"", matchedQuery:search.query(""),
    drill:null, detail:null };
  const issuesByCase = new Map();
  const peopleById = new Map();
  let actionAccess = { manager:false,roles:[],mine:[] };
  const casesById = new Map();
  let legacyRows = [];
  const productByCode = new Map();
  const modelAliases = new Map();
  let host, body, dialog, mountPromise, uid, loadingDetail = 0, lockedForm, searchTimer;
  const infoForms = "[data-edit-case],[data-edit-issue]";
  const baselines = new WeakMap();
  const infoValue = form => form.matches("[data-edit-case]") ? ticketPayload(form) :
    Object.fromEntries(Object.entries(issuePayload(form)).filter(([key]) => key !== "version"));
  const markSaved = form => baselines.set(form,JSON.stringify(infoValue(form)));
  const formDirty = form => baselines.has(form) &&
    (baselines.get(form) !== JSON.stringify(infoValue(form)) || evidence.hasPending(form));
  const infoDirty = (except = null) => detailOpen() &&
    [...dialog.querySelectorAll(infoForms)].some(form => form !== except && formDirty(form));
  const allowLeave = () => !infoDirty() || confirm("Thông tin phiếu NCP chưa lưu. Rời trang và bỏ thay đổi?");
  const esc = value => escapeHtml(String(value ?? ""));
  const showDate = value => value ? value.slice(0,10).split("-").reverse().join("/") : "—";
  const showTime = value => value ? new Date(value).toLocaleString("vi-VN", { timeZone:"Asia/Ho_Chi_Minh", hour12:false }) : "—";
  const today = () => m.date(new Date());
  const name = person => [person.code, person.name].filter(Boolean).join(" · ");
  const personName = id => peopleById.get(id)?.name || "Tài khoản MES";
  const personLabel = id => {
    const person = peopleById.get(id);
    return person ? name(person) : "Tài khoản MES";
  };
  const normalize = search.normalize;
  const uniq = values => [...new Set(values.filter(Boolean))];
  const data = (selector, root = host) => root.querySelector(selector);
  // T431: câu lỗi dễ hiểu; lỗi kỹ thuật (tiếng Anh, mã 42501…) thu vào "Chi tiết kỹ thuật".
  const errorText = error => {
    const msg = error?.message || String(error || "");
    if (/[àáạảãâầấậẩẫăằắặẳẵèéẹẻẽêềếệểễìíịỉĩòóọỏõôồốộổỗơờớợởỡùúụủũưừứựửữỳýỵỷỹđ]/i.test(msg) &&
      !/\b(relation|column|function|violates|syntax)\b/i.test(msg)) return msg;
    if (error?.code === "42501" || /permission denied|row-level security|not authorized|unauthorized|jwt/i.test(msg))
      return "Bạn không có quyền thực hiện thao tác này.";
    if (/failed to fetch|networkerror|network|timeout/i.test(msg)) return "Mất kết nối mạng. Kiểm tra mạng rồi thử lại.";
    return "Không thực hiện được. Thử lại hoặc báo quản trị hệ thống.";
  };
  const note = (text, root) => {
    const box = data("[data-message]",root);
    if (!box) return;
    const isError = !!text && typeof text === "object";
    const message = isError ? errorText(text) : text;
    box.hidden = !message;
    box.textContent = message || "";
    const detail = isError ? text.message || String(text) : "";
    if (detail && detail !== message) {
      const more = document.createElement("details");
      more.innerHTML = "<summary>Chi tiết kỹ thuật</summary>";
      more.append(document.createTextNode(detail));
      box.append(more);
    }
  };
  // T431: chi tiết phiếu hiện ngay trong tab (thay hộp thoại), nút "← Danh sách" để quay lại.
  const detailOpen = () => !!dialog && !dialog.hidden;
  function showDetail() {
    dialog.hidden = false;
    body.hidden = true;
    host.scrollIntoView({ block:"start" });
  }
  function closeDetail() {
    if (!dialog) return;
    dialog.hidden = true;
    body.hidden = false;
    state.detail = null;
  }
  const rpc = async (name,args) => {
    const { data, error } = await sb.rpc(name,args);
    if (error) throw error;
    return data;
  };
  async function read(table, order, opts = {}) {
    const { data, error } = await sbTaiHet(() => {
      let query = sb.from(table).select(opts.columns || "*").order(order);
      if (opts.key) query = query.eq(opts.key,opts.value);
      return query;
    });
    if (error) throw error;
    return data || [];
  }
  const button = (label, attrs, primary = false) => '<button type="button" class="btn ' +
    (primary ? 'btn-primary' : 'btn-outline') + '" ' + attrs + '>' + esc(label) + '</button>';
  const select = (key,label,options,value,empty = "") => '<label>' + esc(label) + '<select name="' + key + '">' +
    (empty ? '<option value="">' + esc(empty) + '</option>' : '') + options.map(option => {
      const [val,text] = Array.isArray(option) ? option : [option,option];
      return '<option value="' + esc(val) + '"' + (val === value ? ' selected' : '') + '>' + esc(text) + '</option>';
    }).join("") + '</select></label>';
  const input = (key,label,value,type = "text",extras = "") => '<label>' + esc(label) +
    '<input name="' + key + '" type="' + type + '" value="' + esc(value) + '" ' + extras + '></label>';
  const area = (key,label,value,attributes = "") => '<label>' + esc(label) + '<textarea name="' + key +
    '" rows="2" ' + attributes + '>' + esc(value) + '</textarea></label>';
  const marker = (label,tone = "blue") => '<span class="nqm-chip" data-tone="' + tone + '" title="' + esc(label) + '">' + esc(label) + '</span>';
  const statusTones = { draft:"gray",returned:"orange",review:"orange",approved:"orange",implementing:"blue",closed:"green",cancelled:"gray" };
  const legacyTones = { da_cach_ly:"orange",dang_loc:"blue",cho_quyet_dinh:"orange",dang_sua:"blue",cho_duyet_phe:"orange",dong:"green" };
  const statusChip = status => marker(statuses[status] || status,statusTones[status] || "blue");
  function caseBadge(ticket,all) {
    if (ticket.legacy) {
      const status = ticket.legacyStatus;
      return marker(NCP_TRANG_THAI_LABEL[status] || statuses[all[0].status],legacyTones[status] || "gray") +
        (ticket.legacyApproval === "cho_duyet" && status !== "cho_duyet_phe" ? textLine("Chờ duyệt đối sách","nqm-muted") : "");
    }
    const active = uniq(all.filter(i => !m.terminal(i.status)).map(i => i.status));
    return statusChip(active.length === 1 ? active[0] : caseStatus(all)) +
      (active.length > 1 && active.includes("review") ? textLine("Có vấn đề chờ duyệt","nqm-muted") : "");
  }
  const deadlineTone = key => key === "overdue" ? "red" : key === "soon" ? "orange" : "gray";
  const dueChip = issue => {
    const key = issue.legacyDeadline ? legacyDeadlineKey(issue.legacyDeadline) : m.deadline(issue,today());
    return key && key !== "none" ? marker(dueLabels[key],deadlineTone(key)) : "";
  };

  const peopleChoices = () => state.people.map(p => [p.uid,name(p)]);
  const roleChoices = () => (actionAccess.roles || []).map(code => [code,evidence.roleLabel(code)]);
  const deptChoices = () => state.departments.map(d => [d,d]);
  const isDepartment = key => key === "departments" || key === "related_departments";
  const selected = (root,key) => [...root.querySelectorAll('[data-picker="' + key + '"] [data-picked]')].map(i => i.dataset.picked);
  function chip(value,label) {
    return '<span class="nqm-selected" data-picked="' + esc(value) + '"><span>' + esc(label) + '</span>' +
      '<button type="button" data-unpick aria-label="' + esc("Bỏ chọn " + label) + '">×</button></span>';
  }
  function multiple(key,label,options,values = []) {
    const choices = new Map(options);
    return '<div class="nqm-picker" data-picker="' + key + '"><span>' + esc(label) + '</span>' +
      '<div class="nqm-pick-field"><div class="nqm-picks">' +
      values.map(value => chip(value,choices.get(value) || (isDepartment(key) ? value : personLabel(value)))).join("") +
      '</div><button type="button" data-open-picker aria-expanded="false" aria-label="' + esc(label) +
      '">Chọn</button></div><div class="nqm-pick-menu" hidden>' +
      '<input type="search" data-picker-search aria-label="Tìm ' + esc(label) + '" placeholder="Tìm theo tên hoặc mã">' +
      '<div class="nqm-pick-options" data-options></div></div></div>';
  }
  function filterPicker(picker) {
    const query = normalize(data("[data-picker-search]",picker).value);
    const key = picker.dataset.picker;
    const picked = new Set([...picker.querySelectorAll("[data-picked]")].map(node => node.dataset.picked));
    const options = (key === "roles" ? roleChoices() : isDepartment(key) ? deptChoices() : peopleChoices()).filter(([value,label]) =>
      !picked.has(value) && normalize(label).includes(query));
    data("[data-options]",picker).innerHTML = options.map(([value,label]) =>
      button(label,'data-pick="' + esc(value) + '"')).join("") || '<p class="nqm-muted">Không còn mục phù hợp</p>';
  }
  function closePicker(picker) {
    data(".nqm-pick-menu",picker).hidden = true;
    data("[data-open-picker]",picker).setAttribute("aria-expanded","false");
    data("[data-options]",picker).replaceChildren();
  }
  function togglePicker(picker) {
    const menu = data(".nqm-pick-menu",picker);
    if (!menu.hidden) { closePicker(picker); return; }
    const input = data("[data-picker-search]",picker);
    input.value = "";
    filterPicker(picker);
    menu.hidden = false;
    data("[data-open-picker]",picker).setAttribute("aria-expanded","true");
    input.focus();
  }
  const field = (root,key) => root.querySelector('[name="' + key + '"]')?.value.trim() || "";
  const caseOf = issue => casesById.get(issue.case_id) || {};
  const actionOwners = issue => Object.values(issue.actions || {}).flatMap(rows=>rows.flatMap(row=>row.owners || []));
  const actionAssigned = row => (row.owners || []).includes(uid) || (row.roles || []).some(role => (actionAccess.mine || []).includes(role));
  const assignedIssue = issue => Object.values(issue.actions || {}).some(rows => rows.some(actionAssigned));
  const teams = (issue,ticket = caseOf(issue)) => uniq([...(ticket.handlers || []),...(ticket.responders || []),
    ...(issue.handlers || []),...(issue.responders || []),...actionOwners(issue)]);
  const productsOf = issue => (issue.products || []).flatMap(p => [p.code,p.name,p.model]).filter(Boolean);
  const modelKeys = issue => (issue.products || []).map(p => p.model || p.code || p.name).filter(Boolean);
  const deptsOf = issue => uniq([...(issue.departments || []),...(issue.related_departments || [])]);
  const caseIssues = id => issuesByCase.get(id) || [];
  const isEditor = ticket => state.manager || ticket.opened_by === uid;
  const canReply = (ticket,issue) => isEditor(ticket) || (ticket.responders || []).includes(uid) || (issue.responders || []).includes(uid);
  const canHandle = (ticket,issue) => isEditor(ticket) || (ticket.handlers || []).includes(uid) || (issue.handlers || []).includes(uid);
  function ownIssues() {
    return state.issues.filter(i => teams(i).includes(uid) || assignedIssue(i) || (i.status === "review" && state.manager));
  }
  function ownLegacy() {
    const person = state.people.find(p => p.uid === uid);
    const aliases = person ? [person.code,person.name,person.code + "_" + person.name].filter(Boolean).map(normalize) : [];
    return legacyRows.filter(({all}) => all[0].legacyPeople.some(label => aliases.includes(normalize(label))) ||
      (all[0].status === "review" && state.manager));
  }
  function refreshTasks() {
    const count = ownIssues().filter(i => {
      const c = caseOf(i);
      return (["draft","returned"].includes(i.status) && (canReply(c,i) || assignedIssue(i))) ||
        (i.status === "review" && state.manager) || (["approved","implementing"].includes(i.status) &&
          (canHandle(c,i) || assignedIssue(i)));
    }).length + ownLegacy().filter(({all})=>!m.terminal(all[0].status)).length;
    data('[data-tab="mine"]').textContent = tabs.mine + " (" + count + ")";
  }
  async function reload() {
    [state.cases,state.issues,state.events] = await Promise.all([
      read("ncp_m_case","id"),read("ncp_m_issue","id"),
      read("ncp_m_event","id",{ columns:"id,issue_id,at,actor_name,action,old_status,status,snapshot,note" }),
    ]);
    casesById.clear();
    for (const ticket of state.cases) casesById.set(ticket.id,ticket);
    issuesByCase.clear();
    for (const issue of state.issues) {
      const items = issuesByCase.get(issue.case_id) || [];
      items.push(issue);
      issuesByCase.set(issue.case_id,items);
    }
    refreshTasks();
  }
  function setTab(tab) {
    if (!tabs[tab]) return;
    clearTimeout(searchTimer);
    if (state.tab === "list") state.listFilters = state.filters;
    if (state.tab === "dashboard") state.dashboardFilters = state.filters;
    state.filters = tab === "dashboard" ? state.dashboardFilters : state.listFilters;
    state.tab = tab;
    state.page = 0;
    for (const b of host.querySelectorAll("[data-tab]")) b.setAttribute("aria-pressed",String(b.dataset.tab === tab));
    render();
  }
  function refreshOptions() {
    for (const product of state.products) {
      productByCode.set(identifier(product.ma_sp),product);
      const model = identifier(product.ma_sp_khach_hang);
      if (!model) continue;
      const matches = modelAliases.get(model) || [];
      matches.push(product);
      modelAliases.set(model,matches);
    }
    data("#nqm-product-codes").innerHTML = state.products.flatMap(p => {
      const model = p.ma_sp_khach_hang;
      const codes = model && modelAliases.get(identifier(model))?.length === 1 && identifier(model) !== identifier(p.ma_sp) ? [p.ma_sp,model] : [p.ma_sp];
      const label = [p.ma_sp,p.ten_sp,p.ten_khach_hang].filter(Boolean).join(" · ");
      return codes.map(code => '<option value="' + esc(code) + '" label="' + esc(label) + '"></option>');
    }).join("");
    data("#nqm-defects").innerHTML = state.defects.map(d => '<option value="' + esc(defectLabel(d)) + '"></option>').join("") +
      '<option value="Lỗi khác"></option>';
  }
  async function start() {
    const session = await MesAuth.getSession();
    if (!session?.user?.id) {
      body.textContent = "Đăng nhập MES để quản lý phiếu NCP.";
      return;
    }
    uid = session.user.id;
    actionAccess = await rpc("ncp_m_action_context") || actionAccess;
    [state.manager,state.canOpen,state.people,state.products,state.departments,state.defects] = await Promise.all([
      rpc("ncp_m_manager"),rpc("ncp_m_open_role"),rpc("ncp_m_people"),
      read("master_products","ma_sp",{ columns:"ma_sp,ten_sp,ma_sp_khach_hang,ma_khach_hang,ten_khach_hang" }),
      rpc("ncp_m_departments"),MesQcFields.loadDefects(),
    ]);
    state.people = (state.people || []).sort((a,b) => name(a).localeCompare(name(b),"vi"));
    for (const person of state.people) peopleById.set(person.uid,person);
    state.departments = uniq(state.departments || []);
    state.defects = state.defects.filter(row => row.is_active && (row.processes || []).length && row.ma_loi !== "Z99")
      .sort((a,b) => a.sort_order - b.sort_order || a.code.localeCompare(b.code));
    refreshOptions();
    legacyRows = state.legacy.map(legacyRow);
    data('[data-tab="create"]').hidden = !state.canOpen;
    await reload();
    setTab("dashboard");
    const params = new URLSearchParams(location.search);
    if (params.get("ncp_case")) await openDetail(params.get("ncp_case"),params.get("ncp_issue"));
  }
  function mount() {
    if (mountPromise) return mountPromise;
    host = document.getElementById("ncp-quality");
    if (!host) return;
    host.innerHTML = '<nav class="nqm-tabs" aria-label="Điều hướng NCP">' + Object.entries(tabs).map(([key,label]) =>
      button(label,'data-tab="' + key + '" aria-pressed="false"')).join("") +
      '</nav>' +
      '<div class="nqm-error" data-message role="alert" hidden></div><div data-body><p class="nqm-empty" role="status">Đang tải phiếu NCP…</p></div>' +
      '<datalist id="nqm-product-codes"></datalist><datalist id="nqm-defects"></datalist><datalist id="nqm-isolation-cases"></datalist><section id="ncp-quality-dialog" class="nqm-detail" hidden></section>';
    body = data("[data-body]");
    dialog = data("#ncp-quality-dialog");
    dialog.addEventListener("toggle",event => {
      const panel = event.target;
      const owner = panel.closest("[data-response]");
      if (owner && panel.open && panel.hasAttribute("data-action-history"))
        evidence.loadHistory(panel,owner.dataset.response,false,personName);
    },true);
    host.addEventListener("click",click);
    evidence.mount(host,path => showEvidence(path.split("/")[0]));
    host.addEventListener("ncp-evidence-change",event => {
      const form = event.target.closest("[data-attach]");
      if (form) data("[data-ef-save]",form).hidden = !evidence.hasPending(form);
    });
    function closeOtherPickers(event) {
      for (const menu of host.querySelectorAll(".nqm-pick-menu:not([hidden])")) {
        const picker = menu.closest("[data-picker]");
        if (!picker.contains(event.target)) closePicker(picker);
      }
    }
    document.addEventListener("click",closeOtherPickers);
    document.addEventListener("focusin",closeOtherPickers);
    host.addEventListener("keydown",event => {
      const picker = event.target.closest("[data-picker]");
      if (event.key !== "Escape" || !picker || data(".nqm-pick-menu",picker).hidden) return;
      closePicker(picker);
      data("[data-open-picker]",picker).focus();
    });
    window.addEventListener("beforeunload",event => {
      if (!infoDirty()) return;
      event.preventDefault();
      event.returnValue = "";
    });
    host.addEventListener("submit",submit);
    host.addEventListener("change",change);
    host.addEventListener("input",onInput);
    host.addEventListener("invalid",event => {
      for (let node = event.target.parentElement; node && node !== host; node = node.parentElement) {
        if (node.tagName === "DETAILS") node.open = true;
      }
    },true);
    mountPromise = start().catch(e => {
      note(e,host);
      body.innerHTML = emptyState("Chưa tải được NCP. Vui lòng tải lại trang.");
    });
    return mountPromise;
  }

  function fold(label,attributes,summary,content) {
    return '<details class="nqm-fold" ' + attributes + '><summary><span>' + esc(label) +
      '</span><small data-summary>' + esc(summary) + '</small></summary><div class="nqm-fold-content">' + content + '</div></details>';
  }
  function productRow(product = {}, removable = false) {
    return '<div class="nqm-product" data-product>' +
      input("code","Mã sản phẩm / model",product.code,"text",'list="nqm-product-codes" maxlength="100" placeholder="Chọn hoặc nhập tự do"') +
      fold("Tên sản phẩm, model riêng","data-product-extra",[product.name,product.model].filter(Boolean).join(" · "),
        '<div class="nqm-fields">' + input("name","Tên sản phẩm",product.name,"text",'maxlength="300"') +
        input("model","Model",product.model,"text",'maxlength="100"') + '</div>') +
      (removable ? button("Bỏ sản phẩm","data-remove-product") : "") + '</div>';
  }
  const caseSummary = ticket => [ticket.reference && "Tham chiếu " + ticket.reference, ticket.note && "Có ghi chú chung"].filter(Boolean).join(" · ");
  const identifier = value => String(value ?? "").trim().toLowerCase();
  function catalogProduct(value) {
    const key = identifier(value);
    if (!key) return {};
    const exact = productByCode.get(key);
    if (exact) return { product:exact };
    const aliases = modelAliases.get(key) || [];
    return aliases.length === 1 ? { product:aliases[0] } : { ambiguous:aliases.length > 1 };
  }
  function applyProduct(row) {
    const modelInput = data('[name="model"]',row);
    const codeInput = data('[name="code"]',row);
    const nameInput = data('[name="name"]',row);
    codeInput.setCustomValidity("");
    modelInput.setCustomValidity("");
    if (row.dataset.catalogCode && identifier(row.dataset.catalogCode) !== identifier(codeInput.value)) {
      if (modelInput.value === modelInput.dataset.filled) modelInput.value = "";
      if (nameInput.value === nameInput.dataset.filled) nameInput.value = "";
      delete row.dataset.catalogCode;
    }
    const { product,ambiguous } = catalogProduct(codeInput.value || modelInput.value);
    if (ambiguous) {
      (codeInput.value ? codeInput : modelInput).setCustomValidity("Model khớp nhiều sản phẩm. Chọn mã sản phẩm MES cụ thể.");
      return;
    }
    if (!product) return;
    codeInput.value = product.ma_sp;
    row.dataset.catalogCode = product.ma_sp;
    nameInput.dataset.filled = nameInput.value = product.ten_sp || "";
    modelInput.dataset.filled = modelInput.value = product.ma_sp_khach_hang || product.ma_sp;
  }
  function customersFor(products,customer) {
    const known = products.map(p => catalogProduct(p.code || p.model).product).filter(Boolean);
    const codes = uniq(known.map(p => identifier(p.ma_khach_hang)));
    const names = uniq(known.map(p => identifier(p.ten_khach_hang)));
    const required = known.find(p => p.ten_khach_hang)?.ten_khach_hang || known.find(p => p.ma_khach_hang)?.ma_khach_hang || "";
    if (codes.length > 1 || names.length > 1) {
      return { error:"Các model trên phiếu khách hàng phải thuộc cùng một khách hàng. Kiểm tra lại danh sách model." };
    }
    if (required && customer && ![...codes,...names].includes(identifier(customer))) {
      return { required,error:"Khách hàng của phiếu không khớp với khách hàng trong danh mục model." };
    }
    return { required };
  }
  function syncCustomer(form) {
    if (!form?.matches("[data-create],[data-edit-case]")) return;
    const section = data("[data-case-fields]",form);
    const input = data('[name="customer"]',section);
    const source = field(section,"source");
    const products = form.matches("[data-create]")
      ? [...form.querySelectorAll("[data-product]")].map(row => ({ code:field(row,"code"),model:field(row,"model") }))
      : caseIssues(state.detail).flatMap(issue => issue.products || []);
    const manual = input.dataset.auto === "1" ? "" : input.value;
    const unchangedHistory = form.matches("[data-edit-case]") && source === state.cases.find(c => c.id === state.detail)?.source &&
      identifier(input.value) === identifier(state.cases.find(c => c.id === state.detail)?.customer);
    const result = customersFor(products,source === "Khách hàng" ? manual : "");
    if (!unchangedHistory && !result.error && result.required && (source === "Khách hàng" || !manual)) {
      input.value = result.required;
      input.dataset.auto = "1";
    } else if (!result.error && !result.required && input.dataset.auto === "1") {
      input.value = "";
      delete input.dataset.auto;
    }
    const conflict = source === "Khách hàng" && !unchangedHistory ? result.error || "" : "";
    input.readOnly = source === "Khách hàng" && !!result.required && !result.error;
    input.setCustomValidity(conflict);
    const hint = data("[data-customer-hint]",section);
    hint.textContent = conflict || (input.dataset.auto && input.value ? "Từ danh mục sản phẩm" : "");
    hint.classList.toggle("nqm-invalid",!!conflict);
    showCustomer(section);
  }
  function defectLabel(defect) {
    const code = defect.ma_loi || defect.code;
    return defect.label.startsWith(code + " ") ? defect.label : code + " · " + defect.label;
  }
  function defectMatch(value) {
    const key = normalize(value);
    if (!key) return null;
    const matches = state.defects.filter(defect => [defectLabel(defect),defect.label,defect.ma_loi,defect.code]
      .some(label => normalize(label) === key));
    return matches.length === 1 ? matches[0] : null;
  }
  function defectField(title = "") {
    const standard = defectMatch(title);
    const other = title && !standard;
    return '<div data-defect>' + input("defect","Tên lỗi / vấn đề *",standard ? defectLabel(standard) : other ? "Lỗi khác" : "",
      "text",'list="nqm-defects" required autocomplete="off" placeholder="Tìm theo mã hoặc tên lỗi"') +
      '<div data-other-title' + (other ? "" : " hidden") + '>' +
      input("other_title","Tên lỗi thực tế",other ? title : "","text",other ? 'required maxlength="300"' : 'disabled maxlength="300"') +
      '</div><input type="hidden" name="original_title" value="' + esc(standard ? title : "") + '"></div>';
  }
  function selectedDefect(row) {
    const value = field(row,"defect");
    if (normalize(value) === "loi khac") return field(row,"other_title");
    const match = defectMatch(value);
    if (!match) return "";
    const original = field(row,"original_title");
    return defectMatch(original) === match ? original : defectLabel(match);
  }
  function validateDefect(input) {
    const other = normalize(input.value) === "loi khac";
    const wrapper = data("[data-other-title]",input.closest("[data-defect]"));
    const title = data("input",wrapper);
    wrapper.hidden = !other;
    title.disabled = !other;
    title.required = other;
    const match = defectMatch(input.value);
    input.setCustomValidity(!input.value.trim() || other || match ? "" : "Chọn lỗi trong danh mục hoặc chọn Lỗi khác.");
    return match;
  }
  function caseExtra(ticket = {}) {
    return '<div class="nqm-fields" data-case-extra>' + input("reference","Số tham chiếu / khiếu nại",ticket.reference) +
      area("note","Ghi chú chung",ticket.note) + '</div>';
  }
  function caseFields(ticket = {}) {
    const source = ticket.source || "Nội bộ", optionalCustomer = source === "Nội bộ" && !ticket.customer;
    return '<div class="nqm-fields nqm-general" data-case-fields>' + select("source","Nguồn phát sinh",sources,source) +
      '<div data-customer-field' + (optionalCustomer ? " hidden" : "") + '>' + input("customer","Khách hàng",ticket.customer) +
      '<small data-customer-hint class="nqm-muted" aria-live="polite"></small></div>' +
      '<div data-customer-option' + (optionalCustomer ? "" : " hidden") + '>' + button("Thêm khách hàng","data-add-customer") + '</div>' +
      multiple("caseHandlers","Người xử lý chung",peopleChoices(),ticket.handlers) +
      multiple("caseResponders","Người trả lời đối sách chung",peopleChoices(),ticket.responders) + '</div>';
  }
  function issueMain(issue = {},editing = false) {
    return '<div class="nqm-fields nqm-issue-main" data-issue-fields>' + defectField(issue.title) +
      multiple("departments","Bộ phận phát sinh",deptChoices(),issue.departments) +
      input("due_on","Hạn trả lời",issue.due_on,"date") +
      '<div class="nfe-evidence-area nqm-wide" data-evidence-area>' + area("description","Nội dung vấn đề",issue.description) +
      evidence.markup("defect",true,{pendingOnly:!editing,deferRemove:editing}) + '</div>' +
      '<div class="nqm-products"><div data-products>' + (issue.products?.length ? issue.products : [{}]).map((product,i)=>productRow(product,i>0)).join("") +
      '</div>' + button("+ Sản phẩm/model","data-add-product") + '</div></div>';
  }
  const issueExtraKeys = ["lots","suspect_qty","reference_ng_qty","isolation_location","isolation_case","note"];
  const assignmentSummary = issue => [
    issue.handlers?.length && issue.handlers.length + " người xử lý riêng",
    issue.responders?.length && issue.responders.length + " người trả lời riêng",
  ].filter(Boolean).join(" · ");
  function issueExtraSummary(issue) {
    return [
      issue.lots?.length && "LOT " + issue.lots.join(", "),
      (issue.suspect_qty != null && issue.suspect_qty !== "") && "Cách ly " + issue.suspect_qty,
      (issue.reference_ng_qty != null && issue.reference_ng_qty !== "") && "NG " + issue.reference_ng_qty,
      issue.isolation_location,issue.isolation_case,issue.related_departments?.join(", "),assignmentSummary(issue),
      issue.note && "Có ghi chú",
    ].filter(Boolean).join(" · ");
  }
  function issueExtra(issue = {}) {
    return '<div class="nqm-fields" data-extra-fields>' + input("lots","LOT (ngăn cách bằng dấu phẩy)",(issue.lots || []).join(", ")) +
      multiple("related_departments","Bộ phận liên quan",deptChoices(),issue.related_departments) +
      input("suspect_qty","SL nghi vấn cần cách ly",issue.suspect_qty,"number",'min="0" step="0.001"') +
      input("reference_ng_qty","SL NG tham khảo",issue.reference_ng_qty,"number",'min="0" step="0.001"') +
      input("isolation_location","Vị trí cách ly",issue.isolation_location) +
      input("isolation_case","Số phiếu cách ly thực tế (nếu có)",issue.isolation_case,"text",'list="nqm-isolation-cases"') +
      area("note","Ghi chú vấn đề",issue.note) + '</div>' +
      fold("Phân công riêng","data-assignment",assignmentSummary(issue),'<div class="nqm-fields">' +
        multiple("handlers","Người xử lý vấn đề",peopleChoices(),issue.handlers) +
        multiple("responders","Người trả lời vấn đề",peopleChoices(),issue.responders) + '</div>');
  }
  function issueFields(issue = {},editing = false) {
    return issueMain(issue,editing) + fold("Thông tin bổ sung","data-issue-extra",issueExtraSummary(issue),issueExtra(issue));
  }
  function ticketPayload(form) {
    const row = data("[data-case-fields]",form);
    const extra = data("[data-case-extra]",form);
    return { customer:field(row,"customer"),source:field(row,"source"),reference:field(extra,"reference"),note:field(extra,"note"),
      handlers:selected(row,"caseHandlers"),responders:selected(row,"caseResponders") };
  }
  function extraPayload(extra) {
    const values = Object.fromEntries(issueExtraKeys.map(key=>[key,field(extra,key)]));
    for (const key of ["related_departments","handlers","responders"]) values[key] = selected(extra,key);
    values.lots = values.lots.split(",").map(l => l.trim()).filter(Boolean);
    return values;
  }
  function issuePayload(row, extra = data("[data-issue-extra]",row)) {
    const values = extraPayload(extra);
    values.title = selectedDefect(row);
    for (const key of ["description","due_on"]) values[key] = field(row,key);
    values.departments = selected(row,"departments");
    values.products = [...row.querySelectorAll("[data-product]")].map(product => ({
      code:field(product,"code"),name:field(product,"name"),model:field(product,"model"),
    })).filter(p => p.code || p.name || p.model);
    if (row.dataset.version) values.version = +row.dataset.version;
    return values;
  }
  function newIssueExtra(row) {
    return data('[data-extra-for="' + row.dataset.newIssue + '"]',row.closest("form"));
  }
  function issuePreview(issue) {
    return [modelKeys(issue).join(", "),issue.departments?.join(", "),issue.due_on && "Hạn " + showDate(issue.due_on)].filter(Boolean).join(" · ");
  }
  function refreshIssuePreview(row) {
    const title = selectedDefect(row) || "Vấn đề mới";
    data("[data-issue-title]",row).textContent = title;
    data("[data-issue-preview]",row).textContent = issuePreview(issuePayload(row,newIssueExtra(row)));
    data(":scope > summary > span",newIssueExtra(row)).textContent = title;
  }
  function addIssue(form,issue = {},after = null) {
    const key = crypto.randomUUID();
    for (const previous of form.querySelectorAll("[data-new-issue][open]")) {
      if (selectedDefect(previous)) previous.open = false;
    }
    const markup = '<details class="nqm-issue nqm-entry" data-new-issue="' + key + '" open><summary><span data-issue-title>' +
      esc(issue.title || "Vấn đề mới") + '</span><small data-issue-preview>' + esc(issuePreview(issue)) + '</small></summary>' + issueMain(issue) +
      '<div class="nqm-actions">' + button("Sao chép","data-copy-issue") + button("Xóa dòng","data-remove-issue") +
      button("Thu gọn","data-collapse-issue") + '</div></details>';
    const extra = fold(issue.title || "Vấn đề mới",'data-issue-extra data-extra-for="' + key + '"',issueExtraSummary(issue),issueExtra(issue));
    if (after) {
      after.insertAdjacentHTML("afterend",markup);
      newIssueExtra(after).insertAdjacentHTML("afterend",extra);
    } else {
      data("[data-new-issues]",form).insertAdjacentHTML("beforeend",markup);
      data("[data-new-extras]",form).insertAdjacentHTML("beforeend",extra);
    }
    updateSupplementSummary(form);
    syncCustomer(form);
  }
  function renderCreate() {
    body.dataset.view = "create";
    body.innerHTML = '<form class="nqm-create" data-create><section class="nqm-form-section"><h3>A. Thông tin chung</h3>' + caseFields() +
      '</section><section class="nqm-form-section"><div class="nqm-heading"><h3>B. Danh sách vấn đề</h3>' +
      button("+ Thêm vấn đề","data-add-issue") + '</div><div data-new-issues></div></section>' +
      fold("C. Thông tin bổ sung","data-case-supplement","",caseExtra() + '<div data-new-extras></div>') +
      '<div class="nqm-actions nqm-save nqm-form-foot"><button class="btn btn-primary">Lưu phiếu</button></div></form>';
    const form = data("[data-create]",body);
    form.dataset.request = crypto.randomUUID();
    addIssue(form);
  }
  function updateSupplementSummary(form) {
    const payload = ticketPayload(form);
    const group = data("[data-case-supplement]",form);
    if (!group) return;
    const count = [...form.querySelectorAll("[data-extra-for]")].filter(panel=>issueExtraSummary(extraPayload(panel))).length;
    data(":scope > summary [data-summary]",group).textContent = [caseSummary(payload),count ? count + " vấn đề có bổ sung" : ""].filter(Boolean).join(" · ");
  }
  const answerOptions = [["answered","Đã trả lời"],["waiting","Chưa trả lời"]];
  function mainFilters() {
    return [["department","Bộ phận",state.departments],["source","Nguồn phát sinh",["Nội bộ","Khách hàng"]],
      ["answer","Trả lời đối sách",answerOptions]];
  }
  function filterSpecs(dashboard) {
    return [
      ...(dashboard ? [] : [["month","Tháng/năm","month"],["dueFrom","Hạn đối sách từ","date"],["dueTo","Hạn đối sách đến","date"]]),
      ["from","Từ ngày","date"],["to","Đến ngày","date"],
      ["customer","Khách hàng","text"],["model","Model / mã sản phẩm","text"],
      ["assignee","Người đảm nhiệm",peopleChoices()],
      ...(dashboard ? [["department","Bộ phận",state.departments],["sourceDetail","Nguồn phát sinh",sources],
        ["answer","Trả lời đối sách",answerOptions]] : [["sourceDetail","Nguồn phát sinh chi tiết",sources]]),
      ["status","Trạng thái xử lý",Object.entries(statuses)],
      ["approval","Phê duyệt",[["review","Chờ duyệt"],["approved","Đã duyệt"],["returned","Trả lại"],["draft","Chưa gửi"]]],
      ["due","Thời hạn",Object.entries(dueLabels)],["sort","Sắp xếp",[["","Mới nhất"],["due","Hạn gần nhất"],["number","Số phiếu"]]],
    ];
  }
  function filtersHTML(dashboard) {
    const fields = filterSpecs(dashboard).map(([key,label,option]) => typeof option === "string"
      ? input(key,label,state.filters[key],option) : select(key,label,option,state.filters[key] || "",key === "sort" ? "" : "Tất cả"));
    return '<div class="nqm-controls"><div class="nqm-toolbar">' +
      (dashboard ? '<label class="nqm-month"><span>Tháng/năm</span><input type="month" data-report-month value="' + esc(state.month) + '"></label>' : "") +
      '<form class="nqm-search" data-search><input name="q" type="search" aria-label="Tìm phiếu NCP" ' +
      'placeholder="Tìm số phiếu, model, ngày, tên lỗi..." value="' + esc(state.query) + '">' +
      button("×",'data-clear-search aria-label="Xóa nội dung tìm kiếm"' + (state.query ? "" : " hidden")) + '</form>' +
      (dashboard ? "" : '<div class="nqm-main-filters" data-main-filters>' + mainFilters().map(([key,label,options]) =>
        select(key,label,options,state.filters[key] || "","Tất cả")).join("") + '</div>') +
      '<button type="button" class="btn btn-outline nqm-filter-toggle" data-toggle-filters aria-expanded="false" aria-controls="nqm-filter-panel">' +
      'Bộ lọc<span data-filter-count hidden></span></button></div>' +
      '<form id="nqm-filter-panel" data-filter hidden><div class="nqm-filters">' + fields.join("") +
      '</div><div class="nqm-actions"><button class="btn btn-primary">Áp dụng</button>' +
      button("Xóa bộ lọc","data-clear-filter") + '</div></form>' +
      '<div class="nqm-active-filters" data-active-filters hidden></div></div>';
  }
  function syncFilters(dashboard) {
    const chips = filterSpecs(dashboard).flatMap(([key,label,option]) => {
      const value = state.filters[key];
      if (!value) return [];
      let display = value;
      if (Array.isArray(option)) display = option.find(item => Array.isArray(item) && item[0] === value)?.[1] || value;
      if (option === "date") display = showDate(value);
      if (option === "month") display = value.split("-").reverse().join("/");
      return [button(label + ": " + display + " ×",'data-remove-filter="' + key + '" aria-label="' + esc("Xóa lọc " + label + ": " + display) + '"')];
    });
    const slot = data("[data-active-filters]",body);
    slot.innerHTML = chips.join("");
    slot.hidden = !chips.length;
    const count = data("[data-filter-count]",body);
    count.textContent = chips.length;
    count.hidden = !chips.length;
  }
  function showView(view,markup) {
    if (body.dataset.view !== view) {
      body.dataset.view = view;
      body.innerHTML = (view === "drill" ? "" : filtersHTML(view === "dashboard")) + '<div data-results></div>';
    }
    if (view !== "drill") {
      for (const filter of body.querySelectorAll("[data-main-filters] select")) filter.value = state.filters[filter.name] || "";
      syncFilters(view === "dashboard");
    }
    const results = data("[data-results]",body);
    results.innerHTML = markup;
    return results;
  }
  function showFilters(open) {
    const form = data("[data-filter]",body);
    if (!form) return;
    form.hidden = !open;
    data("[data-toggle-filters]",body).setAttribute("aria-expanded",String(open));
  }
  function windowDates(defaultMonth) {
    const f = state.filters;
    const month = defaultMonth ? state.month : f.month;
    const start = month ? month + "-01" : "";
    const last = month ? new Date(Date.UTC(+month.slice(0,4),+month.slice(5,7),0)).toISOString().slice(0,10) : "";
    return [f.from || start,f.to || last];
  }
  const answered = issue => issue.legacyAnswered ?? m.replied(issue.status);
  function matches(issue,ticket,asOf,forList = false) {
    const f = state.filters;
    const people = teams(issue,ticket);
    const legacyLabels = issue.legacyPeople || [];
    const product = productsOf(issue);
    const approval = ["implemented","implementing","closed"].includes(issue.status) ? "approved" : issue.status;
    const target = [ticket.number,ticket.title,ticket.reference,ticket.customer,ticket.searchCustomer,ticket.opened_name,issue.title,issue.description,
      ...product,...deptsOf(issue),...people.map(personLabel),...legacyLabels];
    const dates = [ticket.opened_at,ticket.occurred_at,issue.opened_at,issue.occurred_at].filter(value=>value && Number.isFinite(Date.parse(value))).map(m.date);
    const assignee = state.people.find(p => p.uid === f.assignee);
    return search.matches(state.matchedQuery,target,dates) &&
      (!f.customer || normalize(ticket.customer).includes(normalize(f.customer))) &&
      (!f.model || normalize(product.join(" ")).includes(normalize(f.model))) &&
      (!f.department || deptsOf(issue).some(d=>normalize(d)===normalize(f.department))) &&
      (!f.assignee || people.includes(f.assignee) || legacyLabels.some(n => [assignee?.code,assignee?.name].filter(Boolean)
        .some(value => normalize(n).includes(normalize(value))))) &&
      (!f.sourceDetail || ticket.source === f.sourceDetail) && (!f.status || issue.status === f.status) &&
      (forList || !f.answer || (f.answer === "answered") === m.replied(issue.status)) &&
      (!f.dueFrom || issue.due_on && issue.due_on >= f.dueFrom) && (!f.dueTo || issue.due_on && issue.due_on <= f.dueTo) &&
      (!f.approval || f.approval === approval) && (!f.due || f.due === (issue.legacyDeadline ?
        legacyDeadlineKey(issue.legacyDeadline) : m.deadline(issue,asOf)));
  }
  function legacyRow(c) {
    const status = c.trang_thai === "dong" ? "closed" :
      { cho_duyet:"review",da_duyet:"approved",tu_choi:"returned" }[c.rc_trang_thai_duyet] || "draft";
    const product = catalogProduct(c.ma_sp).product;
    const ticket = { id:c.id_ncp,number:c.id_ncp,legacy:true,opened_at:c.ngay_tao,opened_name:c.nguoi_mo_case,
      occurred_at:c.thoi_diem_phat_sinh || c.ngay_phat_sinh || c.checkpoint_at,
      customer:c.source_customer_name || c.source_customer_code,searchCustomer:product?.ten_khach_hang,
      title:c.ten_phieu,opened_by:c.nguoi_mo_uid,legacyStatus:c.trang_thai,legacyApproval:c.rc_trang_thai_duyet,
      source:{ customer:"Khách hàng",machine:"IPQC",department:"Nội bộ" }[c.source_type] || c.source_type };
    const issue = { title:c.mo_ta_loi,description:c.noi_dung || c.mo_ta_van_de,
      products:[{ code:c.ma_sp,name:c.ten_sp || product?.ten_sp,model:c.model || c.ma_model || product?.ma_sp_khach_hang }],
      departments:[c.source_department || (c.ma_may ? "Đúc" : "")].filter(Boolean),legacyAnswered:c.tien_do_tra_loi === "da_tra_loi",
      status,root_occurrence:c.nguyen_nhan_phat_sinh,root_escape:c.nguyen_nhan_luu_xuat,due_on:c.han_tra_loi_doi_sach,legacyDeadline:c.trang_thai_han,legacyPeople:[c.nguoi_dam_nhiem,c.nguoi_dam_nhiem_doi_sach].filter(Boolean) };
    return { ticket,all:[issue],hit:[issue] };
  }
  function matchesCase(ticket,issues) {
    const {source,answer} = state.filters;
    const group = ticket.source === "Khách hàng" || (!ticket.source && ticket.customer) ? "Khách hàng" : "Nội bộ";
    return (!source || source === group) && (!answer || (answer === "answered") === issues.every(answered));
  }
  const legacyDeadlineKey = status => ({chua_co_han:"none",con_han:"on_time",sap_den_han:"soon",hom_nay:"soon",qua_han:"overdue"})[status];
  function sourceRows() {
    const modern = state.cases.map(ticket => ({ ticket,all:caseIssues(ticket.id) })).filter(({all}) => all.length);
    return modern.concat(legacyRows);
  }
  function listRows() {
    const [from,to] = windowDates(false);
    const now = today();
    const rows = [];
    for (const {ticket,all} of sourceRows()) {
      let hit;
      if (state.drill?.ticketKeys) {
        if (!state.drill.ticketKeys.has(m.caseKey(ticket))) continue;
        hit = all;
      } else if (state.drill) {
        if (ticket.legacy) continue;
        hit = all.filter(issue => state.drill.ids.includes(issue.id));
      } else {
        const date = m.date(ticket.opened_at);
        if ((from && date < from) || (to && date > to) || !matchesCase(ticket,all)) continue;
        hit = all.filter(issue => matches(issue,ticket,now,true));
      }
      if (hit.length) rows.push({ticket,all,hit});
    }
    const key = row => row.all.map(i => i.due_on).filter(Boolean).sort()[0] || "9999";
    const newest = (a,b) => String(b.ticket.opened_at).localeCompare(String(a.ticket.opened_at)) ||
      b.ticket.number.localeCompare(a.ticket.number,"vi",{numeric:true});
    return rows.sort((a,b) => state.filters.sort === "number" ? a.ticket.number.localeCompare(b.ticket.number,"vi",{numeric:true}) :
      (state.filters.sort === "due" ? key(a).localeCompare(key(b)) : 0) || newest(a,b));
  }
  function caseStatus(issues) {
    if (issues.every(i => i.status === "cancelled")) return "cancelled";
    if (issues.every(i => m.terminal(i.status))) return "closed";
    return "Đang xử lý";
  }
  const emptyState = (message,attrs = "") => '<p class="nqm-empty" role="status" ' + attrs + ">" + esc(message) + "</p>";
  function table(headers,rows,kind = "") {
    const columns = kind ? "<colgroup>" + headers.map(() => "<col>").join("") + "</colgroup>" : "";
    return '<div class="nqm-scroll ' + kind + '"><table' + (kind ? ' role="table"' : "") + ">" + columns +
      "<thead><tr>" + headers.map(x => '<th scope="col">' + esc(x) + "</th>").join("") + "</tr></thead><tbody>" +
      rows.map(row => '<tr role="row">' + row.map((cell,index) =>
        '<td role="cell"' + (kind ? ' data-label="' + esc(headers[index]) + '"' : "") + ">" + cell + "</td>").join("") +
        "</tr>").join("") + "</tbody></table></div>";
  }
  const overviewStats = [
    ["total","Tổng phiếu","blue"],["active","Đang xử lý","blue"],["isolated","Đã cách ly/chờ lọc","orange"],
    ["sorting","Đang lọc lại","blue"],["review","Chờ phê duyệt","orange"],
    ["overdue","Quá hạn đối sách","red"],["closed","Hoàn thành","green"],
  ];
  function renderOverview() {
    const target = data("[data-ncp-overview]",body);
    if (!target) return;
    if (state.legacyStatus !== "ready") {
      const failed = state.legacyStatus === "error";
      target.innerHTML = emptyState(failed ? "Chưa tải được phiếu cách ly. Tải lại để xem tổng quan." : "Đang tải tổng quan phiếu NCP…") +
        (failed ? button("Tải lại","data-reload-legacy") : "");
      return;
    }
    const counts = m.overview(sourceRows(),today());
    target.innerHTML = '<div class="nqm-panel-head"><h3>Tình trạng phiếu hiện tại</h3>' +
      '<span class="nqm-muted">Theo quyền xem · phiếu cách ly và phiếu nhiều vấn đề</span></div>' +
      '<div class="nqm-summary-stats">' + overviewStats.map(([key,label,tone]) =>
        '<button type="button" class="nqm-summary-stat" data-overview="' + key + '" data-tone="' + tone +
        '"><span>' + esc(label) + "</span><b>" + counts[key].size + "</b></button>").join("") + "</div>" +
      '<p class="nqm-panel-note">Mỗi chỉ số đếm mỗi phiếu một lần. Một phiếu có thể thuộc nhiều chỉ số theo dõi.</p>';
  }
  const textLine = (value,extra = "") => '<span class="nqm-line ' + extra + '" title="' + esc(value || "") + '">' + esc(value || "—") + "</span>";
  function compactValues(values,{secondary = "",strong = false} = {}) {
    if (!values.length && secondary) { values = [secondary]; secondary = ""; }
    if (!values.length) return textLine("");
    if (values.length === 1 && values[0].length < 18 && secondary.length < 18) {
      return textLine(values[0],strong ? "nqm-cell-strong" : "") + (secondary ? textLine(secondary,"nqm-muted") : "");
    }
    return '<details class="nqm-cell-details"><summary><span class="nqm-cell-summary">' +
      textLine(values[0],strong ? "nqm-cell-strong" : "") + (secondary ? textLine(secondary,"nqm-muted") : "") + "</span>" +
      (values.length > 1 ? '<span class="nqm-more-count" aria-label="' + (values.length-1) + ' mục khác">+' + (values.length-1) + "</span>" : "") +
      "</summary><ul>" + values.map(value => "<li>" + esc(value) + "</li>").join("") +
      (secondary ? '<li class="nqm-muted">' + esc(secondary) + "</li>" : "") + "</ul></details>";
  }
  function ticketLink(ticket,issue) {
    if (ticket.legacy) return '<a class="nqm-case-link" href="ncp-detail.html?id=' + encodeURIComponent(ticket.id) + '">' + esc(ticket.number) + "</a>";
    return '<button type="button" class="nqm-case-link" data-case="' + esc(ticket.id) + '"' +
      (issue ? ' data-issue="' + esc(issue.id) + '"' : "") + ">" + esc(ticket.number) + "</button>";
  }
  function actionMenu(ticket,issues) {
    const id = esc(ticket.id);
    const legacyDetail = '<a class="btn btn-outline" href="ncp-detail.html?id=' + encodeURIComponent(ticket.id) + '&amp;doisach=xem#ncp-countermeasures">Xem đối sách</a>';
    const legacyUpdate = button("Cập nhật",'data-legacy-update="' + id + '"');
    const updating = ticket.legacy && ticket.legacyStatus !== "dong";
    const reply = !ticket.legacy && issues.find(issue => responseOpen(ticket,issue) ||
      (["approved","implementing"].includes(issue.status) && (assignedIssue(issue) || actionAccess.manager)));
    const view = ticket.legacy ? legacyDetail : button("Xem đối sách",'data-case="' + id + '" data-countermeasure="view"');
    const legacyReply = ticket.legacy && issues.some(issue => ["draft","returned"].includes(issue.status)) &&
      (state.manager || actionAccess.manager || actionAccess.mine.includes("ipqc") || ticket.opened_by === uid ||
        ownLegacy().some(row => row.ticket.id === ticket.id));
    const primary = legacyReply ? '<a class="btn btn-outline" href="ncp-detail.html?id=' + encodeURIComponent(ticket.id) + '#ncp-countermeasures">Trả lời đối sách</a>' :
      reply ? button("Trả lời đối sách",'data-case="' + id + '" data-issue="' + esc(reply.id) + '" data-countermeasure="reply"') : view;
    const extra = (reply || legacyReply ? view : "") + (ticket.legacy ? (updating ? legacyUpdate : "") +
      button("In thẻ",'data-legacy-print="' + id + '"') :
      (isEditor(ticket) ? button("Cập nhật phiếu",'data-edit-ticket="' + id + '"') : "") + button("In thẻ",'data-print="' + id + '"'));
    return '<div class="nqm-row-actions">' + primary + '<details class="nqm-row-menu"><summary aria-label="Thao tác khác">⋯</summary><div>' +
      extra + "</div></details></div>";
  }
  const responseOpen = (ticket,issue) => ["draft","returned"].includes(issue.status) &&
    (canReply(ticket,issue) || assignedIssue(issue) || actionAccess.manager);
  function issueStage(issue,ticket) {
    if (issue.status === "closed") return ["Đã hoàn thành","green"];
    if (issue.status === "cancelled") return ["Đã hủy","gray"];
    if (issue.status === "review" || ticket?.legacyStatus === "cho_duyet_phe") return ["Chờ phê duyệt","orange"];
    if (issue.status === "approved" || issue.status === "implementing") {
      const rows = Object.values(issue.actions || {}).flat().filter(row => row.content);
      if (rows.length && rows.every(row => row.completed_at)) return ["Xác nhận hiệu quả","blue"];
      return ["Thực hiện đối sách","blue"];
    }
    if (issue.status === "returned" || Object.values(issue.actions || {}).flat().some(row => row.content))
      return ["Lập đối sách","blue"];
    if (issue.root_occurrence || issue.root_escape) return ["Phân tích nguyên nhân","blue"];
    if (ticket?.legacyStatus === "dang_sua") return ["Phân tích nguyên nhân","blue"];
    return ["Chờ xử lý","gray"];
  }
  function ticketProgress(issues,ticket) {
    const steps = new Map();
    for (const issue of issues) {
      const [label,tone] = issueStage(issue,ticket);
      steps.set(label,{tone,count:(steps.get(label)?.count || 0) + 1});
    }
    return [...steps].map(([label,{tone,count}]) => marker(label + (steps.size > 1 ? " · " + count : ""),tone)).join(" ");
  }
  function caseDeadline(ticket,issues) {
    const now = today();
    const pending = issues.filter(i => ticket.legacy || (!answered(i) && !m.terminal(i.status)));
    const earliest = pending.filter(i => i.due_on).sort((a,b) => a.due_on.localeCompare(b.due_on))[0];
    if (!earliest) return textLine("");
    const key = ticket.legacy ? legacyDeadlineKey(earliest.legacyDeadline) : m.deadline(earliest,now);
    const label = earliest.legacyDeadline === "hom_nay" ? "Đến hạn hôm nay" : dueLabels[key];
    return '<div class="nqm-deadline" data-tone="' + deadlineTone(key) + '">' + textLine(showDate(earliest.due_on)) +
      (key === "overdue" || key === "soon" ? textLine(label,"nqm-deadline-label") : "") + "</div>";
  }
  function renderList() {
    const rows = listRows();
    const pages = Math.max(1,Math.ceil(rows.length/pageSize));
    state.page = Math.min(state.page,pages-1);
    const historyDrill = state.drill && !state.drill.ticketKeys;
    const label = state.drill ? esc(state.drill.label) : "Toàn bộ phiếu";
    const headers = ["Phiếu","Sản phẩm / Khách hàng","Vấn đề","Phân công","Tiến độ","Hạn đối sách","Trạng thái","Thao tác"];
    showView(state.drill ? "drill" : "list",'<section class="nqm-panel nqm-list-panel"><div class="nqm-panel-head">' +
      '<div><h3>' + label + '</h3> <span class="nqm-count">' + rows.length + ' phiếu</span></div><div class="nqm-actions">' +
      (state.drill ? button("Về danh sách","data-clear-drill") : "") + button("Xuất Excel","data-export") +
      (state.canOpen && !state.drill ? button("Mở phiếu cách ly / từ lần NG","data-open-legacy") : "") + "</div></div>" +
      (rows.length ? table(headers,rows.slice(state.page*pageSize,(state.page+1)*pageSize).map(({ticket,all,hit}) => {
        const issue = all[0];
        const people = ticket.legacy ? issue.legacyPeople : uniq(all.flatMap(i => teams(i,ticket))).map(personName);
        const departments = uniq(all.flatMap(deptsOf)).join(", ");
        const products = uniq(all.flatMap(i => (i.products || []).map(p => uniq([p.model,p.code,p.name]).join(" · "))));
        const issueCount = ticket.legacy ? "" : all.length + " vấn đề" + (hit.length < all.length ? " · " + hit.length + " khớp" : "");
        const issues = historyDrill ? hit.map(i => button(i.title,'data-case="' + esc(ticket.id) + '" data-issue="' + esc(i.id) + '"')).join(" ") :
          compactValues(uniq(hit.map(i => i.title)),{secondary:issueCount,strong:true});
        return [ticketLink(ticket) + textLine([showDate(m.date(ticket.opened_at)),ticket.legacy ? "Cách ly" : "Nhiều vấn đề"].join(" · "),"nqm-muted"),
          compactValues(products,{secondary:ticket.customer,strong:true}),issues,compactValues(people,{secondary:departments}),
          ticketProgress(all,ticket),caseDeadline(ticket,all),caseBadge(ticket,all),actionMenu(ticket,all)];
      }),"nqm-case-table") : emptyState("Không có phiếu theo bộ lọc.")) +
      '<div class="nqm-actions nqm-pagination">' + button("Trang trước",'data-page="-1"' + (state.page ? "" : " disabled")) +
      '<span aria-live="polite">Trang ' + (state.page+1) + "/" + pages + "</span>" +
      button("Trang sau",'data-page="1"' + (state.page+1 < pages ? "" : " disabled")) + "</div></section>");
  }

  let drillRows = [];
  function drill(label,rows) {
    const slot = drillRows.push({ label,ids:uniq(rows.map(row => (row.issue || row).id)) })-1;
    return 'data-drill="' + slot + '"';
  }
  const percent = (hit,all) => all ? Math.round(100*hit/all) + "%" : "—";
  const avg = values => values.length ? (values.reduce((a,b) => a+b,0)/values.length).toLocaleString("vi-VN",{ maximumFractionDigits:1 }) + " ngày" : "—";
  function renderDashboard() {
    drillRows = [];
    const [from,endOfWindow] = windowDates(true);
    const to = endOfWindow > today() ? today() : endOfWindow;
    if (from > to) {
      showView("dashboard",'<section data-ncp-overview class="nqm-panel"></section><p class="nqm-error">Từ ngày phải trước hoặc bằng đến ngày.</p>');
      renderOverview();
      return;
    }
    const report = m.report(state.issues,state.events,from,to,issue => matches(issue,{
      ...caseOf(issue),customer:issue.customer,source:issue.source,handlers:issue.case_handlers,responders:issue.case_responders,
    },to));
    const opened = report.rows.filter(r => r.added);
    const replies = report.rows.filter(r => r.submission && m.date(r.submission.at) >= from);
    const timedReplies = replies.filter(r => r.submission.snapshot.due_on);
    const closed = report.rows.filter(r => r.completed.length);
    const end = report.rows.filter(r => r.endOpen);
    const closedTickets = uniq(closed.map(r=>r.issue.case_id)).filter(id=>!end.some(r=>r.issue.case_id===id));
    const openedTickets = uniq(opened.map(r=>r.issue.case_id));
    const overdue = end.filter(r => m.deadline(r.issue,to) === "overdue");
    const soon = end.filter(r => m.deadline(r.issue,to) === "soon");
    const waiting = end.filter(r => !m.replied(r.issue.status));
    const processing = end.filter(r => m.replied(r.issue.status));
    const primary = [
      ["Tổng phiếu",openedTickets.length,opened,"phiếu phát sinh","blue"],
      ["Tổng vấn đề",report.added,opened,"vấn đề phát sinh","blue"],
      ["Chưa trả lời",waiting.length,waiting,"vấn đề","orange"],
      ["Đang xử lý",processing.length,processing,"vấn đề","blue"],
      ["Hoàn thành",report.completed,closed,"vấn đề trong kỳ","green"],
      ["Quá hạn",overdue.length,overdue,"vấn đề","red"],
    ];
    const metrics = [
      ["Phiếu tồn đầu kỳ",uniq(report.rows.filter(r=>r.startOpen).map(r=>r.issue.case_id)).length,report.rows.filter(r=>r.startOpen)],
      ["Vấn đề tồn đầu kỳ",report.start,report.rows.filter(r => r.startOpen)],["Mở lại",report.reopened,report.rows.filter(r => r.reopened)],
      ["Đã hủy trong kỳ",report.cancelled,report.rows.filter(r => r.cancelled)],
      ["Phiếu hoàn thành trong kỳ",closedTickets.length,closed.filter(r=>closedTickets.includes(r.issue.case_id))],
      ["Phiếu tồn cuối kỳ",uniq(end.map(r=>r.issue.case_id)).length,end],["Vấn đề tồn cuối kỳ",report.end,end],["Đã trả lời trong kỳ",replies.length,replies],
      ["Chờ duyệt",end.filter(r=>r.issue.status==="review").length,end.filter(r=>r.issue.status==="review")],
      ["Đã duyệt, chờ thực hiện",end.filter(r=>r.issue.status==="approved").length,end.filter(r=>r.issue.status==="approved")],
      ["Đang thực hiện",end.filter(r=>r.issue.status==="implementing").length,end.filter(r=>r.issue.status==="implementing")],
      ["Sắp đến hạn",soon.length,soon],
      ["Tỷ lệ hoàn thành",percent(report.completed,report.start+report.added+report.reopened),closed],
      ["Tỷ lệ trả lời đúng hạn",percent(timedReplies.filter(r=>r.onTime).length,timedReplies.length),timedReplies],
      ["TB thời gian trả lời",avg(replies.map(r=>r.responseDays).filter(Number.isFinite)),replies],
      ["TB thời gian hoàn thành",avg(closed.flatMap(r=>r.completed.map(e=>m.dayCount(r.issue.opened_at,e.at))).filter(Number.isFinite)),closed],
    ];
    const chart = (label,keys) => {
      const buckets = new Map();
      for (const row of report.rows) for (const k of uniq(keys(row))) {
        if (!buckets.has(k)) buckets.set(k,[]);
        buckets.get(k).push(row);
      }
      const entries = [...buckets].sort((a,b) => b[1].length-a[1].length).slice(0,8);
      const max = entries[0]?.[1].length || 1;
      return '<section class="nqm-issue"><h4>' + esc(label) + '</h4>' + (entries.length ? entries.map(([key,rows]) =>
        '<div class="nqm-bar">' + button(key,drill(label + " · " + key,rows)) + '<meter min="0" max="' + max +
        '" value="' + rows.length + '"></meter><b>' + rows.length + '</b></div>').join("") : '<p class="nqm-muted">Chưa có dữ liệu.</p>') + '</section>';
    };
    const months = [];
    const monthSeries = [];
    for (let n = 5; n >= 0; n--) {
      const t = new Date(to.slice(0,7) + "-01T00:00:00Z");
      t.setUTCMonth(t.getUTCMonth()-n);
      const a = t.toISOString().slice(0,10);
      t.setUTCMonth(t.getUTCMonth()+1);
      const b = m.addDays(t.toISOString().slice(0,10),-1);
      const result = m.report(state.issues,state.events,a,b,issue=>matches(issue,{
        ...caseOf(issue),customer:issue.customer,source:issue.source,handlers:issue.case_handlers,responders:issue.case_responders,
      },b));
      monthSeries.push({ month:a.slice(0,7),result });
      months.push([button(a.slice(0,7),drill("Tháng " + a.slice(0,7),result.rows)),result.start,result.added,
        result.reopened,button(String(result.completed),drill("Hoàn thành tháng " + a.slice(0,7),result.rows.filter(r=>r.completed.length))),
        result.cancelled,result.end]);
    }
    // T431: chỉ bộ phận có phát sinh (13 tổ — hiện hết thì dài); gồm cả tên cũ còn trong dữ liệu.
    const byDepartment = uniq([...state.departments,...report.rows.flatMap(r=>deptsOf(r.issue))]).map(d => {
      const rows = report.rows.filter(r=>deptsOf(r.issue).includes(d));
      const answers = rows.filter(r=>timedReplies.includes(r));
      return { label:d,rows,added:rows.filter(r=>r.added).length,open:rows.filter(r=>r.endOpen).length,
        total:rows.reduce((sum,r)=>sum + Number(r.startOpen) + Number(r.added) + r.reopened,0),
        done:rows.reduce((sum,r)=>sum+r.completed.length,0),onTime:percent(answers.filter(r=>r.onTime).length,answers.length) };
    }).filter(d => d.rows.length);
    const scale = Math.max(1,...monthSeries.flatMap(({result})=>[result.added,result.completed]));
    const empty = '<p class="nqm-empty">Chưa có dữ liệu</p>';
    const column = (value,tone) => '<span class="nqm-column" data-tone="' + tone + '" style="--nqm-bar:' +
      (value/scale*100) + '%"><span class="nqm-column-value">' + value + '</span></span>';
    const trend = '<section class="nqm-chart-card"><div class="nqm-heading"><h3>Phát sinh và hoàn thành theo tháng</h3>' +
      '<div class="nqm-legend">' + marker("Phát sinh") + marker("Hoàn thành","green") + '</div></div>' +
      (monthSeries.some(({result})=>result.added || result.completed) ?
        '<div class="nqm-month-plot">' + monthSeries.map(({month,result}) => {
          const label = month.slice(5) + "/" + month.slice(0,4);
          return '<button type="button" class="nqm-month-item" ' + drill("Tháng " + label,result.rows) +
            ' aria-label="' + esc(label + " · " + result.added + " vấn đề phát sinh, " + result.completed + " hoàn thành") +
            '"><span class="nqm-columns" aria-hidden="true">' + column(result.added,"blue") + column(result.completed,"green") +
            '</span><strong>' + esc(label) + '</strong></button>';
        }).join("") + '</div>' : empty) + '</section>';
    const progress = '<section class="nqm-chart-card"><div class="nqm-heading"><h3>Tiến độ theo bộ phận</h3></div>' +
      (byDepartment.some(d=>d.rows.length) ? '<div class="nqm-department-plot">' + byDepartment.map(({label,rows,total,done}) =>
        '<button type="button" class="nqm-department-item" ' + drill("Tiến độ · " + label,rows) +
        '><span>' + esc(label) + '</span><progress aria-label="Hoàn thành ' + esc(label) + '" max="' + (total || 1) +
        '" value="' + done + '"></progress><b>' + done + '/' + total + ' · ' + esc(percent(done,total)) + '</b></button>').join("") + '</div>' : empty) +
      '</section>';
    const renderMetric = ([label,value,rows,unit,tone]) => '<button type="button" class="nqm-metric" ' + drill(label,rows) +
      (tone ? ' data-tone="' + tone + '"' : '') + '><span>' + esc(label) + '</span><b>' + esc(value) + '</b>' +
      (unit ? '<small>' + esc(unit) + '</small>' : '') + '</button>';
    const departmentRows = byDepartment.map(d=>[button(d.label,drill("Tiến độ · " + d.label,d.rows)),d.added,d.open,d.done,esc(d.onTime)]);
    const results = showView("dashboard",'<section class="nqm-panel" data-ncp-overview aria-label="Tình trạng phiếu hiện tại"></section>' +
      '<div class="nqm-report-head"><h3>Báo cáo theo kỳ</h3><span class="nqm-muted">Phiếu nhiều vấn đề · ' +
      esc(showDate(from)) + " – " + esc(showDate(to)) + '</span></div><div class="nqm-metrics nqm-primary-metrics">' + primary.map(renderMetric).join("") +
      '</div><div class="nqm-dashboard-charts">' + trend + progress + '</div>' +
      '<details class="nqm-fold nqm-dashboard-more" data-dashboard-more><summary><span>Xem thêm</span></summary><div class="nqm-fold-content">' +
      '<p class="nqm-muted">Thống kê ' + esc(showDate(from)) + ' – ' + esc(showDate(to)) +
      ' theo lịch sử sự kiện của phiếu nhiều vấn đề. Phiếu cũ tra cứu được trong danh sách. Số tồn lịch sử chưa bao gồm phiếu cũ do thiếu mốc đóng và mở lại có cấu trúc.</p>' +
      '<div class="nqm-metrics">' + metrics.map(renderMetric).join("") + '</div>' +
      '<h4>Đối chiếu tồn theo tháng</h4>' +
      table(["Tháng","Tồn đầu","Phát sinh","Mở lại","Hoàn thành","Hủy","Tồn cuối"],months) +
      '<h4>Chi tiết theo bộ phận</h4>' + table(["Bộ phận","Phát sinh","Tồn cuối","Hoàn thành","Trả lời đúng hạn"],departmentRows) +
      '<div class="nqm-chart">' + chart("Theo khách hàng",r=>[r.issue.customer]) + chart("Theo model",r=>modelKeys(r.issue)) +
      chart("Theo người đảm nhiệm",r=>teams(r.issue,{ handlers:r.issue.case_handlers,responders:r.issue.case_responders }).map(personName)) +
      chart("Lỗi thường gặp",r=>[r.issue.title]) + chart("Vấn đề quá hạn",r=>overdue.includes(r) ? [r.issue.title] : []) + '</div></div></details>');
    renderOverview();
    if (state.manager) loadSettings(data("[data-dashboard-more] > .nqm-fold-content",results));
  }
  async function loadSettings(container) {
    const slot = document.createElement("details");
    slot.className = "nqm-issue";
    slot.innerHTML = "<summary>Cấu hình nhắc nhở</summary>";
    container.append(slot);
    try {
      const { data:s, error } = await sb.from("ncp_m_settings").select("enabled,reminder_hour").eq("singleton",true).maybeSingle();
      if (error) throw error;
      if (!s) return;
      slot.insertAdjacentHTML("beforeend",'<form class="nqm-filters" data-settings>' +
        input("hour","Giờ gửi (giờ Việt Nam)",s.reminder_hour,"number",'min="0" max="23" required') +
        '<label><input name="enabled" type="checkbox"' + (s.enabled ? " checked" : "") +
        '> Bật lịch nhắc</label><div><button class="btn btn-primary">Lưu cấu hình</button></div></form>');
    } catch (e) { slot.insertAdjacentHTML("beforeend",'<p class="nqm-error">' + esc(errorText(e)) + '</p>'); }
  }
  function renderMine() {
    body.dataset.view = "mine";
    const list = ownIssues().map(i => ({ issue:i,ticket:caseOf(i) })).concat(ownLegacy().map(row=>({ issue:row.all[0],ticket:row.ticket })));
    body.innerHTML = '<section class="nqm-panel"><div class="nqm-panel-head"><h3>Đối sách của tôi</h3>' +
      '<span class="nqm-count">' + list.length + " nhiệm vụ</span></div>" + (list.length ?
      table(["Số phiếu","Sản phẩm / Khách hàng","Vấn đề","Bộ phận","Hạn","Trạng thái"],
        list.sort(({issue:a},{issue:b}) => Number(m.terminal(a.status))-Number(m.terminal(b.status)) ||
          (a.due_on || "9999").localeCompare(b.due_on || "9999")).map(({issue:i,ticket:c}) => [
          ticketLink(c,i),compactValues(uniq(productsOf(i)),{secondary:c.customer,strong:true}),
          compactValues([i.title].filter(Boolean),{strong:true}),compactValues(deptsOf(i)),
          textLine(showDate(i.due_on)) + dueChip(i),c.legacy ? caseBadge(c,[i]) : statusChip(i.status),
        ]),"nqm-mine-table") : emptyState("Chưa có nhiệm vụ NCP được giao.")) + "</section>";
  }
  function render() {
    note("",host);
    if (state.tab === "create" && state.canOpen) renderCreate();
    else if (state.tab === "list") renderList();
    else if (state.tab === "mine") renderMine();
    else renderDashboard();
  }

  const fieldValue = value => "<p>" + esc(value || "—") + "</p>";
  const reportGallery = (files,scope) => '<div class="nfe-files">' + evidence.gallery(files.filter(item => item.scope === scope),
    {printing:true}) + "</div>";
  function actionRow(value = {}, { editable = true, mayAttach = editable, rowEdit = false, implementing = false, files } = {}) {
    const rowId = value.row_id || (editable ? crypto.randomUUID() : "");
    const scope = "action-" + rowId;
    const media = files ? reportGallery(files,scope) : rowId ? evidence.markup(scope,mayAttach) : "";
    const progress = implementing && rowEdit ? area("implementation","Nội dung thực hiện",value.implementation) :
      value.implementation ? '<strong>Nội dung thực hiện</strong>' + fieldValue(value.implementation) : "";
    const completed = value.completed_at ? 'Hoàn thành · ' + showTime(value.completed_at) :
      value.row_id ? "Chưa hoàn thành" : "";
    return '<tr data-evidence-area data-action-row="' + esc(rowId) + '"' + (value.row_id ? " data-existing-action" : "") + '><td></td><td>' +
      (editable || (rowEdit && !implementing) ? area("content","Nội dung đối sách",value.content) : fieldValue(value.content)) +
      progress + "</td><td>" +
      (editable ? multiple("owners","Người thực hiện",peopleChoices(),value.owners) +
        multiple("roles","Vai trò thực hiện",roleChoices(),value.roles) :
        fieldValue([...(value.owners || []).map(personName),...(value.roles || []).map(evidence.roleLabel)].join(", "))) + "</td><td>" +
      (editable ? input("due_on","Thời hạn",value.due_on,"date") : fieldValue(showDate(value.due_on))) +
      '</td><td data-evidence-area>' + media + "</td><td>" +
      (editable ? area("evaluation","Đánh giá hiệu quả",value.evaluation) : fieldValue(value.evaluation)) +
      (value.row_id ? '<p class="nqm-muted" data-action-status>' + esc(completed) + '</p>' : "") +
      (rowEdit ? '<div class="nqm-actions">' + button("Lưu dòng","data-save-countermeasure") +
        (implementing && !value.completed_at ? button("Hoàn thành","data-complete-countermeasure") : "") + '</div>' : "") +
      (editable && (!value.row_id || actionAccess.manager) ? button("Bỏ dòng","data-remove-action") : "") +
      (!files && value.row_id ? evidence.historyMarkup(value.row_id) : "") + "</td></tr>";
  }
  function actionTable(issue, editable, mayAttach, files, rowEdit = () => false, implementing = false) {
    return '<div class="nfe-table-wrap" tabindex="0" aria-label="Bảng đối sách"><table class="nfe-table">' +
      evidence.columns() + evidence.headings() + Object.entries(actionFields).map(([key,label]) => {
        const saved = issue.actions?.[key] || [];
        const rows = saved.length || !editable || key !== "ps_tam_thoi" ? saved : [{}];
        return '<tbody data-action-group="' + key + '"><tr class="nfe-group"><th scope="rowgroup">' + esc(label) +
          '</th><td colspan="5">' + (editable ? button("+ Dòng đối sách","data-add-action") : "") + "</td></tr>" +
          rows.map(row => actionRow(row,{ editable,mayAttach:editable || mayAttach(row),rowEdit:rowEdit(row),implementing,files })).join("") + "</tbody>";
      }).join("") + "</table></div>";
  }
  function actionProgress(issue) {
    const rows = Object.values(issue.actions || {}).flat().filter(row => row.row_id);
    return rows.filter(row => row.completed_at).length + " / " + rows.length + " đối sách hoàn thành";
  }
  function causeField(key,label,value,editable,files) {
    const scope = key === "root_occurrence" ? "occurrence" : "escape";
    return '<div class="nfe-evidence-area" data-evidence-area>' +
      (editable ? area(key,label,value) : "<strong>" + esc(label) + "</strong>" + fieldValue(value)) +
      (files ? reportGallery(files,scope) : evidence.markup(scope,editable)) + "</div>";
  }
  function responsePanel(ticket,issue,readOnly) {
    const planning = ["draft","returned"].includes(issue.status);
    const editable = !readOnly && (canReply(ticket,issue) || actionAccess.manager) && planning;
    const implementing = ["approved","implementing"].includes(issue.status);
    const rowEdit = row => !readOnly && !!row.row_id && !editable && (planning || implementing) && (actionAssigned(row) || actionAccess.manager);
    const mayAttach = row => !readOnly && (rowEdit(row) || (implementing && canHandle(ticket,issue)));
    const canUploadRow = Object.values(issue.actions || {}).some(rows => rows.some(mayAttach));
    return '<form class="nqm-stack" data-response="' + issue.id + '" data-version="' + issue.version + '">' +
      '<section class="nfe-section"><h4>Nguyên nhân</h4><div class="nfe-cause-grid">' +
      causeField("root_occurrence","Nguyên nhân phát sinh",issue.root_occurrence,editable) +
      causeField("root_escape","Nguyên nhân lưu xuất",issue.root_escape,editable) + "</div></section>" +
      '<section class="nfe-section"><h4>Đối sách</h4><p data-action-progress class="nqm-muted">' + esc(actionProgress(issue)) + '</p>' +
      actionTable(issue,editable,mayAttach,null,rowEdit,implementing) + evidence.historyMarkup(null) + "</section>" +
      (editable ? '<div class="nqm-actions"><button class="btn btn-outline" name="draft">Lưu đối sách</button>' +
      '<button class="btn btn-primary" name="submit">Gửi phê duyệt</button></div>' :
      canUploadRow ? '<button class="btn btn-outline" name="evidence">Lưu ảnh/file đối sách</button>' : "") + "</form>";
  }
  function workflow(ticket,issue) {
    const actions = {};
    if (state.manager && issue.status === "review") { actions.approve = "Duyệt"; actions.return = "Trả lại"; }
    if (canHandle(ticket,issue) && issue.status === "approved") actions.start = "Bắt đầu thực hiện";
    if (canHandle(ticket,issue) && ["approved","implementing"].includes(issue.status)) actions.close = "Xác nhận hoàn thành";
    if (state.manager && !m.terminal(issue.status)) { actions.request_update = "Yêu cầu bổ sung"; actions.cancel = "Hủy vấn đề"; }
    if (state.manager && m.terminal(issue.status)) actions.reopen = "Mở lại";
    const completing = canHandle(ticket,issue) && ["approved","implementing"].includes(issue.status);
    const review = issue.status === "review";
    const effect = '<section class="nfe-section" data-evidence-area><h4>Xác nhận hiệu quả</h4>' +
      (completing ? area("note","Kết quả thực hiện và xác nhận hiệu quả","") : "\n") +
      (issue.completion_note ? fieldValue(issue.completion_note) : "") + evidence.markup("effect",completing);
    if (!Object.keys(actions).length) return effect + "</section>";
    return '<form class="nqm-stack" data-work="' + issue.id + '" data-version="' + issue.version + '">' +
      (completing ? effect : effect + '</section><section class="nfe-section"><h4>' + (review ? "Phê duyệt" : "Xử lý phiếu") + "</h4>" +
        area("note","Ghi chú quyết định","")) + '<div class="nqm-actions">' +

      Object.entries(actions).map(([key,label]) => '<button class="btn btn-outline" name="' + key + '">' + esc(label) + '</button>').join("") +
      "</div></section></form>";
  }
  function issueInfo(ticket,issue) {
    const info = [
      ["Sản phẩm / model",productsOf(issue).join(", ")],["Bộ phận phát sinh",(issue.departments || []).join(", ")],
      ["Bộ phận liên quan",(issue.related_departments || []).join(", ")],["LOT",(issue.lots || []).join(", ")],
      ["SL nghi vấn",issue.suspect_qty],["SL NG tham khảo",issue.reference_ng_qty],["Vị trí cách ly",issue.isolation_location],
      ["Hạn trả lời",showDate(issue.due_on)],["Đảm nhiệm xử lý",uniq([...(ticket.handlers || []),...issue.handlers]).map(personName).join(", ")],
      ["Đảm nhiệm đối sách",uniq([...(ticket.responders || []),...issue.responders]).map(personName).join(", ")],
      ["Ghi chú",issue.note],["Ghi chú duyệt",issue.review_note],
    ];
    return info.map(([k,v]) => '<div><dt class="nqm-muted">' + esc(k) + '</dt><dd style="margin:0">' + esc(v === 0 ? "0" : v || "—") + '</dd></div>').join("");
  }
  const infoLabels = { title:"Tên lỗi",description:"Nội dung lỗi",customer:"Khách hàng",source:"Nguồn",
    reference:"Tham chiếu",note:"Ghi chú",products:"Sản phẩm/model",departments:"Bộ phận phát sinh",
    related_departments:"Bộ phận liên quan",lots:"LOT",suspect_qty:"SL nghi vấn",reference_ng_qty:"SL NG",
    due_on:"Hạn trả lời",handlers:"Người xử lý",responders:"Người trả lời",isolation_location:"Vị trí cách ly",
    isolation_case:"Phiếu cách ly",evidence:"Minh chứng lỗi" };
  function auditValue(key,value) {
    if (value == null || value === "") return "—";
    if (["handlers","responders"].includes(key)) return (value || []).map(personName).join(", ") || "—";
    if (key === "products") return value.map(p => [p.code,p.model,p.name].filter(Boolean).join(" · ")).join(", ") || "—";
    if (key === "evidence") return String(value).split("/").at(-1).replace(/^defect--[a-f0-9-]{36}_/i,"");
    return Array.isArray(value) ? value.join(", ") || "—" : String(value);
  }
  function ticketTimeline(issue) {
    const timeline = state.events.filter(e => e.issue_id === issue.id && e.action !== "info_file_delete_pending").slice().reverse();
    return '<summary>Lịch sử xử lý (' + timeline.length + ')</summary>' +
      table(["Thời điểm","Người thực hiện","Thao tác","Chi tiết"],timeline.map(e => {
        const changed = Object.entries(e.snapshot?.ticket_changes || {});
        const detail = changed.length ? '<details><summary>' + changed.length + ' thay đổi</summary><dl>' +
          changed.map(([key,v]) => '<dt>' + esc(infoLabels[key] || key) + '</dt><dd>' + esc(auditValue(key,v.before)) +
            ' → ' + esc(auditValue(key,v.after)) + '</dd>').join("") + '</dl></details>' : "";
        return [esc(showTime(e.at)),esc(e.actor_name || "Hệ thống"),esc(events[e.action] || e.action),detail || esc(e.note || "—")];
      }));
  }
  const issueHeading = issue => '#' + issue.ordinal + ' ' + esc(issue.title) + ' ' + statusChip(issue.status) + ' ' + dueChip(issue);
  function detailIssue(ticket,issue,open,readOnly) {
    const editable = isEditor(ticket) && !m.terminal(issue.status);
    return '<details class="nqm-issue" id="issue-' + issue.id + '"' + (open ? " open" : "") + '><summary data-issue-heading>' +
      issueHeading(issue) + '</summary><dl class="nqm-fields" data-issue-overview>' + issueInfo(ticket,issue) + '</dl>' + (issue.isolation_case ? '<p><a href="ncp-detail.html?id=' + encodeURIComponent(issue.isolation_case) +
        '" target="_blank" rel="noopener">Phiếu cách ly ' + esc(issue.isolation_case) + '</a></p>' : "") +
      '<section class="nfe-section" data-evidence-area><h4>Nội dung lỗi</h4><p data-issue-description>' + esc(issue.description || "—") + "</p>" +
      (!editable && ["draft","returned","approved","implementing"].includes(issue.status) &&
        (canHandle(ticket,issue) || canReply(ticket,issue) || assignedIssue(issue) || actionAccess.manager) ?
        '<form data-attach="' + issue.id + '" data-evidence="' + issue.id + '">' + evidence.markup("defect",true) +
        '<button class="btn btn-outline" data-ef-save hidden>Lưu ảnh/file</button></form>' :
        '<div data-evidence="' + issue.id + '">' + evidence.markup("defect",false) + "</div>") + "</section>" +
      responsePanel(ticket,issue,readOnly) + workflow(ticket,issue) +
      (editable ?
        '<details><summary>Cập nhật hoặc sao chép vấn đề</summary><form data-edit-issue="' + issue.id + '" data-version="' + issue.version + '">' +
        issueFields(issue,true) + '<div class="nqm-actions nqm-form-foot"><button type="submit" class="btn btn-primary">Lưu cập nhật</button>' +
        button("Sao chép thành vấn đề mới",'data-clone="' + issue.id + '"') + '</div><p data-info-saved role="status" hidden></p></form></details>' : "") +
      '<details data-info-history>' + ticketTimeline(issue) + '</details></details>';
  }
  async function showEvidence(issueId) {
    const section = data("#issue-" + CSS.escape(issueId),dialog);
    if (section) await evidence.refresh(section,issueId);
  }
  function caseHeading(ticket) {
    return '<h2>' + esc(ticket.number) + ' · ' + esc(ticket.customer || "NCP") + '</h2><p>' + esc(ticket.source) + ' · ' +
      esc(ticket.opened_name) + ' · ' + esc(showTime(ticket.opened_at)) + '</p><p>' +
      esc(ticket.reference || "") + ' ' + esc(ticket.note || "") + '</p>';
  }
  async function openDetail(id,focus,options = {}) {
    const request = ++loadingDetail;
    const ticket = state.cases.find(c => c.id === id);
    if (!ticket) { note("Không tìm thấy phiếu hoặc bạn không có quyền xem.",host); return; }
    state.detail = id;
    const issues = caseIssues(id).sort((a,b) => a.ordinal-b.ordinal);
    dialog.innerHTML = '<div class="nqm-actions">' + button("← Danh sách","data-close") +
      (isEditor(ticket) ? button("Cập nhật phiếu","data-show-editor",true) : "") +
      button("In báo cáo",'data-report="' + id + '"',true) + button("In thẻ",'data-print="' + id + '"') +
      '</div><section class="nfe-section nfe-heading" data-ticket-heading>' + caseHeading(ticket) +
      '</section><div class="nqm-error" data-message role="alert" hidden></div>' +
      (options.message ? '<p class="nqm-muted">' + esc(options.message) + '</p>' : "") +
      (isEditor(ticket) ? '<details data-ticket-editor' + (options.edit ? " open" : "") +
        '><summary>Cập nhật thông tin và phân công chung</summary><form data-edit-case data-version="' + ticket.version + '">' +
        caseFields(ticket) + fold("Thông tin bổ sung","data-case-supplement",caseSummary(ticket),caseExtra(ticket)) +
        '<div class="nqm-actions nqm-form-foot"><button type="submit" class="btn btn-primary">Lưu cập nhật</button></div>' +
        '<p data-info-saved role="status" hidden></p></form></details>' : "") +
      issues.map((i,index) => detailIssue(ticket,i,focus ? focus === i.id : index===0,options.countermeasure === "view")).join("") +
      (isEditor(ticket) ? '<details class="nqm-issue" data-append-panel' + (options.clone ? " open" : "") +
        '><summary>+ Thêm vấn đề</summary><form data-append>' + issueFields(options.clone || {}) +
        '<button class="btn btn-primary">Lưu vấn đề mới</button></form></details>' : "");
    for (const form of dialog.querySelectorAll(infoForms)) markSaved(form);
    if (!detailOpen()) showDetail();
    if (options.edit) data("[data-ticket-editor] summary",dialog)?.focus();
    if (options.countermeasure) data("details[open] [data-response]",dialog)?.scrollIntoView({ block:"start" });
    else if (focus) data("#issue-" + CSS.escape(focus),dialog)?.scrollIntoView({ block:"start" });
    if (request === loadingDetail) for (const issue of issues) showEvidence(issue.id);
  }

  function responsePayload(form) {
    const issue = state.issues.find(i => i.id === form.dataset.response);
    const saved = new Map(Object.values(issue?.actions || {}).flat().map(row => [row.row_id,row]));
    const actions = Object.fromEntries([...form.querySelectorAll("[data-action-group]")].map(group => {
      const rows = [...group.querySelectorAll("[data-action-row]")].map(row => ({
        ...saved.get(row.dataset.actionRow),row_id:row.dataset.actionRow,content:field(row,"content"),
        owners:selected(row,"owners"),roles:selected(row,"roles"),
        due_on:field(row,"due_on"),evaluation:field(row,"evaluation"),
        keep:row.hasAttribute("data-existing-action") || evidence.hasPending(row),
      })).filter(a => a.keep || a.content || a.owners.length || a.roles.length || a.due_on || a.evaluation)
        .map(({keep,...row}) => row);
      return [group.dataset.actionGroup,rows];
    }));
    return { root_occurrence:field(form,"root_occurrence"),root_escape:field(form,"root_escape"),actions };
  }
  async function saveCountermeasure(target,complete) {
    const row = target.closest("[data-action-row]");
    const form = target.closest("[data-response]");
    const issue = state.issues.find(i => i.id === form.dataset.response);
    const entries = issue.actions[row.closest("[data-action-group]").dataset.actionGroup];
    const index = entries.findIndex(item => item.row_id === row.dataset.actionRow);
    const original = entries[index];
    if (!original || lockedForm) return;
    const input = row.querySelector('[name="implementation"],[name="content"]');
    const save = async (expected,finish) => {
      const result = await rpc("ncp_m_action_save",{ p_issue:issue.id,p_row:original.row_id,p_expected:expected,
        p_text:input.value,p_complete:finish });
      entries[index] = result.entry;
      for (const panel of row.closest(".nqm-issue").querySelectorAll("[data-response],[data-work],[data-edit-issue]")) {
        if (+panel.dataset.version === result.previous_version) panel.dataset.version = String(result.version);
      }
      return result.entry;
    };
    lockedForm = form;
    row.inert = true;
    try {
      let saved = await save(original,false);
      const uploads = await evidence.stage(row,issue.id);
      evidence.finish(uploads);
      if (complete) saved = await save(saved,true);
      const status = data("[data-action-status]",row);
      status.textContent = saved.completed_at ? "Hoàn thành · " + showTime(saved.completed_at) : "Đã lưu";
      if (saved.completed_at) data("[data-complete-countermeasure]",row)?.remove();
      data("[data-action-progress]",form).textContent = actionProgress(issue);
      const history = data("[data-action-history]",row);
      if (history?.open) await evidence.loadHistory(history,issue.id,false,personName);
      await evidence.refresh(row,issue.id);
    } catch (e) { note(e,dialog); }
    finally { row.inert = false; lockedForm = null; }
  }
  function applySearch(input) {
    clearTimeout(searchTimer);
    const keepFocus = document.activeElement === input;
    state.query = input.value;
    state.matchedQuery = search.query(state.query);
    state.page = 0;
    state.drill = null;
    if (state.tab === "dashboard" && state.query.trim()) {
      const selection = input.selectionStart;
      setTab("list");
      const next = data("[data-search] [name=q]",body);
      if (keepFocus) {
        next.focus();
        next.setSelectionRange(selection ?? next.value.length,selection ?? next.value.length);
      }
    } else render();
    data("[data-clear-search]",body).hidden = !state.query;
  }
  function clearFilter(key) {
    const form = data("[data-filter]",body);
    if (key) {
      delete state.filters[key];
      const control = form.elements.namedItem(key);
      if (control) control.value = "";
    } else {
      state.filters = {};
      for (const field of form.elements) if (field.name) field.value = "";
      showFilters(false);
    }
    state.page = 0;
    render();
    if (key) data("[data-toggle-filters]",body).focus();
  }
  async function saveTicketInfo(form) {
    const id = state.detail, issue = form.dataset.editIssue || null;
    const status = data("[data-info-saved]",form);
    status.hidden = true;
    const payload = infoValue(form);
    if (baselines.get(form) !== JSON.stringify(payload)) {
      if (issue) {
        const ticket = casesById.get(id);
        const previous = state.issues.find(i => i.id === issue);
        const keys = products => (products || []).map(p => p.code || p.model);
        if (ticket.source === "Khách hàng" && JSON.stringify(keys(previous?.products)) !== JSON.stringify(keys(payload.products))) {
          const others = caseIssues(id).filter(i => i.id !== issue).flatMap(i => i.products || []);
          const check = customersFor([...others,...payload.products],ticket.customer);
          if (check.error) throw new Error(check.error);
        }
      }
      const version = await rpc("ncp_m_save_ticket_info",{p_case:id,p_issue:issue,p_payload:{...payload,version:+form.dataset.version}});
      form.dataset.version = String(version);
      markSaved(form);
      if (!issue) {
        // Saving common information advances issue versions in the existing RPC.
        for (const panel of dialog.querySelectorAll("[data-edit-issue],[data-response],[data-work]"))
          panel.dataset.version = String(Number(panel.dataset.version)+1);
      } else {
        for (const panel of form.closest(".nqm-issue").querySelectorAll("[data-response],[data-work]"))
          if (Number(panel.dataset.version) === version - 1) panel.dataset.version = String(version);
      }
    }
    try {
      if (issue) evidence.finish(await evidence.stage(form,issue));
      await reload();
    } catch (error) {
      status.hidden = false;
      status.textContent = "Thông tin đã lưu. Tệp hoặc giao diện chưa cập nhật xong. Bạn có thể thử lại.";
      throw error;
    }
    const ticket = casesById.get(id);
    data("[data-ticket-heading]",dialog).innerHTML = caseHeading(ticket);
    for (const item of caseIssues(id)) {
      const block = data("#issue-"+CSS.escape(item.id),dialog);
      if (!block) continue;
      data("[data-issue-heading]",block).innerHTML = issueHeading(item);
      data("[data-issue-overview]",block).innerHTML = issueInfo(ticket,item);
      data("[data-issue-description]",block).textContent = item.description || "—";
      data("[data-info-history]",block).innerHTML = ticketTimeline(item);
    }
    if (issue) await showEvidence(issue);
    status.hidden = false;
    status.textContent = "Đã lưu cập nhật.";
  }
  async function submit(event) {
    const form = event.target;
    if (!host.contains(form)) return;
    event.preventDefault();
    if (form.matches("[data-search]")) {
      applySearch(form.elements.q);
      return;
    }
    if (form.matches("[data-filter]")) {
      const main = form.closest(".nqm-controls").querySelector("[data-main-filters]");
      const values = main ? [...main.querySelectorAll("select")].map(el => [el.name,el.value]) : [];
      state.filters = Object.fromEntries([...new FormData(form),...values]);
      state.page = 0;
      state.drill = null;
      showFilters(false);
      render();
      return;
    }
    syncCustomer(form);
    if (!form.reportValidity() || lockedForm) return;
    if (!form.matches(infoForms) && !allowLeave()) return;
    lockedForm = form;
    form.inert = true;
    const submitter = event.submitter;
    if (submitter) submitter.disabled = true;
    const location = dialog.contains(form) ? dialog : host;
    try {
      note("",location);
      let id = state.detail;
      let issueId = form.dataset.response || form.dataset.work || form.dataset.editIssue || form.dataset.attach;
      const uploaded = [];
      if (form.matches("[data-create]")) {
        const items = [...form.querySelectorAll("[data-new-issue]")];
        if (!items.length) throw new Error("Thêm ít nhất một vấn đề.");
        id = await rpc("ncp_m_create",{ p_request:form.dataset.request,p_case:ticketPayload(form),
          p_issues:items.map(item=>issuePayload(item,newIssueExtra(item))) });
        const saved = await read("ncp_m_issue","ordinal",{ key:"case_id",value:id });
        for (const [index,item] of items.entries()) if (saved[index]) uploaded.push(...await evidence.stage(item,saved[index].id));
        state.filters = state.listFilters = {};
        state.query = "";
        state.matchedQuery = search.query("");
        setTab("list");
      } else if (form.matches(infoForms)) {
        await saveTicketInfo(form);
        return;
      } else if (form.matches("[data-append]")) {
        const payload = issuePayload(form);
        const ticket = state.cases.find(c => c.id === id);
        const previous = state.issues.find(i => i.id === issueId);
        const keys = products => (products || []).map(p => p.code || p.model);
        if (ticket.source === "Khách hàng" && JSON.stringify(keys(previous?.products)) !== JSON.stringify(keys(payload.products))) {
          const otherProducts = caseIssues(id).filter(i => i.id !== issueId).flatMap(i => i.products || []);
          const check = customersFor([...otherProducts,...payload.products],ticket.customer);
          if (check.error) throw new Error(check.error);
        }
        if (issueId) uploaded.push(...await evidence.stage(form,issueId));
        issueId = form.dataset.savedAppend || await rpc("ncp_m_write_issue",{ p_case:id,p_issue:issueId || null,p_payload:payload });
        if (form.matches("[data-append]")) {
          form.dataset.savedAppend = issueId;
          uploaded.push(...await evidence.stage(form,issueId));
        }
      } else if (form.matches("[data-response],[data-work]")) {
        const action = submitter?.name || "draft";
        const payload = form.matches("[data-response]") ? responsePayload(form) : { note:field(form,"note") };
        if (action === "submit" && !Object.values(payload.actions).some(rows => rows.some(row => row.content)))
          throw new Error("Cần ít nhất một đối sách có nội dung trước khi gửi duyệt");
        if (action === "close" && !payload.note) throw new Error("Nhập kết quả thực hiện và xác nhận hiệu quả");
        if (form.matches("[data-response]") && action !== "evidence" && evidence.hasPending(form)) {
          const version = await rpc("ncp_m_work",{ p_issue:issueId,p_version:+form.dataset.version,p_action:"draft",p_payload:payload });
          form.dataset.version = String(version);
          const issue = state.issues.find(i => i.id === issueId);
          issue.actions = payload.actions;
          const saved = new Set(Object.values(payload.actions).flat().map(row => row.row_id));
          for (const row of form.querySelectorAll("[data-action-row]"))
            if (saved.has(row.dataset.actionRow)) row.setAttribute("data-existing-action","");
          uploaded.push(...await evidence.stage(form,issueId));
          if (action === "submit") await rpc("ncp_m_work",{ p_issue:issueId,p_version:version,p_action:action,p_payload:payload });
        } else {
          uploaded.push(...await evidence.stage(form,issueId));
          if (action !== "evidence") await rpc("ncp_m_work",{ p_issue:issueId,p_version:+form.dataset.version,p_action:action,p_payload:payload });
        }
      } else if (form.matches("[data-attach]")) {
        uploaded.push(...await evidence.stage(form,issueId));
      } else if (form.matches("[data-settings]")) {
        await rpc("ncp_m_save_settings",{ p_enabled:form.elements.enabled.checked,p_hour:+field(form,"hour") });
        form.insertAdjacentHTML("beforeend",'<span class="nqm-muted">Đã lưu.</span>');
        return;
      } else return;
      evidence.finish(uploaded);
      await reload();
      if (state.tab !== "create") render();
      if (id) await openDetail(id,issueId,{ message:uploaded.length ? "Đã lưu minh chứng." : "" });
    } catch (e) { note(e,location); }
    finally { lockedForm = null; form.inert = false; if (submitter) submitter.disabled = false; }
  }

  function exportRows() {
    if (!window.XLSX) throw new Error("Chưa tải được thư viện Excel.");
    const rows = listRows().flatMap(({ticket,hit}) => hit.map(i => ({
      "Số phiếu":ticket.number,"Ngày mở":showDate(m.date(ticket.opened_at)),"Khách hàng":ticket.customer || "",
      "Nguồn":ticket.source || "","Người mở":ticket.opened_name,"Vấn đề":i.title,"Model / mã SP":productsOf(i).join(", "),
      "Bộ phận":deptsOf(i).join(", "),"Đảm nhiệm":(ticket.legacy ? i.legacyPeople : teams(i,ticket).map(personName)).join(", "),
      "Hạn":i.due_on || "","Trạng thái":statuses[i.status] || i.status,
    })));
    const workbook = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(workbook,XLSX.utils.json_to_sheet(rows),"NCP");
    XLSX.writeFile(workbook,"NCP-" + today() + ".xlsx");
  }
  async function printReport(id) {
    const ticket = state.cases.find(c => c.id === id);
    if (!ticket) return;
    const popup = window.open("","_blank");
    if (!popup) throw new Error("Trình duyệt đang chặn cửa sổ in.");
    popup.opener = null;
    const issues = caseIssues(id).slice().sort((a,b) => a.ordinal-b.ordinal);
    const stylesheet = new URL("shared/ncp-form-evidence.css?v=20261203-design",location.href).href;
    const [attachments,style] = await Promise.all([
      Promise.allSettled(issues.map(i => evidence.forPrint(i.id))),
      fetch(stylesheet).then(response => response.ok ? response.text() : "").catch(() => ""),
    ]);
    if (popup.closed) return;
    const doc = popup.document;
    doc.open();
    doc.write('<!doctype html><html lang="vi"><meta charset="utf-8"><title>' + esc(ticket.number) +
      "</title>" + (style ? "<style>" + style + "</style>" : '<link rel="stylesheet" href="' + esc(stylesheet) + '">') +
      "<style>@page{size:A4;margin:12mm}" +
      '.nfe-report h2{font-size:15px}.nfe-report p{margin:4px 0;white-space:pre-wrap}'+
      '@media print{.nfe-report .nfe-table{min-width:0}.nfe-print-controls{display:none}} </style><main class="nfe-report">' +
      '<div class="nfe-print-controls"><button type="button" data-print-report>In báo cáo</button></div>' +
      '<h1 class="nfe-report-title">TOYOTAKI · PHIẾU XỬ LÝ SẢN PHẨM KHÔNG PHÙ HỢP</h1>' +
      '<section class="nfe-section"><h2>' + esc(ticket.number) + "</h2><p>" +
      esc([ticket.source,ticket.customer,ticket.opened_name,showTime(ticket.opened_at)].filter(Boolean).join(" · ")) +
      "</p>" + (ticket.reference ? fieldValue(ticket.reference) : "") + "</section>" +
      issues.map((issue,index) => {
        const files = attachments[index].value || [];
        const approval = state.events.filter(e => e.issue_id === issue.id && ["approve","return"].includes(e.action)).at(-1);
        return '<section class="nfe-section"><h2>#' + issue.ordinal + " " + esc(issue.title) + "</h2><p>" +
          esc([statuses[issue.status],productsOf(issue).join(", "),deptsOf(issue).join(", ")].filter(Boolean).join(" · ")) +
          "</p><h3>Nội dung lỗi</h3>" + fieldValue(issue.description) + reportGallery(files,"defect") +
          "<h3>Nguyên nhân</h3>" + causeField("root_occurrence","Nguyên nhân phát sinh",issue.root_occurrence,false,files) +
          causeField("root_escape","Nguyên nhân lưu xuất",issue.root_escape,false,files) +
          "<h3>Đối sách</h3>" + actionTable(issue,false,() => false,files) +
          "<h3>Xác nhận hiệu quả</h3>" + fieldValue(issue.completion_note) + reportGallery(files,"effect") +
          "<h3>Phê duyệt</h3>" + fieldValue(approval && [events[approval.action],approval.actor_name,showTime(approval.at),approval.note]
            .filter(Boolean).join(" · ")) +
          (attachments[index].status === "rejected" ? "<p>Không tải được minh chứng khi in.</p>" : "") + "</section>";
      }).join("") + "</main></html>");
    doc.close();
    doc.querySelector("[data-print-report]").addEventListener("click",async () => {
      await evidence.waitForImages(doc);
      if (!popup.closed) popup.print();
    });
  }
  function printTicket(id) {
    const ticket = state.cases.find(c => c.id === id);
    if (!ticket) return;
    const popup = window.open("","_blank");
    if (!popup) throw new Error("Trình duyệt đang chặn cửa sổ in.");
    popup.opener = null;
    const issues = caseIssues(id).filter(i => i.status !== "cancelled");
    popup.document.write('<!doctype html><html lang="vi"><meta charset="utf-8"><title>' + esc(ticket.number) +
      '</title><style>body{font:15px Inter,Segoe UI,Arial,sans-serif;color:#0F172A}section{border:1px solid #B8C1CC;padding:12px;margin:8px;break-inside:avoid}h1{margin:0;color:#0F172A}</style>' +
      issues.map(i=>'<section><h1>THẺ NCP ' + esc(ticket.number) + ' #' + i.ordinal + '</h1><p>' +
        esc(ticket.customer || "Nội bộ") + ' · ' + esc(i.title) + '</p><p>Model: ' + esc(productsOf(i).join(", ") || "—") +
        '</p><p>SL nghi vấn: ' + esc(i.suspect_qty ?? "Chưa xác định") + ' · Vị trí: ' + esc(i.isolation_location || "—") +
        '</p><p>Hạn đối sách: ' + esc(showDate(i.due_on)) + '</p></section>').join("") + '</html>');
    popup.document.close();
    popup.print();
  }
  async function click(event) {
    const target = event.target.closest("button");
    if (!target) return;
    const d = target.dataset;
    try {
      if ((d.tab || d.case || d.editTicket || d.close != null || d.clone) && !allowLeave()) return;
      if (d.tab) { closeDetail(); state.drill = null; return setTab(d.tab); }
      if (d.case || d.editTicket) return openDetail(d.case || d.editTicket,d.issue,{edit:!!d.editTicket,countermeasure:d.countermeasure});
      if (d.showEditor != null) {
        const editor = data("[data-ticket-editor]",dialog);
        editor.open = true;
        editor.querySelector("summary").focus();
        return;
      }
      if (d.close != null) { closeDetail(); if (state.tab !== "list") setTab("list"); return; }
      if (d.page) { state.page += +d.page; return renderList(); }
      if (d.toggleFilters != null) {
        showFilters(data("[data-filter]",body).hidden);
        return;
      }
      if (d.clearSearch != null) {
        const input = data("[data-search] [name=q]",body);
        input.value = "";
        input.focus();
        return applySearch(input);
      }
      if (d.clearFilter != null || d.removeFilter) return clearFilter(d.removeFilter);
      if (d.clearDrill != null) { state.drill = null; return renderList(); }
      if (d.overview) {
        const metric = overviewStats.find(([id]) => id === d.overview);
        if (!metric) return;
        state.drill = {label:metric[1],ticketKeys:m.overview(sourceRows(),today())[metric[0]]};
        return setTab("list");
      }
      if (d.reloadLegacy != null) return await loadNcpList();
      if (d.drill != null) { state.drill = drillRows[+d.drill]; return setTab("list"); }
      if (d.addCustomer != null) {
        const section = target.closest("[data-case-fields]");
        section.dataset.showCustomer = "1";
        showCustomer(section);
        data('[name=customer]',section).focus();
        return;
      }
      if (d.addIssue != null) return addIssue(target.closest("form"));
      if (d.openPicker != null) return togglePicker(target.closest("[data-picker]"));
      if (d.pick || d.unpick != null) {
        const picker = target.closest("[data-picker]");
        if (d.pick) {
          data(".nqm-picks",picker).insertAdjacentHTML("beforeend",chip(d.pick,target.textContent));
          closePicker(picker);
        } else {
          target.closest("[data-picked]").remove();
          if (!data(".nqm-pick-menu",picker).hidden) filterPicker(picker);
        }
        data("[data-open-picker]",picker).focus();
        refreshFieldSummary(picker);
        const row = picker.closest("[data-new-issue]");
        if (row) refreshIssuePreview(row);
        return;
      }
      if (d.collapseIssue != null) {
        const row = target.closest("[data-new-issue]");
        refreshIssuePreview(row);
        row.open = false;
        row.querySelector("summary").focus();
        return;
      }
      if (d.copyIssue != null || d.removeIssue != null) {
        const issue = target.closest("[data-new-issue]");
        const extra = newIssueExtra(issue);
        if (d.copyIssue != null) return addIssue(issue.closest("form"),issuePayload(issue,extra),issue);
        const form = issue.closest("form");
        extra.remove();
        issue.remove();
        syncCustomer(form);
        updateSupplementSummary(form);
        return;
      }
      if (d.addProduct != null) {
        const list = data("[data-products]",target.closest("[data-issue-fields]"));
        list.insertAdjacentHTML("beforeend",productRow({},true));
        list.lastElementChild.querySelector("[name=code]").focus();
        return;
      }
      if (d.removeProduct != null) {
        const row = target.closest("[data-new-issue]");
        const form = target.closest("form");
        target.closest("[data-product]").remove();
        syncCustomer(form);
        if (row) refreshIssuePreview(row);
        return;
      }
      if (d.addAction != null) return target.closest("[data-action-group]").insertAdjacentHTML("beforeend",actionRow());
      if (d.saveCountermeasure != null || d.completeCountermeasure != null)
        return await saveCountermeasure(target,d.completeCountermeasure != null);
      if (d.removeAction != null) {
        const row = target.closest('[data-action-row]');
        if (row.hasAttribute("data-existing-action")) {
          if (actionAccess.manager && confirm("Bỏ đối sách khi lưu? Lịch sử và minh chứng đã lưu được giữ lại.")) row.remove();
        } else if (!evidence.hasPending(row) || confirm("Bỏ dòng và các tệp chưa lưu?")) row.remove();
        return;
      }
      if (d.clone) return openDetail(state.detail,null,{ clone:issuePayload(target.closest("[data-edit-issue]")) });
      if (d.report) return await printReport(d.report);
      if (d.export != null) return exportRows();
      if (d.print) return printTicket(d.print);
      if (d.openLegacy != null) return openNcpNewModal();
      if (d.legacyPrint) return printNcpTag(d.legacyPrint);
      if (d.legacyUpdate) return openNcpUpdateModal(d.legacyUpdate);
    } catch (e) { note(e,detailOpen() ? dialog : host); }
  }
  function showCustomer(section) {
    const visible = field(section,"source") !== "Nội bộ" || field(section,"customer") || section.dataset.showCustomer;
    data("[data-customer-field]",section).hidden = !visible;
    data("[data-customer-option]",section).hidden = !!visible;
  }
  function change(event) {
    if (event.target.matches("[data-main-filters] select")) {
      state.filters[event.target.name] = event.target.value;
      state.page = 0;
      renderList();
      return;
    }
    if (event.target.matches("[data-report-month]")) {
      state.month = event.target.value || today().slice(0,7);
      event.target.value = state.month;
      renderDashboard();
      return;
    }
    const target = event.target;
    const form = target.closest("form");
    if (target.name === "defect") {
      const defect = validateDefect(target);
      if (defect) target.value = defectLabel(defect);
    }
    if (["code","model"].includes(target.name)) applyProduct(target.closest("[data-product]"));
    if (["code","model","source","customer"].includes(target.name)) syncCustomer(form);
    refreshFieldSummary(event.target);
    const issue = event.target.closest("[data-new-issue]");
    if (issue) refreshIssuePreview(issue);
  }
  function refreshFieldSummary(target) {
    const extra = target.closest("[data-issue-extra]");
    if (extra) {
      const value = extraPayload(extra);
      data(":scope > summary [data-summary]",extra).textContent = issueExtraSummary(value);
      data("[data-assignment] [data-summary]",extra).textContent = assignmentSummary(value);
    }
    const product = target.closest("[data-product]");
    if (product) data("[data-summary]",product).textContent = [field(product,"name"),field(product,"model")].filter(Boolean).join(" · ");
    if (extra || target.closest("[data-case-extra]")) {
      const form = target.closest("form");
      if (form?.matches("[data-create],[data-edit-case]")) updateSupplementSummary(form);
    }
  }
  function onInput(event) {
    if (event.target.matches("[data-search] [name=q]")) {
      const target = event.target;
      data("[data-clear-search]",body).hidden = !target.value;
      clearTimeout(searchTimer);
      if (!event.isComposing) searchTimer = setTimeout(() => applySearch(target),220);
      return;
    }
    if (event.target.matches("[data-picker-search]")) {
      filterPicker(event.target.closest("[data-picker]"));
    }
    const issue = event.target.closest("[data-new-issue]");
    if (event.target.name === "customer") delete event.target.dataset.auto;
    if (event.target.name === "defect") validateDefect(event.target);
    if (["code","model"].includes(event.target.name)) event.target.setCustomValidity("");
    if (issue && ["defect","other_title"].includes(event.target.name)) {
      refreshIssuePreview(issue);
    }
  }
  return { mount, allowLeave, legacy(rows) {
    state.legacyStatus = rows ? "ready" : "error";
    if (rows) {
      state.legacy = rows;
      legacyRows = rows.map(legacyRow);
    }
    if (host) data("#nqm-isolation-cases").innerHTML = state.legacy.map(c => '<option value="' + esc(c.id_ncp) + '">' +
      esc(c.ma_sp || c.ma_may || "") + '</option>').join("");
    if (host && uid) refreshTasks();
    if (body && state.tab === "list") renderList();
    if (body && state.tab === "mine") renderMine();
    if (body && state.tab === "dashboard") renderOverview();
  } };
})();
