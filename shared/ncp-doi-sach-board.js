/* Multiple countermeasures per NCP. All identity and timestamps are assigned by the server. */
const NcpDoiSachBoard = (() => {
  const host =
    document.getElementById("ncp-legacy") || document.getElementById("tab-ncp") || document.querySelector(".app");
  if (!host) return;
  const current = new URLSearchParams(location.search).get("id");
  const E = (value) =>
    String(value ?? "").replace(
      /[&<>"']/g,
      (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c],
    );
  const time = (value) =>
    value
      ? new Date(value).toLocaleString("vi-VN", { timeZone: "Asia/Ho_Chi_Minh", hour12: false })
      : "Chưa ghi nhận (cũ)";
  const type = { noi_bo: "Nội bộ", khach_hang: "Khách hàng" };
  const status = { chua_tra_loi: "Chưa trả lời", da_tra_loi: "Đã trả lời", qua_han: "Quá hạn" };
  const panel = document.createElement("section");
  panel.className = "panel";
  panel.innerHTML = `<h3>Theo dõi đối sách nội bộ / khách hàng</h3><div style="display:flex;gap:8px;flex-wrap:wrap">
    <label>Loại <select data-type><option value="">Tất cả</option><option value="noi_bo">Nội bộ</option><option value="khach_hang">Khách hàng</option></select></label>
    <label>Trạng thái <select data-status><option value="">Tất cả</option><option value="chua_tra_loi">Chưa trả lời</option><option value="da_tra_loi">Đã trả lời</option><option value="qua_han">Quá hạn</option></select></label>
    <button type="button" class="btn" data-add>Thêm đối sách</button><button type="button" class="btn" data-refresh>Tải lại</button></div>
    <p data-msg role="status"></p><div style="overflow:auto" data-list></div><button class="btn" data-more hidden>Tải thêm</button>`;
  host.append(panel);
  if (current) {
    const history = document.createElement("details");
    history.innerHTML = "<summary>Lịch sử hạn trả lời phiếu</summary><div></div>";
    panel.append(history);
    sb.from("ncp_lich_su_han")
      .select("*")
      .eq("id_ncp", current)
      .order("id")
      .then((result) => {
        history.querySelector("div").innerHTML = result.error
          ? "Chưa tải được lịch sử."
          : (result.data || [])
              .map(
                (x) =>
                  `<p>${E(time(x.thoi_diem))} · ${E(x.nguoi_thuc_hien || "Hệ thống")} · ${E(x.han_cu || "Chưa đặt hạn")} → ${E(x.han_moi || "Chưa đặt hạn")}</p>`,
              )
              .join("") || "Chưa có lần thay đổi hạn.";
      });
  }
  const dialog = document.createElement("dialog");
  dialog.style.cssText =
    "width:min(800px,94vw);max-height:90vh;overflow:auto;border:1px solid #cbd5e1;border-radius:10px";
  dialog.innerHTML = `<form><h3>Đối sách</h3><div class="field-row"><label>Mã phiếu <select name="id_ncp" required></select></label></div>
    <div class="field-row"><label>Loại <select name="loai" required><option value="">Chọn loại</option><option value="noi_bo">Nội bộ</option><option value="khach_hang">Khách hàng</option></select></label></div>
    <div class="field-row"><label>Nội dung vấn đề <textarea name="van_de" required></textarea></label></div>
    <div class="field-row"><label>Người phụ trách <input name="nguoi_phu_trach" id="ncp-board-owner"></label></div>
    <div class="field-row" data-assignments><label>Tài khoản thực hiện <select name="owners" multiple size="4"></select></label>
    <label>Vai trò thực hiện <select name="roles" multiple size="4"></select></label></div>
    <div class="field-row"><label>Hạn trả lời (giờ Việt Nam) <input name="han_tra_loi" type="datetime-local" step="1"></label></div>
    <div class="field-row"><label>Nội dung trả lời <textarea name="noi_dung_tra_loi"></textarea></label></div>
    <div class="field-row" data-implementation hidden><label>Nội dung thực hiện <textarea name="implementation"></textarea></label></div>
    <div data-board-evidence></div><p data-board-progress></p>
    <p data-error role="alert"></p><details hidden data-details><summary>Chi tiết kỹ thuật</summary><pre></pre></details>
    <button class="btn" type="submit" value="plan">Lưu đối sách</button>
    <button class="btn" type="submit" value="save" formnovalidate hidden>Lưu thực hiện</button>
    <button class="btn" type="submit" value="complete" formnovalidate hidden>Hoàn thành</button>
    <button class="btn" type="submit" value="delete" formnovalidate hidden>Xóa</button>
    <button class="btn" type="button" data-close>Đóng</button>
    <div data-action-history-panel></div><details><summary>Lịch sử trước nâng cấp</summary><div data-history></div></details></form>`;
  document.body.append(dialog);
  const form = dialog.querySelector("form");
  const evidence = NcpFormEvidence;
  evidence.mount(dialog);
  const rpc = async (name, args = {}) => {
    const r = await sb.rpc(name, args);
    if (r.error) throw r.error;
    return r.data;
  };
  const button = (mode) => form.querySelector('[value="' + mode + '"][type="submit"]');
  const identity = new Map();
  dialog.addEventListener(
    "toggle",
    (event) => {
      if (event.target.open && event.target.hasAttribute("data-action-history") && selected)
        evidence.loadHistory(event.target, selected.id_ncp, true, (id) => identity.get(id) || id);
    },
    true,
  );
  let rows = [],
    selected = null,
    limit = 50;
  Qc02Data.attachEmployees(["ncp-board-owner"]);
  async function load() {
    const msg = panel.querySelector("[data-msg]");
    try {
      const result = await sbTaiHet(() => {
        let q = sb.from("ncp_doi_sach_theo_doi").select("*").order("id");
        return current ? q.eq("id_ncp", current) : q;
      });
      if (result.error) throw result.error;
      rows = result.data || [];
      render();
      msg.textContent = "";
    } catch (e) {
      msg.textContent = "Chưa tải được đối sách. Thử lại.";
      console.error(e);
    }
  }
  function render() {
    const filtered = rows.filter(
      (r) =>
        (!panel.querySelector("[data-type]").value || r.loai === panel.querySelector("[data-type]").value) &&
        (!panel.querySelector("[data-status]").value || r.trang_thai === panel.querySelector("[data-status]").value),
    );
    panel.querySelector("[data-list]").innerHTML =
      '<table style="width:100%"><thead><tr><th>Phiếu / loại</th><th>Vấn đề</th><th>Phụ trách</th><th>Tạo lúc</th><th>Hạn trả lời</th><th>Trả lời lúc</th><th>Trạng thái</th><th></th></tr></thead><tbody>' +
      filtered
        .slice(0, limit)
        .map(
          (r) =>
            `<tr><td><a href="ncp-detail.html?id=${encodeURIComponent(r.id_ncp)}">${E(r.id_ncp)}</a><br>${E(type[r.loai] || "Chưa phân loại (cũ)")}</td><td>${E(r.van_de)}</td><td>${E(r.nguoi_phu_trach)}</td><td>${E(time(r.tao_luc))}</td><td>${r.han_tra_loi ? E(time(r.han_tra_loi)) : "Chưa đặt hạn"}</td><td>${r.noi_dung_tra_loi ? E(time(r.tra_loi_luc)) : "—"}${r.tra_loi_muon ? "<br>Trả lời quá hạn" : ""}</td><td style="background:${r.trang_thai === "da_tra_loi" ? "#dcfce7" : r.trang_thai === "qua_han" ? "#fee2e2" : "#fef3c7"};color:#172033">${E(status[r.trang_thai])}</td><td><button class="btn" type="button" data-edit="${r.id}">Xem / sửa</button></td></tr>`,
        )
        .join("") +
      "</tbody></table>";
    panel.querySelector("[data-more]").hidden = filtered.length <= limit;
  }
  async function open(row) {
    form.reset();
    const [cases, access, people, details] = await Promise.all([
      Qc02Data.readAll("duc_ncp"),
      rpc("ncp_m_action_context"),
      rpc("ncp_m_people"),
      row ? rpc("ncp_legacy_action_info", { p_row: row.id }) : null,
    ]);
    selected = row ? details : null;
    if (row && !selected) throw Error("Đối sách đã thay đổi. Hãy tải lại.");
    for (const p of people || []) identity.set(p.uid, [p.code, p.name].filter(Boolean).join(" · "));
    form.elements.id_ncp.innerHTML = cases
      .map((r) => `<option value="${E(r.id_ncp)}">${E(r.id_ncp)}</option>`)
      .join("");
    form.elements.id_ncp.value = row?.id_ncp || current || cases[0]?.id_ncp || "";
    form.elements.id_ncp.disabled = !!row || !!current;
    for (const key of ["loai", "van_de", "nguoi_phu_trach", "noi_dung_tra_loi"])
      form.elements[key].value = row?.[key] || "";
    if (row?.han_tra_loi)
      form.elements.han_tra_loi.value = new Date(new Date(row.han_tra_loi).getTime() + 7 * 3600000)
        .toISOString()
        .slice(0, 19);
    const canPlan = !selected || selected.can_plan;
    const canAssign = canPlan && (!selected || selected.can_assign);
    for (const [key, items, values] of [
      ["owners", [...identity], selected?.assignee_ids || []],
      ["roles", (access?.roles || []).map((code) => [code, evidence.roleLabel(code)]), selected?.assignee_roles || []],
    ]) {
      form.elements[key].replaceChildren(
        ...items.map(([value, label]) => new Option(label, value, false, values.includes(value))),
      );
      form.elements[key].disabled = !canAssign;
    }
    for (const key of ["loai", "van_de", "han_tra_loi", "nguoi_phu_trach"]) form.elements[key].disabled = !canAssign;
    form.elements.noi_dung_tra_loi.disabled = !canPlan;
    form.elements.implementation.value = selected?.implementation || "";
    form.elements.implementation.disabled = !selected?.can_implement;
    form.querySelector("[data-implementation]").hidden = !selected?.can_implement && !selected?.implementation;
    button("plan").hidden = !canPlan;
    button("save").hidden = !selected?.can_implement;
    button("complete").hidden = !selected?.can_complete || !!selected.completed_at;
    button("delete").hidden = !selected?.can_delete;
    form.querySelector("[data-board-progress]").textContent = selected?.completed_at ? "Đã hoàn thành" : "";
    form.querySelector("[data-action-history-panel]").innerHTML = selected ? evidence.historyMarkup(selected.id) : "";
    const gallery = form.querySelector("[data-board-evidence]");
    gallery.innerHTML = selected
      ? evidence.markup("action-" + selected.id, selected.can_plan || selected.can_implement)
      : "";
    dialog.querySelector("[data-error]").textContent = "";
    dialog.querySelector("[data-details]").hidden = true;
    dialog.querySelector("[data-history]").textContent = "";
    dialog.showModal();
    if (selected) await evidence.refresh(gallery, "legacy/" + selected.id_ncp);
    if (row) {
      const h = await sb.from("ncp_doi_sach_lich_su").select("*").eq("id_doi_sach", row.id).order("id");
      dialog.querySelector("[data-history]").innerHTML = (h.data || [])
        .map(
          (x) =>
            `<p>${E(time(x.thoi_diem))} · ${E(x.nguoi_thuc_hien || "Hệ thống")}<br>Hạn: ${E(x.du_lieu_cu?.han_tra_loi ? time(x.du_lieu_cu.han_tra_loi) : "Chưa đặt hạn")} → ${E(x.du_lieu_moi?.han_tra_loi ? time(x.du_lieu_moi.han_tra_loi) : "Chưa đặt hạn")}</p>`,
        )
        .join("");
    }
  }
  form.onsubmit = async (event) => {
    event.preventDefault();
    const submitter = event.submitter || button("plan");
    const mode = submitter.value;
    if (mode === "delete" && !confirm("Xóa đối sách? Lịch sử và minh chứng đã lưu được giữ lại.")) return;
    form.inert = true;
    try {
      const data = Object.fromEntries(new FormData(form));
      data.id_ncp = selected?.id_ncp || current || form.elements.id_ncp.value;
      data.han_tra_loi = form.elements.han_tra_loi.value ? form.elements.han_tra_loi.value + "+07:00" : null;
      data.content = form.elements.noi_dung_tra_loi.value;
      data.owners = [...form.elements.owners.selectedOptions].map((o) => o.value);
      data.roles = [...form.elements.roles.selectedOptions].map((o) => o.value);
      if (!selected) {
        const id = await rpc("ncp_luu_doi_sach", { p_id: null, p_data: data });
        selected = await rpc("ncp_legacy_action_info", { p_row: id });
      }
      const row = selected;
      if (mode !== "delete") {
        const uploaded = await evidence.stage(form, "legacy/" + row.id_ncp);
        evidence.finish(uploaded);
      }
      const updated = await rpc("ncp_legacy_action_save", {
        p_row: row.id,
        p_expected: row.cap_nhat_luc,
        p_mode: mode,
        p_payload: data,
      });
      window.dispatchEvent(
        new CustomEvent("ncp-doi-sach-saved", {
          detail: { id: row.id, nhom_cu: row.nhom_cu, data: { ...updated, id_ncp: row.id_ncp } },
        }),
      );
      dialog.close();
      await load();
    } catch (e) {
      dialog.querySelector("[data-error]").textContent =
        "Chưa lưu được đối sách. Kiểm tra thông tin, tải lại dữ liệu hoặc liên hệ quản lý QC nếu thiếu quyền.";
      dialog.querySelector("[data-details]").hidden = false;
      dialog.querySelector("[data-details] pre").textContent = e.message || String(e);
    } finally {
      form.inert = false;
    }
  };
  panel.querySelector("[data-add]").onclick = () =>
    open(null).catch((e) => {
      panel.querySelector("[data-msg]").textContent = "Chưa mở được đối sách. Thử lại.";
      console.error(e);
    });
  panel.querySelector("[data-refresh]").onclick = load;
  dialog.querySelector("[data-close]").onclick = () => dialog.close();
  panel.onchange = () => {
    limit = 50;
    render();
  };
  panel.querySelector("[data-more]").onclick = () => {
    limit += 50;
    render();
  };
  panel.onclick = (event) => {
    const button = event.target.closest("[data-edit]");
    if (button) open(rows.find((r) => r.id === button.dataset.edit)).catch(console.error);
  };
  load();
  setInterval(load, 60000);
  return { refresh: load };
})();
