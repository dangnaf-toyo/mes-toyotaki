/* QC Manager workspace for grouped NCP cases. Legacy case links retain their original workflow. */
const NcpQuality = (() => {
  const m = NcpQualityMetrics;
  const departments = ["Đúc", "Bavia", "Gia Công", "Sơn", "Thiết bị", "QC", "Đóng gói"];
  const sources = ["Nội bộ", "Khách hàng", "IPQC", "IQC", "OQC", "Khác"];
  const statuses = { draft:"Chưa trả lời", returned:"Cần bổ sung", review:"Chờ duyệt", approved:"Đã duyệt",
    implementing:"Đang thực hiện", closed:"Hoàn thành", cancelled:"Đã hủy" };
  const dueLabels = { none:"Chưa có hạn", on_time:"Còn hạn", soon:"Sắp đến hạn", overdue:"Quá hạn" };
  const actionFields = { ps_tam_thoi:"Phát sinh · Tạm thời", ps_lau_dai:"Phát sinh · Lâu dài",
    lx_tam_thoi:"Lưu xuất · Tạm thời", lx_lau_dai:"Lưu xuất · Lâu dài" };
  const events = { opened:"Mở vấn đề", edited:"Cập nhật thông tin", case_updated:"Cập nhật phiếu",
    draft:"Lưu nháp", submit:"Gửi duyệt", approve:"Đã duyệt", return:"Trả lại", start:"Bắt đầu thực hiện",
    close:"Hoàn thành", cancel:"Hủy vấn đề", reopen:"Mở lại", request_update:"Yêu cầu bổ sung" };
  const tabs = { dashboard:"Dashboard NCP", list:"Danh sách phiếu", create:"Mở phiếu mới", mine:"Đối sách của tôi" };
  const pageSize = 20;
  const fileTypes = "image/jpeg,image/png,image/webp,application/pdf,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
  const state = { tab:"dashboard", page:0, manager:false, canOpen:false, people:[], cases:[], issues:[], events:[],
    products:[], legacy:[], filters:{ month:m.date(new Date()).slice(0,7) }, drill:null, detail:null };
  let host, body, dialog, mountPromise, uid, loadingDetail = 0, lockedForm;
  const esc = value => escapeHtml(String(value ?? ""));
  const showDate = value => value ? value.slice(0,10).split("-").reverse().join("/") : "—";
  const showTime = value => value ? new Date(value).toLocaleString("vi-VN", { timeZone:"Asia/Ho_Chi_Minh", hour12:false }) : "—";
  const today = () => m.date(new Date());
  const name = person => [person.code, person.name].filter(Boolean).join(" · ");
  const personName = id => state.people.find(p => p.uid === id)?.name || "Tài khoản MES";
  const personLabel = id => {
    const person = state.people.find(p => p.uid === id);
    return person ? name(person) : "Tài khoản MES";
  };
  const normalize = value => String(value ?? "").toLowerCase().normalize("NFD").replace(/\p{M}/gu,"").replace(/đ/g,"d").trim();
  const uniq = values => [...new Set(values.filter(Boolean))];
  const data = (selector, root = host) => root.querySelector(selector);
  const note = (text, root) => {
    const box = data("[data-message]",root);
    if (box) { box.hidden = !text; box.textContent = text || ""; }
  };
  const errorText = error => error?.message || String(error);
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
  const marker = (label,tone = "blue") => '<span class="nqm-chip" data-tone="' + tone + '">' + esc(label) + '</span>';
  const statusChip = status => marker(statuses[status] || status, status === "closed" ? "green" :
    status === "returned" ? "orange" : status === "cancelled" ? "gray" : "blue");
  const dueChip = issue => {
    const key = m.deadline(issue,today());
    return key ? marker(dueLabels[key],key === "overdue" ? "red" : key === "soon" ? "orange" : "gray") : "";
  };

  function multiple(key,label,options,selected = []) {
    return '<div><span>' + esc(label) + '</span><details class="nqm-multi" data-picker="' + key +
      '"><summary>Chọn (' + selected.length + ')</summary><input type="search" data-picker-search aria-label="Tìm ' +
      esc(label) + '" placeholder="Tìm theo tên hoặc mã"><div>' + options.map(([id,text]) =>
      '<label><input type="checkbox" value="' + esc(id) + '"' + (selected.includes(id) ? ' checked' : '') +
      '><span>' + esc(text) + '</span></label>').join("") + '</div></details></div>';
  }
  const peopleChoices = () => state.people.map(p => [p.uid,name(p)]);
  const deptChoices = () => departments.map(d => [d,d]);
  const selected = (root,key) => [...root.querySelectorAll('[data-picker="' + key + '"] input:checked')].map(i => i.value);
  const field = (root,key) => root.querySelector('[name="' + key + '"]')?.value.trim() || "";
  const caseOf = issue => state.cases.find(c => c.id === issue.case_id) || {};
  const actionOwners = issue => Object.values(issue.actions || {}).flatMap(rows=>rows.flatMap(row=>row.owners || []));
  const teams = (issue,ticket = caseOf(issue)) => uniq([...(ticket.handlers || []),...(ticket.responders || []),
    ...(issue.handlers || []),...(issue.responders || []),...actionOwners(issue)]);
  const productsOf = issue => (issue.products || []).flatMap(p => [p.code,p.name,p.model]).filter(Boolean);
  const modelKeys = issue => (issue.products || []).map(p => p.model || p.code || p.name).filter(Boolean);
  const deptsOf = issue => uniq([...(issue.departments || []),...(issue.related_departments || [])]);
  const caseIssues = id => state.issues.filter(i => i.case_id === id);
  const isEditor = ticket => state.manager || ticket.opened_by === uid;
  const canReply = (ticket,issue) => isEditor(ticket) || (ticket.responders || []).includes(uid) || (issue.responders || []).includes(uid);
  const canHandle = (ticket,issue) => isEditor(ticket) || (ticket.handlers || []).includes(uid) || (issue.handlers || []).includes(uid);
  function ownIssues() {
    return state.issues.filter(i => teams(i).includes(uid) || (i.status === "review" && state.manager));
  }
  function ownLegacy() {
    const person = state.people.find(p => p.uid === uid);
    const aliases = person ? [person.code,person.name,person.code + "_" + person.name].filter(Boolean).map(normalize) : [];
    return state.legacy.map(legacyRow).filter(({all}) => all[0].legacyPeople.some(label => aliases.includes(normalize(label))) ||
      (all[0].status === "review" && state.manager));
  }
  function refreshTasks() {
    const count = ownIssues().filter(i => {
      const c = caseOf(i);
      return (["draft","returned"].includes(i.status) && canReply(c,i)) ||
        (i.status === "review" && state.manager) || (["approved","implementing"].includes(i.status) &&
          (canHandle(c,i) || actionOwners(i).includes(uid)));
    }).length + ownLegacy().filter(({all})=>!m.terminal(all[0].status)).length;
    data('[data-tab="mine"]').textContent = tabs.mine + " (" + count + ")";
  }
  async function reload() {
    [state.cases,state.issues,state.events] = await Promise.all([
      read("ncp_m_case","id"),read("ncp_m_issue","id"),
      read("ncp_m_event","id",{ columns:"id,issue_id,at,actor_name,action,old_status,status,snapshot,note" }),
    ]);
    refreshTasks();
  }
  function setTab(tab) {
    if (!tabs[tab]) return;
    state.tab = tab;
    state.page = 0;
    for (const b of host.querySelectorAll("[data-tab]")) b.setAttribute("aria-pressed",String(b.dataset.tab === tab));
    render();
  }
  function refreshOptions() {
    const products = state.products.map(p => '<option value="' + esc(p.ma_sp) + '">' + esc(p.ten_sp || "") + '</option>');
    data("#nqm-product-codes").innerHTML = products.join("");
  }
  async function start() {
    const session = await MesAuth.getSession();
    if (!session?.user?.id) {
      body.textContent = "Đăng nhập MES để quản lý phiếu NCP.";
      return;
    }
    uid = session.user.id;
    [state.manager,state.canOpen,state.people,state.products] = await Promise.all([
      rpc("ncp_m_manager"),rpc("ncp_m_open_role"),rpc("ncp_m_people"),
      read("master_products","ma_sp",{ columns:"ma_sp,ten_sp" }),
    ]);
    state.people = (state.people || []).sort((a,b) => name(a).localeCompare(name(b),"vi"));
    refreshOptions();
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
    host.innerHTML = '<div class="nqm-tabs">' + Object.entries(tabs).map(([key,label]) =>
      button(label,'data-tab="' + key + '" aria-pressed="false"')).join("") + '</div>' +
      '<p class="nqm-error" data-message role="alert" hidden></p><div data-body>Đang tải phiếu NCP…</div>' +
      '<datalist id="nqm-product-codes"></datalist><datalist id="nqm-isolation-cases"></datalist><dialog id="ncp-quality-dialog"></dialog>';
    body = data("[data-body]");
    dialog = data("#ncp-quality-dialog");
    host.addEventListener("click",click);
    host.addEventListener("submit",submit);
    host.addEventListener("change",change);
    host.addEventListener("input",onInput);
    mountPromise = start().catch(e => {
      note(errorText(e),host);
      body.textContent = "Chưa tải được module NCP. Dữ liệu phiếu cũ vẫn có thể tra cứu bên dưới.";
    });
    return mountPromise;
  }

  function productRow(product = {}) {
    return '<div class="nqm-row" data-product>' +
      input("code","Mã sản phẩm",product.code,"text",'list="nqm-product-codes" maxlength="100"') +
      input("name","Tên sản phẩm",product.name,"text",'maxlength="300"') +
      input("model","Model",product.model,"text",'maxlength="100"') + button("Bỏ sản phẩm","data-remove-product") + '</div>';
  }
  function caseFields(ticket = {}) {
    return '<div class="nqm-fields" data-case-fields>' + input("customer","Khách hàng",ticket.customer) +
      select("source","Nguồn phát sinh",sources,ticket.source || "Nội bộ") + input("reference","Số tham chiếu / khiếu nại",ticket.reference) +
      multiple("caseHandlers","Người xử lý chung",peopleChoices(),ticket.handlers) +
      multiple("caseResponders","Người trả lời chung",peopleChoices(),ticket.responders) + area("note","Ghi chú chung",ticket.note) + '</div>';
  }
  function issueFields(issue = {}) {
    return '<div class="nqm-fields" data-issue-fields>' + input("title","Tên lỗi / vấn đề *",issue.title,"text",'required maxlength="300"') +
      area("description","Nội dung vấn đề",issue.description) +
      input("lots","LOT (ngăn cách bằng dấu phẩy)",(issue.lots || []).join(", ")) +
      multiple("departments","Bộ phận phát sinh",deptChoices(),issue.departments) +
      multiple("related_departments","Bộ phận liên quan",deptChoices(),issue.related_departments) +
      input("suspect_qty","SL nghi vấn cần cách ly",issue.suspect_qty,"number",'min="0" step="0.001"') +
      input("reference_ng_qty","SL NG tham khảo",issue.reference_ng_qty,"number",'min="0" step="0.001"') +
      input("isolation_location","Vị trí cách ly",issue.isolation_location) +
      input("isolation_case","Số phiếu cách ly thực tế (nếu có)",issue.isolation_case,"text",'list="nqm-isolation-cases"') +
      input("due_on","Hạn trả lời",issue.due_on,"date") +
      multiple("handlers","Người xử lý vấn đề",peopleChoices(),issue.handlers) +
      multiple("responders","Người trả lời vấn đề",peopleChoices(),issue.responders) + area("note","Ghi chú vấn đề",issue.note) +
      '<div class="nqm-wide"><div data-products>' + (issue.products?.length ? issue.products : [{}]).map(productRow).join("") +
      '</div>' + button("+ Sản phẩm / model","data-add-product") + '</div>' +
      '<label class="nqm-wide">Ảnh và tài liệu<input type="file" data-files multiple accept="' + fileTypes + '"></label></div>';
  }
  function ticketPayload(form) {
    const row = data("[data-case-fields]",form);
    return { customer:field(row,"customer"),source:field(row,"source"),reference:field(row,"reference"),note:field(row,"note"),
      handlers:selected(row,"caseHandlers"),responders:selected(row,"caseResponders") };
  }
  function issuePayload(row) {
    const values = {};
    for (const key of ["title","description","suspect_qty","reference_ng_qty","isolation_location","isolation_case","due_on","note"]) values[key] = field(row,key);
    for (const key of ["departments","related_departments","handlers","responders"]) values[key] = selected(row,key);
    values.lots = field(row,"lots").split(",").map(l => l.trim()).filter(Boolean);
    values.products = [...row.querySelectorAll("[data-product]")].map(product => ({
      code:field(product,"code"),name:field(product,"name"),model:field(product,"model"),
    })).filter(p => p.code || p.name || p.model);
    if (row.dataset.version) values.version = +row.dataset.version;
    return values;
  }
  function issueBlock(issue = {}) {
    return '<details class="nqm-issue" data-new-issue open><summary>' + esc(issue.title || "Vấn đề mới") + '</summary>' +
      issueFields(issue) + '<div class="nqm-actions">' + button("Sao chép","data-copy-issue") +
      button("Xóa dòng","data-remove-issue") + '</div></details>';
  }
  function renderCreate() {
    body.innerHTML = '<section class="panel"><div class="panel-head">Mở phiếu NCP nhiều vấn đề</div><div class="panel-body">' +
      '<form data-create>' + caseFields() + '<div data-new-issues>' + issueBlock() + '</div><div class="nqm-actions">' +
      button("+ Thêm vấn đề","data-add-issue") + '<button class="btn btn-primary">Lưu phiếu</button></div></form></div></section>';
    data("[data-create]",body).dataset.request = crypto.randomUUID();
  }
  function filtersHTML(dashboard) {
    const f = state.filters;
    return '<form class="nqm-filters" data-filter>' +
      input("q","Tìm số phiếu, model, lỗi hoặc người",f.q,"search") + input("month","Tháng",dashboard ? f.month || today().slice(0,7) : f.month,"month") +
      input("from","Từ ngày",f.from,"date") + input("to","Đến ngày",f.to,"date") +
      input("customer","Khách hàng",f.customer) + input("model","Model / mã sản phẩm",f.model) +
      select("department","Bộ phận",departments,f.department,"Tất cả") +
      select("assignee","Người đảm nhiệm",peopleChoices(),f.assignee,"Tất cả") +
      select("source","Nguồn phát sinh",sources,f.source,"Tất cả") +
      select("status","Trạng thái xử lý",Object.entries(statuses),f.status,"Tất cả") +
      select("answer","Trả lời đối sách",[["answered","Đã trả lời"],["waiting","Chưa trả lời"]],f.answer,"Tất cả") +
      select("approval","Phê duyệt",[["review","Chờ duyệt"],["approved","Đã duyệt"],["returned","Trả lại"],["draft","Chưa gửi"]],f.approval,"Tất cả") +
      select("due","Thời hạn",Object.entries(dueLabels),f.due,"Tất cả") +
      select("sort","Sắp xếp",[["recent","Mới nhất"],["due","Hạn gần nhất"],["number","Số phiếu"]],f.sort || "recent") +
      '<div class="nqm-actions"><button class="btn btn-primary">Áp dụng</button>' +
      button("Xóa bộ lọc","data-clear-filter") + '</div></form>';
  }
  function windowDates(defaultMonth) {
    const f = state.filters;
    const month = f.month || (defaultMonth ? today().slice(0,7) : "");
    const start = month ? month + "-01" : "";
    const last = month ? new Date(Date.UTC(+month.slice(0,4),+month.slice(5,7),0)).toISOString().slice(0,10) : "";
    return [f.from || start,f.to || last];
  }
  function matches(issue,ticket,asOf) {
    const f = state.filters;
    const people = teams(issue,ticket);
    const legacyLabels = issue.legacyPeople || [];
    const product = productsOf(issue);
    const approval = ["implemented","implementing","closed"].includes(issue.status) ? "approved" : issue.status;
    const target = [ticket.number,ticket.customer,ticket.opened_name,issue.title,issue.description,...product,...deptsOf(issue),
      ...people.map(personLabel),...legacyLabels].join(" ");
    const assignee = state.people.find(p => p.uid === f.assignee);
    return (!f.q || normalize(target).includes(normalize(f.q))) &&
      (!f.customer || normalize(ticket.customer).includes(normalize(f.customer))) &&
      (!f.model || normalize(product.join(" ")).includes(normalize(f.model))) &&
      (!f.department || deptsOf(issue).some(d=>normalize(d)===normalize(f.department))) &&
      (!f.assignee || people.includes(f.assignee) || legacyLabels.some(n => [assignee?.code,assignee?.name].filter(Boolean)
        .some(value => normalize(n).includes(normalize(value))))) &&
      (!f.source || ticket.source === f.source) && (!f.status || issue.status === f.status) &&
      (!f.answer || (f.answer === "answered") === m.replied(issue.status)) &&
      (!f.approval || f.approval === approval) && (!f.due || f.due === m.deadline(issue,asOf));
  }
  function legacyRow(c) {
    const status = c.trang_thai === "dong" ? "closed" :
      { cho_duyet:"review",da_duyet:"approved",tu_choi:"returned" }[c.rc_trang_thai_duyet] || "draft";
    const ticket = { id:c.id_ncp,number:c.id_ncp,legacy:true,opened_at:c.ngay_tao,opened_name:c.nguoi_mo_case,
      customer:c.source_customer_name || c.source_customer_code,
      source:{ customer:"Khách hàng",machine:"IPQC",department:"Nội bộ" }[c.source_type] || c.source_type };
    const issue = { title:c.mo_ta_loi,products:[{ code:c.ma_sp,name:c.ten_sp }],departments:[c.source_department].filter(Boolean),
      status,due_on:c.han_tra_loi_doi_sach,legacyPeople:[c.nguoi_dam_nhiem,c.nguoi_dam_nhiem_doi_sach].filter(Boolean) };
    return { ticket,all:[issue],hit:[issue] };
  }
  function listRows() {
    const [from,to] = windowDates(false);
    const now = today();
    const rows = [];
    for (const ticket of state.cases) {
      const all = caseIssues(ticket.id);
      if (!all.length || (!state.drill && ((from && m.date(ticket.opened_at)<from) || (to && m.date(ticket.opened_at)>to)))) continue;
      const hit = all.filter(i => state.drill ? state.drill.ids.includes(i.id) : matches(i,ticket,now));
      if (hit.length) rows.push({ ticket,all,hit });
    }
    if (!state.drill) for (const c of state.legacy) {
      const row = legacyRow(c);
      const {ticket,all:[issue]} = row;
      if ((from && m.date(ticket.opened_at)<from) || (to && m.date(ticket.opened_at)>to)) continue;
      if (matches(issue,ticket,now)) rows.push(row);
    }
    const key = row => row.all.map(i => i.due_on).filter(Boolean).sort()[0] || "9999";
    return rows.sort((a,b) => state.filters.sort === "number" ? a.ticket.number.localeCompare(b.ticket.number,"vi",{numeric:true}) :
      state.filters.sort === "due" ? key(a).localeCompare(key(b)) : String(b.ticket.opened_at).localeCompare(String(a.ticket.opened_at)));
  }
  function caseStatus(issues) {
    if (issues.every(i => i.status === "cancelled")) return "cancelled";
    if (issues.every(i => m.terminal(i.status))) return "closed";
    return "Đang xử lý";
  }
  function table(headers,rows) {
    return '<div class="nqm-scroll"><table><thead><tr>' + headers.map(x => '<th>' + esc(x) + '</th>').join("") +
      '</tr></thead><tbody>' + rows.map(row => '<tr>' + row.map(cell => '<td>' + cell + '</td>').join("") +
      '</tr>').join("") + '</tbody></table></div>';
  }
  function renderList() {
    const rows = listRows();
    const pages = Math.max(1,Math.ceil(rows.length/pageSize));
    state.page = Math.min(state.page,pages-1);
    body.innerHTML = (state.drill ? '<p>' + esc(state.drill.label) + ' ' + button("Bỏ lọc biểu đồ","data-clear-drill") + '</p>' : filtersHTML(false)) +
      '<div class="nqm-actions">' + button("Xuất Excel","data-export") + '<span>' + rows.length + ' phiếu</span></div>' +
      (rows.length ? table(["Số phiếu","Ngày mở","Khách hàng","Model / mã SP","Vấn đề","Bộ phận","Đảm nhiệm","Đã trả lời",
        "Hoàn thành","Hạn gần nhất","Quá hạn","Trạng thái","Thao tác"],rows.slice(state.page*pageSize,(state.page+1)*pageSize).map(({ticket,all}) => {
        const legacy = ticket.legacy;
        const issue = all[0];
        const detail = legacy ? '<a href="ncp-detail.html?id=' + encodeURIComponent(ticket.id) + '">' + esc(ticket.number) + '</a>' :
          button(ticket.number,'data-case="' + esc(ticket.id) + '"');
        const actions = legacy ? '<a class="btn btn-outline" href="ncp-detail.html?id=' + encodeURIComponent(ticket.id) +
          '">Đối sách</a> ' + button("Cập nhật",'data-legacy-update="' + esc(ticket.id) + '"') + ' ' +
          button("In thẻ",'data-legacy-print="' + esc(ticket.id) + '"') :
          button("Xem / Đối sách",'data-case="' + esc(ticket.id) + '"') + ' ' + button("In thẻ",'data-print="' + esc(ticket.id) + '"');
        return [detail,esc(showDate(m.date(ticket.opened_at))),esc(ticket.customer || "—"),esc(uniq(all.flatMap(productsOf)).join(", ") || "—"),
          esc(all.length),esc(uniq(all.flatMap(deptsOf)).join(", ") || "—"),
          esc((legacy ? issue.legacyPeople : uniq(all.flatMap(i => teams(i,ticket))).map(personName)).join(", ") || "—"),
          all.filter(i => m.replied(i.status)).length + "/" + all.length,
          all.filter(i => i.status === "closed").length + "/" + all.length,
          esc(showDate(all.filter(i => !m.replied(i.status) && !m.terminal(i.status)).map(i => i.due_on).filter(Boolean).sort()[0])),
          esc(all.filter(i => m.deadline(i,today()) === "overdue").length),statusChip(caseStatus(all)),actions];
      })) : "<p>Không có phiếu theo bộ lọc.</p>") +
      '<div class="nqm-actions">' + button("Trang trước",'data-page="-1"' + (state.page ? "" : " disabled")) +
      '<span>Trang ' + (state.page+1) + '/' + pages + '</span>' + button("Trang sau",'data-page="1"' + (state.page+1 < pages ? "" : " disabled")) + '</div>';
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
    if (from > to) { body.innerHTML = filtersHTML(true) + '<p class="nqm-error">Từ ngày phải trước hoặc bằng đến ngày.</p>'; return; }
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
    const metrics = [
      ["Phiếu phát sinh",openedTickets.length,opened],["Vấn đề phát sinh",report.added,opened],
      ["Phiếu tồn đầu kỳ",uniq(report.rows.filter(r=>r.startOpen).map(r=>r.issue.case_id)).length,report.rows.filter(r=>r.startOpen)],
      ["Vấn đề tồn đầu kỳ",report.start,report.rows.filter(r => r.startOpen)],["Mở lại",report.reopened,report.rows.filter(r => r.reopened)],
      ["Đóng hoàn thành trong kỳ",report.completed,closed],["Đã hủy trong kỳ",report.cancelled,report.rows.filter(r => r.cancelled)],
      ["Phiếu hoàn thành trong kỳ",closedTickets.length,closed.filter(r=>closedTickets.includes(r.issue.case_id))],
      ["Phiếu tồn cuối kỳ",uniq(end.map(r=>r.issue.case_id)).length,end],["Vấn đề tồn cuối kỳ",report.end,end],["Đã trả lời trong kỳ",replies.length,replies],
      ["Chưa trả lời cuối kỳ",end.filter(r => !m.replied(r.issue.status)).length,end.filter(r => !m.replied(r.issue.status))],
      ["Chờ duyệt",end.filter(r=>r.issue.status==="review").length,end.filter(r=>r.issue.status==="review")],
      ["Đã duyệt, chờ thực hiện",end.filter(r=>r.issue.status==="approved").length,end.filter(r=>r.issue.status==="approved")],
      ["Đang thực hiện",end.filter(r=>r.issue.status==="implementing").length,end.filter(r=>r.issue.status==="implementing")],
      ["Sắp đến hạn",soon.length,soon],["Quá hạn",overdue.length,overdue],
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
    const departmentRows = departments.map(d => {
      const rows = report.rows.filter(r=>deptsOf(r.issue).includes(d));
      const answers = rows.filter(r=>timedReplies.includes(r));
      return [button(d,drill("Tiến độ · " + d,rows)),rows.filter(r=>r.added).length,rows.filter(r=>r.endOpen).length,
        rows.reduce((n,r)=>n+r.completed.length,0),esc(percent(answers.filter(r=>r.onTime).length,answers.length))];
    });
    const scale = Math.max(1,...monthSeries.flatMap(({result})=>[result.added,result.completed]));
    const trend = '<div class="nqm-actions nqm-legend">' + marker("Phát sinh") + ' ' + marker("Hoàn thành","green") + '</div>' +
      monthSeries.map(({month,result})=>'<div class="nqm-trend-row">' + button(month,drill("Xu hướng " + month,result.rows)) +
        '<div><progress class="nqm-series-new" aria-label="Phát sinh ' + month + '" max="' + scale + '" value="' +
        result.added + '"></progress> ' + result.added + '<br><progress class="nqm-series-done" aria-label="Hoàn thành ' +
        month + '" max="' + scale + '" value="' + result.completed + '"></progress> ' + result.completed + '</div></div>').join("");
    body.innerHTML = filtersHTML(true) + '<p class="nqm-muted">Thống kê ' + esc(showDate(from)) + ' – ' + esc(showDate(to)) +
      ' theo lịch sử sự kiện của phiếu nhiều vấn đề. Phiếu cũ tra cứu được trong danh sách. Số tồn lịch sử chưa bao gồm phiếu cũ do thiếu mốc đóng và mở lại có cấu trúc.</p>' +
      '<div class="nqm-metrics">' + metrics.map(([label,value,rows]) => '<button class="nqm-metric" ' + drill(label,rows) +
      '><span>' + esc(label) + '</span><b>' + esc(value) + '</b></button>').join("") + '</div>' +
      '<h4>Xu hướng 6 tháng</h4><div class="nqm-trend">' + trend + '</div>' +
      table(["Tháng","Tồn đầu","Phát sinh","Mở lại","Hoàn thành","Hủy","Tồn cuối"],months) +
      '<h4>Tiến độ theo bộ phận</h4>' + table(["Bộ phận","Phát sinh","Tồn cuối","Hoàn thành","Trả lời đúng hạn"],departmentRows) +
      '<div class="nqm-chart">' + chart("Theo khách hàng",r=>[r.issue.customer]) + chart("Theo model",r=>modelKeys(r.issue)) +
      chart("Theo người đảm nhiệm",r=>teams(r.issue,{ handlers:r.issue.case_handlers,responders:r.issue.case_responders }).map(personName)) +
      chart("Lỗi thường gặp",r=>[r.issue.title]) + chart("Vấn đề quá hạn",r=>overdue.includes(r) ? [r.issue.title] : []) + '</div>';
    if (state.manager) loadSettings();
  }
  async function loadSettings() {
    const slot = document.createElement("details");
    slot.className = "nqm-issue";
    slot.innerHTML = "<summary>Cấu hình nhắc nhở</summary>";
    body.append(slot);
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
    const list = ownIssues().map(i => ({ issue:i,ticket:caseOf(i) })).concat(ownLegacy().map(row=>({ issue:row.all[0],ticket:row.ticket })));
    body.innerHTML = list.length ? table(["Số phiếu","Khách hàng","Vấn đề","Model / mã SP","Bộ phận","Hạn","Tiến độ"],
      list.sort(({issue:a},{issue:b}) => Number(m.terminal(a.status))-Number(m.terminal(b.status)) ||
        (a.due_on || "9999").localeCompare(b.due_on || "9999")).map(({issue:i,ticket:c}) => {
        const link = c.legacy ? '<a href="ncp-detail.html?id=' + encodeURIComponent(c.id) + '">' + esc(c.number) + '</a>' :
          button(c.number,'data-case="' + esc(c.id) + '" data-issue="' + esc(i.id) + '"');
        return [link,esc(c.customer || "—"),esc(i.title),
          esc(productsOf(i).join(", ") || "—"),esc(deptsOf(i).join(", ") || "—"),esc(showDate(i.due_on)) + " " + dueChip(i),statusChip(i.status)];
      })) : "<p>Chưa có nhiệm vụ NCP được giao.</p>";
  }
  function render() {
    note("",host);
    if (state.tab === "create" && state.canOpen) renderCreate();
    else if (state.tab === "list") renderList();
    else if (state.tab === "mine") renderMine();
    else renderDashboard();
  }

  function actionRow(value = {}, editable = true) {
    const disabled = editable ? "" : "readonly";
    return '<div class="nqm-fields nqm-issue" data-action-row>' + area("content","Nội dung",value.content,disabled) +
      (editable ? multiple("owners","Người thực hiện",peopleChoices(),value.owners) :
        '<div><span class="nqm-muted">Người thực hiện</span><div>' + esc((value.owners || []).map(personName).join(", ") || "—") + '</div></div>') +
      input("due_on","Hạn thực hiện",value.due_on,"date",disabled) + area("evaluation","Đánh giá",value.evaluation,disabled) +
      (editable ? button("Bỏ dòng","data-remove-action") : "") + '</div>';
  }
  function responsePanel(ticket,issue) {
    const editable = canReply(ticket,issue) && ["draft","returned"].includes(issue.status);
    const disabled = editable ? "" : "readonly";
    return '<form class="nqm-stack" data-response="' + issue.id + '" data-version="' + issue.version + '">' +
      '<div class="nqm-fields">' + area("root_occurrence","Nguyên nhân phát sinh",issue.root_occurrence,disabled) +
      area("root_escape","Nguyên nhân lưu xuất",issue.root_escape,disabled) + '</div>' +
      Object.entries(actionFields).map(([key,label]) => {
        const rows = issue.actions?.[key] || [];
        return '<details class="nqm-issue" data-action-group="' + key + '"' + (rows.length || (editable && key==="ps_tam_thoi") ? " open" : "") +
          '><summary>' + esc(label) + '</summary><div data-action-rows>' + (rows.length ? rows : editable ? [{}] : [])
            .map(row=>actionRow(row,editable)).join("") +
            (!rows.length && !editable ? '<p class="nqm-muted">Chưa có nội dung.</p>' : "") + '</div>' +
          (editable ? button("+ Thêm dòng đối sách","data-add-action") : "") + '</details>';
      }).join("") +
      (editable ? '<div class="nqm-actions"><button class="btn btn-outline" name="draft">Lưu nháp</button>' +
      '<button class="btn btn-primary" name="submit">Gửi duyệt</button></div>' : "") + '</form>';
  }
  function workflow(ticket,issue) {
    const actions = {};
    if (state.manager && issue.status === "review") { actions.approve = "Duyệt"; actions.return = "Trả lại"; }
    if (canHandle(ticket,issue) && issue.status === "approved") actions.start = "Bắt đầu thực hiện";
    if (canHandle(ticket,issue) && ["approved","implementing"].includes(issue.status)) actions.close = "Xác nhận hoàn thành";
    if (state.manager && !m.terminal(issue.status)) { actions.request_update = "Yêu cầu bổ sung"; actions.cancel = "Hủy vấn đề"; }
    if (state.manager && m.terminal(issue.status)) actions.reopen = "Mở lại";
    if (!Object.keys(actions).length) return "";
    return '<form class="nqm-stack" data-work="' + issue.id + '" data-version="' + issue.version + '">' +
      area("note","Ghi chú quyết định / kết quả thực hiện","") + '<div class="nqm-actions">' +
      Object.entries(actions).map(([key,label]) => '<button class="btn btn-outline" name="' + key + '">' + esc(label) + '</button>').join("") +
      '</div></form>';
  }
  function detailIssue(ticket,issue,open) {
    const timeline = state.events.filter(e => e.issue_id === issue.id).slice().reverse();
    const info = [
      ["Sản phẩm / model",productsOf(issue).join(", ")],["Bộ phận phát sinh",(issue.departments || []).join(", ")],
      ["Bộ phận liên quan",(issue.related_departments || []).join(", ")],["LOT",(issue.lots || []).join(", ")],
      ["SL nghi vấn",issue.suspect_qty],["SL NG tham khảo",issue.reference_ng_qty],["Vị trí cách ly",issue.isolation_location],
      ["Hạn trả lời",showDate(issue.due_on)],["Đảm nhiệm xử lý",uniq([...(ticket.handlers || []),...issue.handlers]).map(personName).join(", ")],
      ["Đảm nhiệm đối sách",uniq([...(ticket.responders || []),...issue.responders]).map(personName).join(", ")],
      ["Nội dung",issue.description],["Ghi chú",issue.note],["Ghi chú duyệt",issue.review_note],["Kết quả thực hiện",issue.completion_note],
    ];
    return '<details class="nqm-issue" id="issue-' + issue.id + '"' + (open ? " open" : "") + '><summary>#' +
      issue.ordinal + ' ' + esc(issue.title) + ' ' + statusChip(issue.status) + ' ' + dueChip(issue) + '</summary><dl class="nqm-fields">' +
      info.map(([k,v]) => '<div><dt class="nqm-muted">' + esc(k) + '</dt><dd style="margin:0">' + esc(v === 0 ? "0" : v || "—") + '</dd></div>').join("") +
      '</dl>' + (issue.isolation_case ? '<p><a href="ncp-detail.html?id=' + encodeURIComponent(issue.isolation_case) +
        '" target="_blank" rel="noopener">Phiếu cách ly ' + esc(issue.isolation_case) + '</a></p>' : "") +
      '<h4>Nguyên nhân và đối sách</h4>' + responsePanel(ticket,issue) + workflow(ticket,issue) +
      '<h4>Ảnh và tài liệu minh chứng</h4><div class="nqm-evidence" data-evidence="' + issue.id + '">Đang tải…</div>' +
      (["draft","returned","approved","implementing"].includes(issue.status) &&
        (canHandle(ticket,issue) || canReply(ticket,issue) || actionOwners(issue).includes(uid)) ?
        '<form class="nqm-actions" data-attach="' + issue.id + '"><input type="file" aria-label="Ảnh và tài liệu minh chứng" data-files multiple accept="' +
        fileTypes + '" required><button class="btn btn-outline">Tải tệp</button></form>' : "") +
      (isEditor(ticket) && !m.terminal(issue.status) ?
        '<details><summary>Cập nhật hoặc sao chép vấn đề</summary><form data-edit-issue="' + issue.id + '" data-version="' + issue.version + '">' +
        issueFields(issue) + '<div class="nqm-actions"><button class="btn btn-primary">Lưu cập nhật</button>' +
        button("Sao chép thành vấn đề mới",'data-clone="' + issue.id + '"') + '</div></form></details>' : "") +
      '<details><summary>Lịch sử xử lý (' + timeline.length + ')</summary>' +
      table(["Thời điểm","Người thực hiện","Thao tác","Ghi chú"],timeline.map(e=>[esc(showTime(e.at)),esc(e.actor_name || "Hệ thống"),
        esc(events[e.action] || e.action),esc(e.note || "—")])) + '</details></details>';
  }
  async function showEvidence(issueId) {
    const slot = data('[data-evidence="' + issueId + '"]',dialog);
    if (!slot) return;
    const bucket = sb.storage.from("ncp-issue-evidence");
    try {
      const { data:objects,error } = await bucket.list(issueId,{ limit:100,sortBy:{ column:"created_at",order:"desc" } });
      if (error) throw error;
      const links = await Promise.all((objects || []).map(async object => {
        const { data:link,error } = await bucket.createSignedUrl(issueId + "/" + object.name,900);
        if (error) throw error;
        const filename = object.name.replace(/^[0-9a-f-]{36}_/,"");
        const safe = Qc02View.safeUrl(link.signedUrl);
        if (!safe) return "";
        return '<a target="_blank" rel="noopener" href="' + esc(safe) + '">' +
          (/\.(jpg|jpeg|png|webp)$/i.test(filename) ? '<img loading="lazy" alt="' + esc(filename) + '" src="' + esc(safe) + '">' : "") +
          esc(filename) + '</a>';
      }));
      slot.innerHTML = links.filter(Boolean).join("") || "Chưa có tệp.";
    } catch (e) { slot.textContent = errorText(e); }
  }
  async function openDetail(id,focus,options = {}) {
    const request = ++loadingDetail;
    const ticket = state.cases.find(c => c.id === id);
    if (!ticket) { note("Không tìm thấy phiếu hoặc bạn không có quyền xem.",host); return; }
    state.detail = id;
    const issues = caseIssues(id).sort((a,b) => a.ordinal-b.ordinal);
    dialog.innerHTML = '<div class="nqm-actions">' + button("Đóng","data-close") + button("In thẻ",'data-print="' + id + '"') +
      '</div><h2>' + esc(ticket.number) + ' · ' + esc(ticket.customer || "NCP") + '</h2><p>' + esc(ticket.source) + ' · ' +
      esc(ticket.opened_name) + ' · ' + esc(showTime(ticket.opened_at)) + '</p><p>' + esc(ticket.reference || "") + ' ' + esc(ticket.note || "") +
      '</p><p class="nqm-error" data-message role="alert" hidden></p>' +
      (options.message ? '<p class="nqm-muted">' + esc(options.message) + '</p>' : "") +
      (isEditor(ticket) ? '<details><summary>Cập nhật thông tin và phân công chung</summary><form data-edit-case data-version="' + ticket.version + '">' +
        caseFields(ticket) + '<button class="btn btn-primary">Lưu thông tin phiếu</button></form></details>' : "") +
      issues.map((i,index) => detailIssue(ticket,i,focus ? focus === i.id : index===0)).join("") +
      (isEditor(ticket) ? '<details class="nqm-issue" data-append-panel' + (options.clone ? " open" : "") +
        '><summary>+ Thêm vấn đề</summary><form data-append>' + issueFields(options.clone || {}) +
        '<button class="btn btn-primary">Lưu vấn đề mới</button></form></details>' : "");
    if (!dialog.open) dialog.showModal();
    if (focus) data("#issue-" + CSS.escape(focus),dialog)?.scrollIntoView({ block:"start" });
    if (request === loadingDetail) for (const issue of issues) showEvidence(issue.id);
  }

  async function upload(issueId,files) {
    const failures = [];
    for (const file of files) {
      if (!fileTypes.split(",").includes(file.type) || file.size > 10485760) { failures.push(file.name); continue; }
      const filename = file.name.replace(/[^a-zA-Z0-9._-]+/g,"_").slice(-100);
      const { error } = await sb.storage.from("ncp-issue-evidence").upload(issueId + "/" + crypto.randomUUID() + "_" + filename,file,{upsert:false});
      if (error) failures.push(file.name);
    }
    return failures;
  }
  const filesIn = root => [...(data("[data-files]",root)?.files || [])];
  const uploadNote = files => files.length ? "Đã lưu phiếu. Tải lại tệp chưa gửi được: " + files.join(", ") : "";
  function responsePayload(form) {
    const actions = Object.fromEntries([...form.querySelectorAll("[data-action-group]")].map(group => [
      group.dataset.actionGroup,[...group.querySelectorAll("[data-action-row]")].map(row => ({
        content:field(row,"content"),owners:selected(row,"owners"),due_on:field(row,"due_on"),evaluation:field(row,"evaluation"),
      })).filter(a=>a.content || a.owners.length || a.due_on || a.evaluation),
    ]));
    return { root_occurrence:field(form,"root_occurrence"),root_escape:field(form,"root_escape"),actions };
  }
  async function submit(event) {
    const form = event.target;
    if (!host.contains(form)) return;
    event.preventDefault();
    if (form.matches("[data-filter]")) {
      state.filters = Object.fromEntries(new FormData(form));
      state.page = 0;
      state.drill = null;
      render();
      return;
    }
    if (lockedForm) return;
    lockedForm = form;
    const submitter = event.submitter;
    if (submitter) submitter.disabled = true;
    const location = dialog.contains(form) ? dialog : host;
    try {
      note("",location);
      let id = state.detail;
      let issueId = form.dataset.response || form.dataset.work || form.dataset.editIssue || form.dataset.attach;
      let failed = [];
      if (form.matches("[data-create]")) {
        const items = [...form.querySelectorAll("[data-new-issue]")];
        if (!items.length) throw new Error("Thêm ít nhất một vấn đề.");
        id = await rpc("ncp_m_create",{ p_request:form.dataset.request,p_case:ticketPayload(form),p_issues:items.map(issuePayload) });
        const saved = await read("ncp_m_issue","ordinal",{ key:"case_id",value:id });
        for (const [index,item] of items.entries()) if (saved[index]) failed.push(...await upload(saved[index].id,filesIn(item)));
        state.filters = {};
        setTab("list");
      } else if (form.matches("[data-edit-case]")) {
        await rpc("ncp_m_update_case",{ p_case:id,p_payload:{ ...ticketPayload(form),version:+form.dataset.version } });
      } else if (form.matches("[data-edit-issue],[data-append]")) {
        issueId = await rpc("ncp_m_write_issue",{ p_case:id,p_issue:issueId || null,p_payload:issuePayload(form) });
        failed = await upload(issueId,filesIn(form));
      } else if (form.matches("[data-response],[data-work]")) {
        await rpc("ncp_m_work",{ p_issue:issueId,p_version:+form.dataset.version,p_action:submitter?.name || "draft",
          p_payload:form.matches("[data-response]") ? responsePayload(form) : { note:field(form,"note") } });
      } else if (form.matches("[data-attach]")) {
        failed = await upload(issueId,filesIn(form));
      } else if (form.matches("[data-settings]")) {
        await rpc("ncp_m_save_settings",{ p_enabled:form.elements.enabled.checked,p_hour:+field(form,"hour") });
        form.insertAdjacentHTML("beforeend",'<span class="nqm-muted">Đã lưu.</span>');
        return;
      } else return;
      await reload();
      if (state.tab !== "create") render();
      if (id) await openDetail(id,issueId,{ message:uploadNote(failed) });
    } catch (e) { note(errorText(e),location); }
    finally { lockedForm = null; if (submitter) submitter.disabled = false; }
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
  function printTicket(id) {
    const ticket = state.cases.find(c => c.id === id);
    if (!ticket) return;
    const popup = window.open("","_blank");
    if (!popup) throw new Error("Trình duyệt đang chặn cửa sổ in.");
    popup.opener = null;
    const issues = caseIssues(id).filter(i => i.status !== "cancelled");
    popup.document.write('<!doctype html><html lang="vi"><meta charset="utf-8"><title>' + esc(ticket.number) +
      '</title><style>body{font:15px Arial}section{border:1px solid;padding:12px;margin:8px;break-inside:avoid}h1{margin:0}</style>' +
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
      if (d.tab) { state.drill = null; if (d.tab === "list") state.filters.month = ""; return setTab(d.tab); }
      if (d.case) return openDetail(d.case,d.issue);
      if (d.close != null) return dialog.close();
      if (d.page) { state.page += +d.page; return renderList(); }
      if (d.clearFilter != null) { state.filters = {}; return render(); }
      if (d.clearDrill != null) { state.drill = null; return renderList(); }
      if (d.drill != null) { state.drill = drillRows[+d.drill]; return setTab("list"); }
      if (d.addIssue != null) return data("[data-new-issues]",body).insertAdjacentHTML("beforeend",issueBlock());
      if (d.copyIssue != null) return target.closest("[data-new-issue]").insertAdjacentHTML("afterend",issueBlock(issuePayload(target.closest("[data-new-issue]"))));
      if (d.removeIssue != null) return target.closest("[data-new-issue]").remove();
      if (d.addProduct != null) return data("[data-products]",target.closest("[data-issue-fields]")).insertAdjacentHTML("beforeend",productRow());
      if (d.removeProduct != null) return target.closest("[data-product]").remove();
      if (d.addAction != null) return data("[data-action-rows]",target.closest("[data-action-group]")).insertAdjacentHTML("beforeend",actionRow());
      if (d.removeAction != null) return target.closest("[data-action-row]").remove();
      if (d.clone) return openDetail(state.detail,null,{ clone:issuePayload(target.closest("[data-edit-issue]")) });
      if (d.export != null) return exportRows();
      if (d.print) return printTicket(d.print);
      if (d.legacyPrint) return printNcpTag(d.legacyPrint);
      if (d.legacyUpdate) return openNcpUpdateModal(d.legacyUpdate);
    } catch (e) { note(errorText(e),dialog.open ? dialog : host); }
  }
  function change(event) {
    const picker = event.target.closest("[data-picker]");
    if (picker) picker.querySelector("summary").textContent = "Chọn (" + picker.querySelectorAll("input:checked").length + ")";
    if (event.target.matches('[name="code"]')) {
      const row = event.target.closest("[data-product]");
      const p = state.products.find(item => item.ma_sp === event.target.value.trim());
      const destination = data('[name="name"]',row);
      if (p && !destination.value.trim()) destination.value = p.ten_sp || "";
    }
  }
  function onInput(event) {
    if (event.target.matches("[data-picker-search]")) {
      for (const label of event.target.closest("[data-picker]").querySelectorAll("label"))
        label.hidden = !normalize(label.textContent).includes(normalize(event.target.value));
    }
    const issue = event.target.closest("[data-new-issue]");
    if (issue && event.target.name === "title") issue.querySelector("summary").textContent = event.target.value.trim() || "Vấn đề mới";
  }
  return { mount, legacy(rows) {
    state.legacy = rows || [];
    if (host) data("#nqm-isolation-cases").innerHTML = state.legacy.map(c => '<option value="' + esc(c.id_ncp) + '">' +
      esc(c.ma_sp || c.ma_may || "") + '</option>').join("");
    if (host && uid) refreshTasks();
    if (body && state.tab === "list") renderList();
    if (body && state.tab === "mine") renderMine();
  } };
})();
