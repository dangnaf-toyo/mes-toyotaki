/* Shared NCP evidence picker and gallery. The bucket remains private. */
const NcpFormEvidence = (() => {
  const bucketName = "ncp-issue-evidence";
  const accept = "image/jpeg,image/png,image/webp,application/pdf,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,application/vnd.openxmlformats-officedocument.wordprocessingml.document";
  const imageName = /\.(?:jpe?g|png|webp)$/i;
  const scopeName = /^(defect|occurrence|escape|effect|action-[a-f0-9-]{36})--/;
  const fileType = {
    jpg:"image/jpeg", jpeg:"image/jpeg", png:"image/png", webp:"image/webp",
    pdf:"application/pdf", xlsx:"application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    docx:"application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  };
  const slots = new WeakMap();
  const esc = value => escapeHtml(String(value ?? ""));
  const bucket = () => sb.storage.from(bucketName);
  const findSlots = root => [...root.querySelectorAll("[data-form-evidence]")];

  function markup(scope, editable, options = {}) {
    return '<div class="nfe-slot" data-form-evidence="' + esc(scope) + '"' +
      (editable ? ' data-ef-editable tabindex="0" aria-label="Minh chứng · Dán hoặc kéo thả tệp"' : '') +
      (options.pendingOnly ? ' data-ef-pending-only' : '') + '><div class="nfe-files" data-ef-files></div>' +
      (editable ? '<details class="nfe-add" data-ef-menu><summary>+ Ảnh/File</summary><div class="nfe-menu">' +
        '<button type="button" data-ef-choose>Chọn tệp / Album</button><button type="button" data-ef-camera>Chụp ảnh</button></div></details>' +
        '<input type="file" data-ef-input accept="' + accept + '" multiple hidden>' +
        '<input type="file" data-ef-capture accept="image/jpeg,image/png,image/webp" capture="environment" hidden>' : '') +
      '<small data-ef-status role="status" hidden></small></div>';
  }

  function state(slot) {
    if (!slots.has(slot)) slots.set(slot,{ pending:[], saved:[], replacement:null });
    return slots.get(slot);
  }
  function release(item) {
    if (item.file && item.url) URL.revokeObjectURL(item.url);
  }
  function slotStatus(slot, text, error = false) {
    const status = slot.querySelector("[data-ef-status]");
    status.hidden = !text;
    status.textContent = text;
    status.classList.toggle("nfe-error",error);
  }
  const removeMarkup = '<button type="button" data-ef-replace>Thay</button><button type="button" data-ef-remove>Xóa</button>';
  function gallery(items, {controls = false, printing = false} = {}) {
    return items.map((item,index) => {
      const image = item.image ? '<img src="' + esc(item.url) + '" alt="' + esc(item.name) + '">' : "";
      const link = item.url ? '<a href="' + esc(item.url) + '" target="_blank" rel="noopener noreferrer"' +
        (item.image && !printing ? ' data-ef-preview' : '') + '>' + (image || esc(item.name)) + '</a>' : esc(item.name);
      return '<span class="nfe-file" data-ef-index="' + index + '">' + link +
        (image ? '<span class="nfe-name">' + esc(item.name) + '</span>' : "") +
        (controls && item.canDelete ? '<span class="nfe-file-actions">' + removeMarkup + '</span>' : '') + '</span>';
    }).join("");
  }
  function render(slot) {
    const { pending,saved } = state(slot);
    const replaced = new Set(pending.map(item => item.replaces?.path));
    const shown = saved.filter(item => !replaced.has(item.path)).concat(pending);
    state(slot).shown = shown;
    slot.querySelector("[data-ef-files]").innerHTML = gallery(shown,{controls:slot.hasAttribute("data-ef-editable")});
  }
  function filename(path) {
    return path.replace(scopeName,"").replace(/^[a-f0-9-]{36}_/,"");
  }
  function fileUrl(url) {
    try {
      const parsed = new URL(url);
      return parsed.protocol === "https:" ? parsed.href : "";
    } catch { return ""; }
  }
  async function read(folder) {
    const { data, error } = await sb.rpc("ncp_form_evidence",{p_folder:folder});
    if (error) throw error;
    return Promise.all((data || []).map(async row => {
      const path = folder + "/" + row.name;
      const { data:link } = await bucket().createSignedUrl(path,900);
      const name = filename(row.name);
      return { path,name,scope:row.name.match(scopeName)?.[1] || "defect",
        image:imageName.test(name),url:fileUrl(link?.signedUrl),canDelete:row.can_delete };
    }));
  }
  async function forPrint(folder) {
    const items = await read(folder);
    return Promise.all(items.map(async item => {
      if (!item.image || !item.url) return item;
      try {
        const response = await fetch(item.url,{signal:AbortSignal.timeout(5000)});
        if (!response.ok) return item;
        const blob = await response.blob();
        if (!["image/jpeg","image/png","image/webp"].includes(blob.type)) return item;
        const url = await new Promise((resolve,reject) => {
          const reader = new FileReader();
          reader.onload = () => resolve(reader.result);
          reader.onerror = reject;
          reader.readAsDataURL(blob);
        });
        return {...item,url};
      } catch { return item; }
    }));
  }
  function display(root, items) {
    for (const slot of findSlots(root)) {
      if (!slot.hasAttribute("data-ef-pending-only")) {
        state(slot).saved = items.filter(item => item.scope === slot.dataset.formEvidence);
      }
      render(slot);
    }
  }
  async function refresh(root,folder) {
    try { display(root,await read(folder)); }
    catch { for (const slot of findSlots(root)) slotStatus(slot,"Không tải được minh chứng.",true); }
  }
  function collect(slot, files, replacement = null) {
    const list = Array.from(files);
    if (!list.length) return;
    const { pending,saved } = state(slot);
    const valid = [];
    for (const file of list) {
      const suffix = file.name.includes(".") ? file.name.split(".").at(-1).toLowerCase() :
        Object.keys(fileType).find(key => fileType[key] === file.type);
      const type = fileType[suffix];
      if (!type || (file.type && file.type !== type) || !file.size || file.size > 10 * 1024 * 1024) continue;
      const image = type.startsWith("image/");
      valid.push({ file,type,image,url:image ? URL.createObjectURL(file) : "",
        name:file.name.includes(".") ? file.name : (file.name || "minh-chung") + "." + suffix,canDelete:true });
    }
    if (replacement && valid.length > 1) valid.splice(1).forEach(release);
    if (replacement && valid.length) {
      if (replacement.file) {
        pending.splice(pending.indexOf(replacement),1);
        valid[0].replaces = replacement.replaces;
        release(replacement);
      } else valid[0].replaces = replacement;
    }
    pending.push(...valid);
    const message = valid.length < list.length && !replacement
      ? "Có tệp không hợp lệ. Chọn JPG, PNG, WEBP, PDF, XLSX hoặc DOCX, tối đa 10 MB/tệp."
      : valid.length ? "Tệp sẽ được lưu cùng biểu mẫu." : "Định dạng hoặc dung lượng tệp không hợp lệ.";
    slotStatus(slot,message,valid.length !== list.length);
    render(slot);
    slot.dispatchEvent(new Event("ncp-evidence-change",{bubbles:true}));
    if (saved.length && replacement) slot.querySelector("[data-ef-menu]")?.removeAttribute("open");
  }
  async function remove(path) {
    const { data,error } = await bucket().remove([path]);
    if (error || !data?.length) throw new Error("Không xóa được tệp này. Kiểm tra quyền và trạng thái phiếu.");
  }
  function mount(container, onChange = () => {}) {
    container.addEventListener("click",async event => {
      const target = event.target.closest("button,a");
      const slot = target?.closest("[data-form-evidence]");
      if (!slot) return;
      const info = state(slot);
      const item = info.shown?.[Number(target.closest("[data-ef-index]")?.dataset.efIndex)];
      if (target.matches("[data-ef-preview]") && item?.url) {
        event.preventDefault();
        const dialog = document.createElement("dialog");
        dialog.className = "nfe-preview";
        const close = document.createElement("button");
        close.type = "button";
        close.textContent = "Đóng";
        close.onclick = () => dialog.close();
        const img = document.createElement("img");
        img.src = item.url;
        img.alt = item.name;
        dialog.append(close,img);
        document.body.append(dialog);
        dialog.addEventListener("close",() => dialog.remove(),{once:true});
        dialog.showModal();
      }
      if (target.matches("[data-ef-choose],[data-ef-camera],[data-ef-replace]")) {
        if (!slot.hasAttribute("data-ef-editable")) return;
        info.replacement = target.matches("[data-ef-replace]") ? item : null;
        const input = slot.querySelector(target.matches("[data-ef-camera]") ? "[data-ef-capture]" : "[data-ef-input]");
        input.multiple = !info.replacement && input.hasAttribute("data-ef-input");
        input.value = "";
        slot.querySelector("[data-ef-menu]")?.removeAttribute("open");
        input.click();
      }
      if (target.matches("[data-ef-remove]") && item?.canDelete) {
        if (item.file) {
          if (item.uploaded) {
            try { await remove(item.path); } catch (error) { slotStatus(slot,error.message,true); return; }
          }
          info.pending.splice(info.pending.indexOf(item),1);
          release(item);
          render(slot);
          if (!info.pending.length) slotStatus(slot,"");
          slot.dispatchEvent(new Event("ncp-evidence-change",{bubbles:true}));
          return;
        }
        if (!confirm("Xóa tệp minh chứng này?")) return;
        target.disabled = true;
        try {
          await remove(item.path);
          info.saved = info.saved.filter(file => file !== item);
          render(slot);
          onChange(item.path);
        } catch (error) { slotStatus(slot,error.message,true); }
        finally { target.disabled = false; }
      }
    });
    container.addEventListener("change",event => {
      if (!event.target.matches("[data-ef-input],[data-ef-capture]")) return;
      const slot = event.target.closest("[data-form-evidence]");
      const info = state(slot);
      collect(slot,event.target.files,info.replacement);
      info.replacement = null;
      event.target.value = "";
    });
    container.addEventListener("paste",event => {
      const slot = event.target.closest("[data-ef-editable]") ||
        event.target.closest("[data-evidence-area]")?.querySelector("[data-ef-editable]");
      if (!slot || !event.clipboardData?.files.length) return;
      event.preventDefault();
      collect(slot,event.clipboardData.files);
    });
    for (const type of ["dragover","dragleave","drop"]) {
      container.addEventListener(type,event => {
        const slot = event.target.closest("[data-ef-editable]") ||
          event.target.closest("[data-evidence-area]")?.querySelector("[data-ef-editable]");
        if (!slot || !event.dataTransfer?.types.includes("Files")) return;
        event.preventDefault();
        slot.classList.toggle("nfe-drag",type === "dragover");
        if (type === "drop") collect(slot,event.dataTransfer.files);
      });
    }
    new MutationObserver(changes => {
      for (const change of changes) for (const node of change.removedNodes) {
        if (!(node instanceof Element) || node.isConnected) continue;
        const removed = node.matches("[data-form-evidence]") ? [node] : findSlots(node);
        for (const slot of removed) slots.get(slot)?.pending.forEach(release);
      }
    }).observe(container,{childList:true,subtree:true});
  }

  async function stage(root,folder) {
    const completed = [];
    for (const slot of findSlots(root)) {
      for (const item of state(slot).pending) {
        const suffix = item.name.replace(/[^a-zA-Z0-9._-]/g,"_").slice(-135);
        item.path ||= folder + "/" + slot.dataset.formEvidence + "--" + crypto.randomUUID() + "_" + suffix;
        if (!item.uploaded) {
          const { error } = await bucket().upload(item.path,item.file,{upsert:false,contentType:item.type});
          if (error) {
            const { data:existing } = await bucket().createSignedUrl(item.path,60);
            if (!existing?.signedUrl) throw new Error("Không tải được " + item.name + ". Giữ nguyên tệp và thử lại.");
          }
          item.uploaded = true;
        }
        if (item.replaces) {
          await remove(item.replaces.path);
          const info = state(slot);
          info.saved = info.saved.filter(file => file !== item.replaces);
          item.replaces = null;
        }
        completed.push({ slot,item });
      }
    }
    return completed;
  }
  function finish(completed) {
    for (const { slot,item } of completed) {
      const info = state(slot);
      info.pending = info.pending.filter(pending => pending !== item);
      release(item);
      render(slot);
      if (!info.pending.length) slotStatus(slot,"");
      slot.dispatchEvent(new Event("ncp-evidence-change",{bubbles:true}));
    }
  }
  function hasPending(root) {
    return findSlots(root).some(slot => !!state(slot).pending.length);
  }
  function hasSaved(root) { return findSlots(root).some(slot => !!state(slot).saved.length); }
  function preserve(root, redraw) {
    const previous = new Map(findSlots(root).map(slot => [slot.dataset.formEvidence,slot]));
    redraw();
    for (const slot of findSlots(root)) {
      const old = previous.get(slot.dataset.formEvidence);
      if (!old || !slots.has(old)) continue;
      slots.set(slot,slots.get(old));
      slots.delete(old);
      render(slot);
    }
  }
  async function waitForImages(doc) {
    await Promise.race([Promise.all([...doc.images].map(img => img.decode().catch(() => {}))),
      new Promise(resolve => setTimeout(resolve,5000))]);
  }
  function columns() {
    return "<colgroup><col class='nfe-col-group'><col class='nfe-col-content'><col class='nfe-col-person'>" +
      "<col class='nfe-col-date'><col class='nfe-col-files'><col class='nfe-col-review'></colgroup>";
  }
  function headings() {
    return "<thead><tr><th>Phân loại</th><th>Nội dung đối sách</th><th>Người thực hiện</th><th>Thời hạn</th>" +
      "<th>Ảnh/File</th><th>Đánh giá</th></tr></thead>";
  }
  return { markup,mount,read,forPrint,display,refresh,stage,finish,hasPending,hasSaved,preserve,waitForImages,columns,headings,gallery };
})();
