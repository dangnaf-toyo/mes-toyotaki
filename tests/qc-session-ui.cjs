// Offline fixture shared by the IPQC session and QC Manager browser tests.
const fs = require("node:fs");
const vm = require("node:vm");

const job= {
  id_dong: "JOB-A", ma_may: "DC6", ma_sp: "MODEL-A", row_seq: 2,
  ngay: "2026-10-08", ca: "Ca ngày", sp_start_time: "2026-10-08T00:00:00Z", tt_ca: 50,
};
const checkpoint = {
  id_checkpoint: "CP-A", id_dong: job.id_dong, ma_may: job.ma_may, ma_sp: job.ma_sp,
  ngay: job.ngay, ca: job.ca, loai_kiem: "doi_khuon", trang_thai: "cho_kiem", ket_qua: null,
};

function database(options = {}) {
  const tables = {
    duc_ipqc_inspection_session: [],
    duc_ca_hien_tai: [{ ...job }],
    duc_bao_cao_ca: [],
    duc_ipqc_checkpoint: [{ ...checkpoint }],
    duc_ipqc_tieuchuan: [],
    duc_ipqc_continue_request: [],
    master_products: [{ ma_sp: job.ma_sp, ten_sp: "Model A" }],
    master_employees: [{ ma_nv: "NV01", ten_nhan_vien: "Inspector", chuc_danh: "ipqc" }],
    user_roles: [{ user_id: "u1", username: "NV01", full_name: "Inspector", role: options.role || "ipqc" }],
    ...options.tables,
  };
  const calls = [];
  const uploads = [];
  const db = {
    tables, calls, uploads,
    channel() {
      const channel = { on: () => channel, subscribe: () => channel, async send() { return "ok"; } };
      return channel;
    },
    from(table) {
      const filters = [];
      let start = 0;
      let end = Infinity;
      let single = false;
      let sorting;
      const q = {
        select() { return q; },
        eq(key, value) { filters.push(row => row[key] === value); return q; },
        is(key, value) { filters.push(row => (row[key] ?? null) === value); return q; },
        gte(key, value) { filters.push(row => row[key] >= value); return q; },
        lte(key, value) { filters.push(row => row[key] <= value); return q; },
        in(key, values) { filters.push(row => values.includes(row[key])); return q; },
        or() { return q; },
        order(key, opts) { sorting = [key, opts]; return q; },
        range(from, to) { start = from; end = to + 1; return q; },
        limit(count) { end = start + count; return q; },
        maybeSingle() { single = true; return q; },
        single() { return q.maybeSingle(); },
        then(resolve, reject) {
          let records = (tables[table] || []).filter(row => filters.every(match => match(row)));
          if (sorting) {
            const [key, opts] = sorting;
            const direction = opts?.ascending === false ? -1 : 1;
            records.sort((a, b) => direction * String(a[key] ?? "").localeCompare(String(b[key] ?? "")));
          }
          records = records.slice(start, end);
          return Promise.resolve({ data: single ? records[0] || null : records, error: null }).then(resolve, reject);
        },
      };
      return q;
    },
    async rpc(name, args) {
      calls.push({ name, args });
      const sessions = tables.duc_ipqc_inspection_session;
      if (name === "duc_ipqc_hang_doi") return { data: {}, error: null };
      if (name === "duc_ipqc_session") {
        const now = new Date().toISOString();
        let row = sessions.find(s => s.checkpoint_id === args.p_checkpoint);
        if (args.p_start && (!row || args.p_kiem_thay)) {
          if (!row) {
            row = { checkpoint_id: args.p_checkpoint, completed_at: null };
            sessions.push(row);
          }
          Object.assign(row, { owner_id: "u1", started_at: now });
        }
        if (row && row.owner_id !== "u1") {
          return { data: { session: null, nguoi_khac: { ten: "QC02", started_at: row.started_at }, server_now: now }, error: null };
        }
        return { data: { session: row || null, server_now: now }, error: null };
      }
      if (name === "duc_ipqc_session_submit_time") {
        const row = sessions.find(s => s.checkpoint_id === args.p_checkpoint);
        if (!row) return { data: null, error: { message: "Start required" } };
        row.submission_at = args.p_clear ? null : new Date().toISOString();
        return { data: { ...row }, error: null };
      }
      if (name === "duc_submit_ipqc_session") {
        const row = tables.duc_ipqc_checkpoint.find(c => c.id_checkpoint === args.p_id_checkpoint);
        const active = sessions.find(s => s.checkpoint_id === args.p_id_checkpoint);
        if (active) active.completed_at = active.submission_at;
        Object.assign(row, {
          ket_qua: args.p_ket_qua, trang_thai: "da_kiem", ghi_chu: args.p_ghi_chu,
          anh_bang_chung_url: args.p_anh_urls, checklist_json: args.p_checklist,
          nguoi_kiem: args.p_nguoi_kiem, thoi_diem_kiem_thuc_te: active?.completed_at,
        });
        return { data: { ok: true }, error: null };
      }
      return { data: name === "duc_get_ipqc_periodic_due" ? [] : null, error: null };
    },
    storage: {
      from() {
        return {
          async upload(path, blob, opts) { uploads.push({ path, blob, opts }); return { error: null }; },
          getPublicUrl(path) { return { data: { publicUrl: "https://example.invalid/evidence/" + path } }; },
        };
      },
    },
  };
  return db;
}

function page(file, options = {}) {
  const { JSDOM } = require(process.env.MES_JSDOM_PATH || "jsdom");
  const { IDBFactory } = require(process.env.MES_FAKE_IDB_PATH || "fake-indexeddb");
  const html = fs.readFileSync(file, "utf8");
  const dom = new JSDOM(html, { url: "https://mes.test/" + file, runScripts: "outside-only" });
  const w = dom.window;
  const db = database(options);
  const context = dom.getInternalVMContext();
  const run = source => new vm.Script(source).runInContext(context);
  Object.defineProperty(w, "indexedDB", { value: options.indexedDB || new IDBFactory() });
  w.sb = db;
  w.sbTaiHet = async makeQuery => makeQuery();
  w.MesAuth = {
    getSession: async () => ({ user: { id: "u1" } }),
    requireAuth: async () => ({ user: { id: "u1" } }),
    getCurrentUserIdentity: async () => "NV01_Inspector",
  };
  w.scrollTo = () => {};
  w.HTMLElement.prototype.scrollIntoView = function () {};
  w.HTMLDialogElement.prototype.showModal = function () { this.setAttribute("open", ""); };
  w.HTMLDialogElement.prototype.close = function () { this.removeAttribute("open"); };
  const on = w.addEventListener.bind(w);
  w.addEventListener = (event, ...args) => { if (event !== "load") on(event, ...args); };
  for (const script of html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)) {
    const src = /\bsrc="([^"]+)"/.exec(script[1]);
    const local = src?.[1].split("?")[0];
    if (!local) run(script[2]);
    else if (local.startsWith("shared/") && !["shared/supabase-client.js", "shared/navbar.js"].includes(local))
      run(fs.readFileSync(local, "utf8"));
  }
  return { dom, w, db, run };
}

async function selected(p) {
  p.run("state.queue = " + JSON.stringify([{ ...checkpoint, phut_da_troi: 20, ds_su_co: [] }]));
  await p.w.openCheck(checkpoint.id_checkpoint);
}

const wait = () => new Promise(resolve => setTimeout(resolve, 25));
const backend = `const job = ${JSON.stringify(job)}; const checkpoint = ${JSON.stringify(checkpoint)}; ${database.toString()}`;
module.exports = { backend, page, wait, selected };
