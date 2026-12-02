/* Independent NCP sources. Existing NG-linked opening and all disposition RPCs remain. */
const MesNcpSource = (() => {
  const el = (id) => document.getElementById(id);
  // T431: lỗi tiếng Việt giữ nguyên; lỗi kỹ thuật → câu dễ hiểu, chi tiết để dòng cuối.
  const loi = (e) => {
    const m = e?.message || String(e);
    if (/[À-ỹ]/.test(m) && !/\b(relation|column|function|violates|syntax)\b/i.test(m)) return m;
    const goc = /permission denied|row-level security|42501/i.test(m)
      ? "Bạn không có quyền thực hiện thao tác này."
      : "Không thực hiện được. Thử lại hoặc báo quản trị hệ thống.";
    return goc + "\n\nChi tiết kỹ thuật: " + m;
  };
  let products = [],
    accounts = [],
    requestId = "",
    busy = false;
  const block = document.createElement("section");
  block.innerHTML =
    '<div class="field-row"><label>Nguồn phát sinh</label><select id="ncp-source-type"><option value="machine">Máy đúc/IPQC</option><option value="department">Công đoạn hoặc bộ phận khác</option><option value="customer">Khách hàng</option></select></div><div class="field-row" id="ncp-source-product-wrap"><label>Tìm sản phẩm từ danh mục</label><input id="ncp-source-product" list="ncp-source-products" placeholder="Tìm mã / tên sản phẩm"><datalist id="ncp-source-products"></datalist></div><div class="field-row"><label>Bộ phận/công đoạn phát sinh hoặc liên quan</label><input id="ncp-source-department" list="ncp-source-departments"><datalist id="ncp-source-departments"><option>Gia công</option><option>Bavia</option><option>Phun bi</option><option>Sơn</option><option>Kho</option><option>Gia công ngoài</option></datalist></div><div class="field-row" id="ncp-source-customer-wrap"><label>Khách hàng</label><select id="ncp-source-customer"><option value="">Chọn khách hàng</option></select></div><datalist id="ncp-source-accounts"></datalist>';
  el("ncp-src-ng-wrap").after(block);
  function manual() {
    return document.querySelector("input[name=ncp-src]:checked").value === "thu_cong";
  }
  function source() {
    return el("ncp-source-type").value;
  }
  function display() {
    const isManual = manual(),
      machine = !isManual || source() === "machine";
    block.hidden = !isManual;
    el("ncp-ma-may").closest(".field-row").hidden = !machine;
    el("ncp-so-khuon").closest(".field-row").hidden = !machine;
    el("ncp-ma-sp").closest(".field-row").hidden = isManual;
    el("ncp-source-customer-wrap").hidden = source() !== "customer";
  }
  const previousSource = ncpSourceChanged;
  ncpSourceChanged = () => {
    previousSource();
    display();
  };
  el("ncp-source-type").onchange = display;
  const previousOpen = openNcpNewModal;
  openNcpNewModal = async () => {
    await previousOpen();
    requestId = crypto.randomUUID();
    await ncpNewImages.reset();
    el("ncp-source-type").value = "machine";
    for (const id of ["ncp-source-product", "ncp-source-department", "ncp-source-customer"]) el(id).value = "";
    try {
      products = await Qc02Data.readAll("master_products");
      const response = await sb.rpc("qc_danh_sach_tai_khoan");
      if (response.error) throw Error(response.error.message);
      accounts = response.data || [];
      const models = el("ncp-source-products");
      models.replaceChildren();
      const customers = new Map();
      for (const p of products) {
        const option = new Option(p.ma_sp + " — " + (p.ten_sp || ""), p.ma_sp + " — " + (p.ten_sp || ""));
        models.append(option);
        const key = p.ma_khach_hang || p.ten_khach_hang;
        if (key) customers.set(key, [p.ma_khach_hang, p.ten_khach_hang].filter(Boolean).join(" — "));
      }
      el("ncp-source-customer").replaceChildren(new Option("Chọn khách hàng", ""));
      for (const [key, label] of customers) el("ncp-source-customer").add(new Option(label, key));
      const people = el("ncp-source-accounts");
      people.replaceChildren();
      for (const p of accounts)
        people.append(new Option(p.full_name || p.username, p.username + " — " + (p.full_name || p.username)));
      for (const id of ["ncp-nguoi-dam-nhiem", "ncp-nguoi-dam-nhiem-doi-sach"]) el(id).setAttribute("list", people.id);
    } catch (e) {
      accounts = [];
      alert("Không tải được danh mục nguồn phiếu: " + loi(e));
    }
    display();
  };
  el("ncp-source-product").onchange = () => {
    const text = el("ncp-source-product").value,
      p = products.find((p) => p.ma_sp === text || p.ma_sp + " — " + (p.ten_sp || "") === text);
    el("ncp-ma-sp").value = p?.ma_sp || "";
    onNcpMaSpChanged();
  };
  function person(id) {
    const value = el(id).value.trim(),
      p = accounts.find((p) => p.username === value || p.username + " — " + (p.full_name || p.username) === value);
    if (!p) throw Error("Chọn người đảm nhiệm từ tài khoản trung tâm");
    return p.username;
  }
  const previousSubmit = submitNcpNewCase;
  submitNcpNewCase = async () => {
    if (!manual()) return previousSubmit();
    if (busy) return;
    if (!el("ncp-han-tra-loi").reportValidity()) return;
    busy = true;
    try {
      if (!(await ensureAuth())) return;
      const product = products.find((p) => p.ma_sp === el("ncp-ma-sp").value);
      if (!product) throw Error("Chọn sản phẩm từ danh mục");
      const payload = {
        request_id: requestId,
        source_type: source(),
        product_code: product.ma_sp,
        machine: source() === "machine" ? el("ncp-ma-may").value : null,
        mold: source() === "machine" ? el("ncp-so-khuon").value : null,
        department: el("ncp-source-department").value.trim(),
        customer: el("ncp-source-customer").value,
        description: el("ncp-mo-ta-loi").value.trim(),
        quantity: Number(el("ncp-so-luong").value),
        ng_quantity: el("ncp-so-luong-ng-du-kien").value === "" ? 0 : Number(el("ncp-so-luong-ng-du-kien").value),
        location: el("ncp-vi-tri").value.trim(),
        assignee: person("ncp-nguoi-dam-nhiem"),
        response_due: el("ncp-han-tra-loi").value,
        response_owner: person("ncp-nguoi-dam-nhiem-doi-sach"),
        images: [],
      };
      if (
        !payload.description ||
        !payload.location ||
        payload.quantity <= 0 ||
        payload.ng_quantity < 0 ||
        payload.ng_quantity > payload.quantity
      )
        throw Error("Kiểm tra mô tả, vị trí cách ly và số lượng");
      if (source() === "machine" && (!payload.machine || !payload.mold))
        throw Error("Chọn máy và số khuôn cho nguồn máy đúc");
      if (source() === "department" && !payload.department) throw Error("Nhập bộ phận/công đoạn phát sinh");
      if (source() === "customer" && !payload.customer) throw Error("Chọn khách hàng");
      const response = { data: await ncpNewImages.create("source", payload) };
      if (response.error || response.data?.ok === false) throw Error(response.error?.message || response.data.error);
      closeNcpModal("ncp-modal-new");
      await loadNcpList();
    } catch (e) {
      alert(loi(e));
    } finally {
      busy = false;
    }
  };
  const filter = document.createElement("div");
  filter.style.cssText = "display:flex;gap:8px;flex-wrap:wrap;margin:8px 0";
  filter.innerHTML =
    '<label>Lọc nguồn <select id="ncp-source-filter"><option value="">Tất cả</option><option value="machine">Máy đúc/IPQC</option><option value="department">Công đoạn/bộ phận</option><option value="customer">Khách hàng</option><option value="unknown">Chưa ghi nhận</option></select></label><label>Lọc bộ phận <input id="ncp-department-filter"></label>';
  el("ncp-legacy").querySelector(".ncp-han-loc").after(filter);
  for (const id of ["ncp-source-filter", "ncp-department-filter"])
    el(id).addEventListener("input", () => renderNcpList());
  const type = (c) => c.source_type || (c.ma_may ? "machine" : "unknown");
  const labels = {
    machine: "Máy đúc/IPQC",
    department: "Công đoạn/bộ phận",
    customer: "Khách hàng",
    unknown: "Chưa ghi nhận",
  };
  const previousRender = renderNcpList;
  renderNcpList = () => {
    const all = state.ncpList;
    state.ncpList = all.filter(
      (c) =>
        (!el("ncp-source-filter").value || type(c) === el("ncp-source-filter").value) &&
        (!el("ncp-department-filter").value ||
          String(c.source_department || "")
            .toLowerCase()
            .includes(el("ncp-department-filter").value.toLowerCase())),
    );
    try {
      previousRender();
      for (const id of ["ncp-open-tbody", "ncp-closed-tbody"]) {
        const body = el(id),
          head = body.closest("table").querySelector("thead tr");
        if (!head.querySelector("[data-source-head]")) {
          const th = document.createElement("th");
          th.dataset.sourceHead = "";
          th.textContent = "Nguồn / bộ phận / khách hàng";
          head.append(th);
        }
        for (const row of body.children) {
          const link = row.querySelector('a[href*="ncp-detail.html?id="]');
          if (!link) continue;
          const c = state.ncpList.find((c) => c.id_ncp === new URL(link.href).searchParams.get("id"));
          if (!c) continue;
          const cell = document.createElement("td");
          cell.textContent = [labels[type(c)], c.source_department, c.source_customer_code, c.source_customer_name]
            .filter(Boolean)
            .join(" · ");
          row.append(cell);
        }
      }
    } finally {
      state.ncpList = all;
    }
  };
  return { display };
})();
