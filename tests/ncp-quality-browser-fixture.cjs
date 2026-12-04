/* Browser fixture using the migration in a local PostgreSQL instance. */
const fs = require("node:fs");
const { PGlite } = require(process.env.MES_PGLITE_PATH || "@electric-sql/pglite");
const ids = {
  qc:"10000000-0000-0000-0000-000000000001", named:"10000000-0000-0000-0000-000000000002",
  handling:"10000000-0000-0000-0000-000000000003", outsider:"10000000-0000-0000-0000-000000000004",
};
const tables = new Set(["ncp_m_case","ncp_m_issue","ncp_m_event","ncp_m_settings","user_roles","cv_thong_bao","duc_ncp_theo_doi","master_products","quality_defect_catalog","duc_ipqc_checkpoint","ncp_action_audit"]);
const procedures = new Set(["ncp_m_manager","ncp_m_open_role","ncp_m_people","ncp_form_evidence","ncp_m_departments","ncp_m_create","ncp_m_update_case","ncp_m_save_ticket_info","ncp_m_defect_removal","ncp_m_write_issue","ncp_m_work","ncp_m_save_settings","ncp_m_action_context","ncp_m_action_manager","ncp_m_action_save"]);
const ident = key => {
  if (typeof key !== "string" || !/^[a-z_][a-z0-9_]*$/.test(key)) throw new Error("Invalid fixture field.");
  return '"' + key + '"';
};
async function fixture() {
  const db = new PGlite();
  const testSource = fs.readFileSync("tests/ncp-quality-postgres.cjs","utf8");
  const setup = testSource.split("await db.exec(`")[1].split("`);")[0];
  await db.exec(setup.replace(/\$\{ids\.(\w+)\}/g,(_,key)=>ids[key]));
  await db.exec(fs.readFileSync("supabase/migration_phase_ncp_multi_issue_staging.sql","utf8"));
  await db.exec(fs.readFileSync("supabase/migration_phase_ncp_entry_catalogs.sql","utf8"));
  await db.exec(fs.readFileSync("supabase/migration_phase_ncp_form_evidence.sql","utf8"));
  const legacyStart = "alter table user_roles add column chuc_danh text;";
  const legacy = legacyStart + testSource.split(legacyStart)[1].split("`);")[0];
  await db.exec(legacy.replace(/\$\{ids\.(\w+)\}/g,(_,key)=>ids[key]));
  await db.exec(fs.readFileSync("supabase/migration_phase_ncp_action_assignees.sql","utf8"));
  await db.exec(fs.readFileSync("supabase/migration_phase_ncp_save_ticket_info.sql","utf8"));
  await db.exec(fs.readFileSync("supabase/migration_phase_ncp_storage_audit_receipt.sql","utf8"));
  await db.exec("alter table cv_thong_bao add column created_at timestamptz default now(); grant select on user_roles,cv_thong_bao to authenticated;");
  await db.exec("alter table cv_thong_bao enable row level security; create policy mine on cv_thong_bao for select to authenticated using (nguoi_nhan=auth.uid());");
  await db.exec(`
    create view duc_ncp_theo_doi as
    select 'NCP-OLD-' || lpad(i::text,3,'0') as id_ncp, 'dong'::text as trang_thai,
      'da_duyet'::text as rc_trang_thai_duyet, 'hoan_thanh'::text as trang_thai_han,
      'da_tra_loi'::text as tien_do_tra_loi,
      date '2026-08-05' as ngay_tao, 'Khách lịch sử'::text as source_customer_name,
      'customer'::text as source_type, 'Bavia'::text as source_department,
      case when i=25 then 'QA-A1' else 'LEG-' || i end as ma_sp, 'Sản phẩm cũ'::text as ten_sp,
      case when i=25 then 'CP-LEGACY-25' end as id_checkpoint_goc,
      case when i=25 then 'Mép hàn rộng' else 'Lỗi đã đóng' end as mo_ta_loi
    from generate_series(1,25) i;
    create table duc_ipqc_checkpoint(id_checkpoint text, thoi_diem_kiem_thuc_te timestamptz);
    insert into duc_ipqc_checkpoint values ('CP-LEGACY-25','2026-07-30T23:00:00Z');
    grant select on duc_ncp_theo_doi,duc_ipqc_checkpoint to authenticated;
  `);
  let queue = Promise.resolve();
  const bridge = async (uid,request) => {
    const work = async () => {
      try {
        await db.exec("reset role");
        await db.query("select set_config('ncp.test_uid',$1,false)",[uid]);
        await db.exec("set role authenticated");
        if (request.kind === "rpc") {
          if (!procedures.has(request.name)) return { data:request.name === "duc_ipqc_hang_doi" ? {} : null,error:null };
          const args = Object.entries(request.args || {});
          const params = args.map(([key,val]) => key === "p_issues" ? JSON.stringify(val) : val);
          const call = 'public.' + ident(request.name) + '(' + args.map(([key],i)=>ident(key)+' => $'+(i+1)).join(",") + ')';
          const tabular = ["ncp_m_people","ncp_form_evidence"].includes(request.name);
          const result = await db.query(tabular ? "select * from "+call : "select "+call+" as value",params);
          return { data:tabular ? result.rows : result.rows[0].value,error:null };
        }
        if (request.kind === "storage") {
          const path = request.path;
          const evidenceBucket = "ncp-issue-evidence";
          if (request.op === "upload") {
            await db.query("insert into storage.objects(name,bucket_id,owner_id) values($1,$2,$3)",[path,evidenceBucket,uid]);
            return { data:{ path },error:null };
          }
          if (request.op === "remove") {
            const {rows} = await db.query("delete from storage.objects where bucket_id=$1 and name=any($2::text[]) returning name",[evidenceBucket,path]);
            return { data:rows,error:null };
          }
          const {rows} = await db.query("select name from storage.objects where bucket_id=$1 and name=$2",[evidenceBucket,path]);
          return { data:rows.length ? { signedUrl:"https://mes.test/nfe-qa.png?file="+encodeURIComponent(path) } : null,error:null };
        }
        if (!tables.has(request.table)) return { data:request.single ? null : [],count:0,error:null };
        const args = request.filters.map(([,val])=>val);
        const wh = request.filters.map(([key,,op],i)=>op==="in" ? ident(key)+"=any($"+(i+1)+"::text[])" :
          ident(key)+(op==="neq"?"<>":op==="gte"?">=":"=")+"$"+(i+1)).join(" and ");
        const where = wh ? " where "+wh : "";
        const table = "public."+ident(request.table);
        if (request.head) return { count:(await db.query("select count(*)::int n from "+table+where,args)).rows[0].n,error:null };
        const sort = request.sort.map(([key,asc])=>ident(key)+(asc ? " asc" : " desc")).join(",");
        const sql = "select * from "+table+where+(sort?" order by "+sort:"")+" offset "+request.from+" limit "+request.limit;
        const { rows } = await db.query(sql,args);
        const serialized = rows.map(row=>Object.fromEntries(Object.entries(row).map(([key,value])=>[
          key,value instanceof Date ? (key==="due_on" ? value.toISOString().slice(0,10) : value.toISOString()) : value,
        ])));
        return { data:request.single ? serialized[0] || null : serialized,error:null };
      } catch (e) {
        return { data:null,error:{message:e.message} };
      } finally {
        await db.exec("reset role");
      }
    };
    const result = queue.then(work);
    queue = result.then(()=>undefined);
    return result;
  };
  const accounts = {
    ref:"jcjbleugnclzsghfpmvk",reference:"NCP-QA-BROWSER",
    qc:{uid:ids.qc},responder:{uid:ids.named},handler:{uid:ids.handling},role:{uid:ids.outsider},
  };
  const remind = async () => {
    await queue;
    await db.exec("reset role; update ncp_m_settings set reminder_hour=extract(hour from now() at time zone 'Asia/Ho_Chi_Minh');");
    return (await db.query("select ncp_m_remind() as count")).rows[0].count;
  };
  return { bridge,accounts,remind,close:()=>db.close() };
}

// Executed inside a browser page. Requests are sent only to the local fixture.
function browserMock({ uid }) {
  const user = { id:uid,email:"ncp-qa@example.com" };
  const send = request=>window.ncpBridge(uid,request);
  window.MesAuth = {
    getSession:async()=>({user}),requireAuth:async()=>({user}),getCurrentUserIdentity:async()=>user.email,
    getMyRow:async()=> (await window.sb.from("user_roles").select("*").eq("user_id",uid).single()).data,
  };
  window.MesNav = { setTitle(){} };
  window.sbTaiHet = async query=>query();
  window.sb = {
    auth:{ getSession:async()=>({data:{session:{user}}}) },
    rpc(name,args){ return send({kind:"rpc",name,args}); },
    from(table) {
      const query = { kind:"select",table,filters:[],sort:[],from:0,limit:1000 };
      const filter = (key,val,op) => { query.filters.push([key,val,op]); return builder; };
      const builder = {
        select(_,options){ query.head=options?.head;return builder; },
        eq:(k,v)=>filter(k,v,"eq"),neq:(k,v)=>filter(k,v,"neq"),gte:(k,v)=>filter(k,v,"gte"),
        or(){return builder;}, in:(k,v)=>filter(k,v,"in"),is(){return builder;},
        order(k,options){query.sort.push([k,options?.ascending!==false]);return builder;},
        range(from,to){query.from=from;query.limit=to-from+1;return builder;},
        limit(limit){query.limit=limit;return builder;},
        single(){query.single=true;return builder;},
        maybeSingle(){return builder.single();},
        then(resolve,reject){return send(query).then(resolve,reject);},
      };
      return builder;
    },
    storage:{from(){return {
      upload(path){return send({kind:"storage",op:"upload",path});},
      remove(path){return send({kind:"storage",op:"remove",path});},
      createSignedUrl(path){return send({kind:"storage",op:"link",path});},
    };}},
  };
}
module.exports = { fixture,browserMock };
