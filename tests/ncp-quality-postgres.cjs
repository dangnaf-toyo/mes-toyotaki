const assert = require("node:assert/strict");
const fs = require("node:fs");
const { PGlite } = require(process.env.MES_PGLITE_PATH || "@electric-sql/pglite");
const schema = fs.readFileSync("supabase/migration_phase_ncp_multi_issue_staging.sql","utf8");
const ids = {
  qc:"10000000-0000-0000-0000-000000000001", named:"10000000-0000-0000-0000-000000000002",
  handling:"10000000-0000-0000-0000-000000000003", outsider:"10000000-0000-0000-0000-000000000004",
  request:"10000000-0000-0000-0000-000000000005",
};
(async () => {
  const db = new PGlite();
  try {
    await db.exec(`
      create role anon; create role authenticated;
      create schema auth; create schema storage; create schema cron;
      create function auth.uid() returns uuid language sql stable as
        $$ select nullif(current_setting('ncp.test_uid',true),'')::uuid $$;
      grant usage on schema auth to authenticated;
      create table user_roles(user_id uuid primary key, username text, full_name text, role text);
      create table master_employees(user_id uuid, ma_nv text, ten_nhan_vien text);
      create table duc_ncp(id_ncp text primary key,trang_thai text);
      create function has_role(variadic names text[]) returns boolean language sql stable as
        $$ select exists(select 1 from user_roles where user_id=auth.uid() and role=any(names)) $$;
      create function duc_ten_nguoi_hien_tai(text) returns text language sql stable as
        $$ select full_name from user_roles where user_id=auth.uid() $$;
      create table cv_thong_bao(id bigint generated always as identity, nguoi_nhan uuid, loai text,
        noi_dung text, can_xu_ly boolean, nguon text, lien_ket text,khoa text,
        da_xu_ly boolean not null default false, da_doc boolean not null default false);
      create function cv_pd_ds_role(p_names text[]) returns uuid[] language sql as
        $$ select coalesce(array_agg(user_id),'{}') from user_roles where role=any(p_names) $$;
      create function cv_pd_xong(p_key text, p_prefix boolean) returns void language sql as
        $$ update cv_thong_bao set da_xu_ly=true where can_xu_ly and
          (khoa=p_key or (p_prefix and left(khoa,length(p_key))=p_key)) $$;
      create function ncp_dong_chuong_cu(p_prefix text,p_keep text) returns void language sql as
        $$ update cv_thong_bao set da_xu_ly=true where can_xu_ly and
          left(khoa,length(p_prefix))=p_prefix and khoa is distinct from p_keep $$;
      create table storage.buckets(id text primary key,name text,public boolean,file_size_limit bigint,allowed_mime_types text[]);
      create table storage.objects(name text,bucket_id text,owner uuid); alter table storage.objects enable row level security;
      create table cron.jobs(jobid serial, name text, schedule text, command text);
      create view cron.job as select jobid, name as jobname from cron.jobs;
      create function cron.unschedule(int) returns boolean language sql as $$ delete from cron.jobs where jobid=$1 returning true $$;
      create function cron.schedule(text,text,text) returns int language sql as
        $$ insert into cron.jobs(name,schedule,command) values($1,$2,$3) returning 1 $$;
      insert into user_roles values ('${ids.qc}','QC001','QC Manager','qc_manager'),
        ('${ids.named}','EMP001','Người đối sách','cong_nhan'),
        ('${ids.handling}','EMP002','Người xử lý','cong_nhan'),
        ('${ids.outsider}','EMP003','Người khác','cong_nhan');
    `);
    await db.exec(schema);
    await db.exec(schema); // T431: migration chạy lại được
    assert.equal((await db.query("select count(*)::int n from cron.jobs where name='ncp_m_nhac_han'")).rows[0].n,1);
    const run = async (sql,params=[]) => (await db.query(sql,params)).rows;
    const be = async uid => {
      await db.exec("reset role");
      await run("select set_config('ncp.test_uid',$1,false)",[uid]);
      if (uid) await db.exec("set role authenticated");
    };
    await be(ids.qc);
    const form = { customer:"Khách A",source:"Khách hàng",handlers:[ids.handling,ids.handling],responders:[] };
    const first = {
      title:"Thùng không đúng",departments:["QC","Đóng gói","QC"],related_departments:["Thiết bị"],
      due_on: (await run("select ((now() at time zone 'Asia/Ho_Chi_Minh')::date+3)::text as d"))[0].d,
      responders:[ids.named,ids.named],products:[],suspect_qty:"",reference_ng_qty:"",
    };
    const second = { title:"Bavia",products:[{code:"FREE-02",name:"Tên tự do"},{model:"MODEL-3"}],
      departments:["Bavia","Đúc"],lots:["LOT-A","LOT-B"],suspect_qty:"0",reference_ng_qty:"0" };
    const create = () => run("select ncp_m_create($1,$2,$3) as id",[ids.request,form,JSON.stringify([first,second])]);
    await assert.rejects(() => run("select ncp_m_create($1,$2,$3)",[ids.outsider,form,JSON.stringify([first,{...second,departments:["Sai"]}])]),/Bộ phận/);
    assert.equal((await run("select count(*)::int n from ncp_m_case"))[0].n,0);
    const [{id:ticket}] = await create();
    assert.equal((await create())[0].id,ticket);
    const [a,b] = await run("select * from ncp_m_issue order by ordinal");
    assert.equal(a.suspect_qty,null);
    assert.equal(a.reference_ng_qty,null);
    assert.equal(b.suspect_qty,"0.000");
    assert.equal(b.products[0].code,"FREE-02");
    assert.deepEqual(new Set(a.departments),new Set(["QC","Đóng gói"]));
    assert.deepEqual(a.responders,[ids.named]);
    await be("");
    assert.equal((await run("select count(*)::int n from cv_thong_bao"))[0].n,3);
    await db.exec("update ncp_m_settings set reminder_hour=extract(hour from now() at time zone 'Asia/Ho_Chi_Minh')");
    assert.equal((await run("select ncp_m_remind() n"))[0].n,2);
    assert.equal((await run("select ncp_m_remind() n"))[0].n,0);
    await be(ids.outsider);
    assert.equal((await run("select count(*)::int n from ncp_m_issue"))[0].n,0);
    await assert.rejects(()=>run("select ncp_m_work($1,1,'draft','{}')",[a.id]),/quyền/);
    await be(ids.named);
    assert.equal((await run("select count(*)::int n from ncp_m_issue"))[0].n,1);
    assert.equal((await run("select ncp_m_file_access($1,'attach') ok",[a.id+"/test.pdf"]))[0].ok,true);
    assert.equal((await run("select ncp_m_file_access($1,'read') ok",[b.id+"/test.pdf"]))[0].ok,false);
    await assert.rejects(()=>run("select ncp_m_work($1,1,'approve','{}')",[a.id]),/quyền/);
    const answer = { root_occurrence:"Nguyên nhân A",root_escape:"Nguyên nhân lọt",
      actions:{ps_tam_thoi:[{content:"Bổ sung nhãn",owners:[ids.handling],evaluation:"Theo dõi 2 ca"}]} };
    const action = async (version,name,payload={}) => (await run("select ncp_m_work($1,$2,$3,$4) n",[a.id,version,name,payload]))[0].n;
    assert.equal(await action(1,"draft",answer),2);
    await assert.rejects(()=>action(1,"submit",answer),/Tải lại/);
    assert.equal(await action(2,"submit",answer),3);
    await be("");
    assert.equal((await run("select count(*)::int n from cv_thong_bao where not da_xu_ly and khoa like 'ncp-m:%:reply:%'"))[0].n,0);
    await be(ids.qc);
    assert.equal(await action(3,"return",{note:"Cần kiểm chứng"}),4);
    await be(ids.named);
    assert.equal(await action(4,"submit",answer),5);
    await be(ids.qc);
    assert.equal(await action(5,"approve"),6);
    await be(ids.named);
    await assert.rejects(()=>action(6,"close",{note:"đã xử lý"}),/quyền/);
    await be(ids.handling);
    assert.equal(await action(6,"start"),7);
    assert.equal(await action(7,"close",{note:"Đã kiểm chứng"}),8);
    assert.equal((await run("select status from ncp_m_issue where id=$1",[b.id]))[0].status,"draft");
    await be(ids.qc);
    assert.equal(await action(8,"reopen",{note:"Tái phát"}),9);
    assert.deepEqual((await run("select action from ncp_m_event where issue_id=$1 order by id",[a.id])).map(e=>e.action),
      ["opened","draft","submit","return","submit","approve","start","close","reopen"]);
    await be("");
    assert.equal((await run("select command from cron.jobs where name='ncp_m_nhac_han'"))[0].command,"select public.ncp_m_remind();");
    for (const [days,label] of [[1,"Còn 1 ngày"],[0,"Hôm nay"],[-1,"Quá hạn"]]) {
      await run("update ncp_m_issue set due_on=(now() at time zone 'Asia/Ho_Chi_Minh')::date+$2::integer where id=$1",[a.id,days]);
      assert.equal((await run("select ncp_m_remind() n"))[0].n,2);
      assert.equal((await run("select ncp_m_remind() n"))[0].n,0);
      const active = await run("select noi_dung from cv_thong_bao where not da_xu_ly and khoa like 'ncp-m:%:reply:reminder:%'");
      assert.equal(active.length,2);
      assert.ok(active.every(n=>n.noi_dung.includes(label)));
    }
    await be(ids.named);
    assert.equal(await action(9,"submit",answer),10);
    await be("");
    assert.equal((await run("select ncp_m_remind() n"))[0].n,0);
    console.log("PASS NCP PostgreSQL: transaction and retry, assignments, RLS and photo scope, optional quantities, approvals, history, cron and reminder deduplication.");
  } finally {
    await db.close();
  }
})().catch(e=>{ console.error(e);process.exitCode=1; });
