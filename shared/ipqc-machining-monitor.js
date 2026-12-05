/* Adapts machining data to the shared QC monitor without changing casting records. */
const IpqcMachiningMonitor = (() => {
  const bucket = "ipqc-machining-evidence";
  const department = "gia_cong";
  const departmentLabel = (row) => row.department === department ? "Gia công" : "Đúc";
  const byProcess = { chay:"Đang sản xuất",cho_hang:"Chờ hàng",dung:"Dừng sản xuất",cho_qc:"Dừng do NG · Chờ QC",qc_xong:"QC đã kiểm · Chờ sản xuất" };
  const operation = (value) => value == null || value === "" ? "—" : /^\d+$/.test(value) ? "OP " + value : value;
  const timing = (due, started, now = Date.now(), grace = 30) => {
    const ms = Date.parse(due);
    if (!Number.isFinite(ms)) return null;
    const diff = (started ? Date.parse(started) : now) - ms;
    return Math.max(0, Math.ceil((diff - grace * 60000) / 60000));
  };
  function pending(row, now = Date.now()) {
    const minutes = row.due_at ? Math.floor((Date.parse(row.due_at) - now) / 60000) : null;
    const state = ["dung","cho_hang","qc_xong"].includes(row.trang_thai) ? "stop" : row.started_at ? "doing" :
      row.due_at && now - Date.parse(row.due_at) >= 30 * 60000 ? "late" : minutes <= 0 ? "due" : minutes <= 15 ? "soon" : row.last_at ? "checked" : "wait";
    return {
      ...row, department, loai_kiem: row.check_type || "dinh_ky",
      da_den_han: state === "late" || state === "due", phut_da_troi: state === "stop" || minutes === null ? 0 : (row.check_type === "sau_su_co" ? 0 : 120) - minutes,
      st: state, remain: minutes, nguoi_kiem: row.nguoi_kiem || "",
    };
  }
  function done(row, catalog = new Map()) {
    return {
      ...row, department, id_checkpoint: department + ":" + row.id,
      loai_kiem: row.loai_kiem || (row.started_at ? "dinh_ky" : "do"),
      thoi_diem_kiem_thuc_te: row.completed_at,
      tre_phut: timing(row.due_at, row.started_at, Date.now(), 0),
      dung_han: row.due_at && row.started_at ? Date.parse(row.started_at) - Date.parse(row.due_at) < 30 * 60000 : null,
      thoi_gian_kiem_giay: row.started_at ? Math.max(0,
        Math.floor((Date.parse(row.completed_at) - Date.parse(row.started_at)) / 1000)) : null,
      nguoi_kiem: row.nguoi_kiem || "(không rõ)",
      session_started_at: row.started_at, session_completed_at: row.completed_at,
      failedDimensions: row.failed_dimensions || [],
      failedAppearance: (row.defect_codes || []).map((code) => catalog.get(code) || code),
    };
  }
  async function checked(request) {
    const { data, error } = await request;
    if (error) throw error;
    return data;
  }
  const due = () => checked(sb.rpc("ipqc_gc_queue_v2"));
  const defects = () => checked(sb.from("ipqc_gc_defect").select("code,nhom,ten").order("thu_tu"));
  const catalog = async () => new Map((await defects()).map((row) => [row.code, row.ten]));
  const detail = (id) => checked(sb.from("ipqc_lan_tong_hop").select("revision,tieu_chuan,kq,dat").eq("id", id).eq("cong_doan", department).single());
  const photo = async (path) => (await checked(sb.storage.from(bucket).createSignedUrl(path, 300)))?.signedUrl;
  function gallery(target,paths) {
    const buttons = paths.map((path,index) => {
      const button = document.createElement("button");
      button.type = "button";
      button.className = "ipqc-gc-photo";
      button.setAttribute("aria-label","Xem ảnh " + (index + 1));
      const picture = document.createElement("img");
      picture.alt = "Minh chứng " + (index + 1);
      picture.loading = "lazy";
      button.append(picture);
      photo(path).then(url => { if (url && button.isConnected) picture.src = url; }).catch(() => {});
      button.onclick = async () => {
        const urls = await Promise.all(paths.map(item => photo(item).catch(() => null)));
        if (urls[index]) Qc02View.photo(urls[index],urls.filter(Boolean));
      };
      return button;
    });
    target.replaceChildren(...buttons);
  }
  return { bucket, department, departmentLabel, operation, byProcess, pending, done, checked, due, defects, catalog, detail, photo, gallery };
})();
