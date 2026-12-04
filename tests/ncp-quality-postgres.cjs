const assert = require("node:assert/strict");
const fs = require("node:fs");
const { PGlite } = require(process.env.MES_PGLITE_PATH || "@electric-sql/pglite");
const schema = fs.readFileSync("supabase/migration_phase_ncp_multi_issue_staging.sql","utf8");
const catalogMigration = fs.readFileSync("supabase/migration_phase_ncp_entry_catalogs.sql","utf8");
const evidenceMigration = fs.readFileSync("supabase/migration_phase_ncp_form_evidence.sql","utf8");
const actionMigration = fs.readFileSync("supabase/migration_phase_ncp_action_assignees.sql","utf8");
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
      create table master_products(ma_sp text primary key, ten_sp text, ma_sp_khach_hang text, ma_khach_hang text, ten_khach_hang text);
      insert into master_products values ('QA-A1','Thân máy A1','MODEL-A1','KH-A','Khách A'),
        ('QA-A2','Thân máy A2','MODEL-A2','KH-A','Khách A'),
        ('QA-B1','Thân máy B1','MODEL-B1','KH-B','Khách B'),
        ('QA-NONE','Sản phẩm chưa có khách','MODEL-NONE',null,null);
      create table quality_defect_catalog(code text primary key, ma_loi text, label text, processes text[], is_active boolean, sort_order int);
      insert into quality_defect_catalog values ('b03','B03','B03 Sứt mẻ',array['IQC','OQC'],true,1),
        ('z99','Z99','Z99 Khác',array['IQC','OQC'],true,999), ('hidden','X01','Lỗi cũ',array['OQC'],false,2);
      grant select on master_products,quality_defect_catalog to authenticated;
      create function nvl_pdc_ds_bo_phan() returns text[] language sql as
        $$ select array['Đúc','Bavia - Đánh bóng','Gia công - Sơn','Kỹ thuật','QC','Thiết bị'] $$;
      create function bp_cong_doan(unit text) returns text[] language sql as $$
        select case unit when 'Đúc' then array['Đúc','Bảo dưỡng khuôn']
         when 'Bavia - Đánh bóng' then array['Bavia','Đánh bóng']
         when 'Gia công - Sơn' then array['Gia Công','Cắt viền','Đánh bóng Kẽm','Sơn']
         when 'QC' then array['QC','IQC','IPQC','OQC'] else array[unit] end $$;
      create table duc_ncp(id_ncp text primary key,trang_thai text,rc_trang_thai_duyet text);
      insert into duc_ncp values ('LEGACY-1','dang_loc','nhap');
      create function has_role(variadic names text[]) returns boolean language sql stable as
        $$ select exists(select 1 from user_roles where user_id=auth.uid() and role=any(names)) $$;
      create function ncp_anh_duoc_sua(text) returns boolean language sql as $$ select has_role('qc_manager') $$;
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
      create table storage.objects(name text primary key,bucket_id text,owner uuid,owner_id text,created_at timestamptz default clock_timestamp());
      alter table storage.objects enable row level security;
      grant usage on schema storage to authenticated;
      grant select,insert,delete on storage.objects to authenticated;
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
    await db.exec(schema); // Bản đã phát hành chạy lại được.
    await db.exec(catalogMigration);
    await db.exec(catalogMigration);
    await db.exec(evidenceMigration);
    await db.exec(evidenceMigration);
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
    const rowId = "10000000-0000-0000-0000-000000000099";
    const relatedPath = a.id + "/action-" + rowId + "--response.pdf";
    const causePath = a.id + "/occurrence--cause.png";
    const addObject = (path,owner) => run("insert into storage.objects(name,bucket_id,owner_id) values($1,$2,$3)",[path,"ncp-issue-evidence",owner]);
    const visibleObjects = folder => run("select * from ncp_form_evidence($1)",[folder]);
    await addObject(relatedPath,ids.named);
    await addObject(causePath,ids.named);
    assert.equal((await visibleObjects(a.id)).length,2);
    await be(ids.outsider);
    assert.equal((await visibleObjects(a.id)).length,0);
    await assert.rejects(() => addObject(a.id + "/escape--bad.pdf",ids.outsider),/row-level security/);
    await be(ids.handling);
    await assert.rejects(() => addObject(a.id + "/occurrence--bad.pdf",ids.handling),/row-level security/);
    assert.deepEqual((await visibleObjects(a.id)).map(row => row.can_delete),[false,false]);
    await be(ids.named);
    assert.ok((await visibleObjects(a.id)).every(row => row.can_delete));
    const answer = { root_occurrence:"Nguyên nhân A",root_escape:"Nguyên nhân lọt",
      actions:{ps_tam_thoi:[{row_id:rowId,content:"Bổ sung nhãn",owners:[ids.handling],evaluation:"Theo dõi 2 ca"}]} };
    const action = async (version,name,payload={}) => (await run("select ncp_m_work($1,$2,$3,$4) n",[a.id,version,name,payload]))[0].n;
    assert.equal(await action(1,"draft",answer),2);
    await assert.rejects(() => action(2,"draft",{...answer,actions:{ps_tam_thoi:[]}}),/Xóa minh chứng/);
    await assert.rejects(() => action(2,"draft",{...answer,actions:{ps_tam_thoi:[answer.actions.ps_tam_thoi[0],answer.actions.ps_tam_thoi[0]]}}),/bị trùng/);
    await assert.rejects(()=>action(1,"submit",answer),/Tải lại/);
    assert.equal(await action(2,"submit",answer),3);
    assert.ok((await visibleObjects(a.id)).every(row => !row.can_delete));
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
    await addObject(a.id + "/effect--ket-qua.pdf",ids.handling);
    assert.equal(await action(6,"start"),7);
    assert.equal(await action(7,"close",{note:"Đã kiểm chứng"}),8);
    assert.equal((await run("select status from ncp_m_issue where id=$1",[b.id]))[0].status,"draft");
    await be(ids.qc);
    assert.equal(await action(8,"reopen",{note:"Tái phát"}),9);
    assert.equal((await run("delete from storage.objects where name=$1 returning name",[relatedPath])).length,0);
    assert.equal((await run("select count(*)::int n from storage.objects where name=$1",[relatedPath]))[0].n,1);
    await addObject("legacy/LEGACY-1/occurrence--anh.png",ids.qc);
    assert.equal((await visibleObjects("legacy/LEGACY-1")).length,1);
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
    await be(ids.qc);
    const departments = (await run("select ncp_m_departments() as names"))[0].names;
    for (const name of ["Kỹ thuật","Cắt viền","Bảo dưỡng khuôn","Đánh bóng Kẽm","Đóng gói"]) assert.ok(departments.includes(name));
    const external = { source:"Khách hàng" };
    const established = (code,model) => ({ title:"Lỗi thử",products:[{code,model}],departments:["Cắt viền"] });
    const request = () => require("node:crypto").randomUUID();
    const makeCase = (issues,payload = external) => run("select ncp_m_create($1,$2,$3) as id",[request(),payload,JSON.stringify(issues)]);
    await assert.rejects(() => makeCase([established("QA-A1"),established("QA-B1")]),/cùng một khách hàng/);
    await assert.rejects(() => makeCase([established("QA-A1")],{ ...external,customer:"Khách B" }),/không khớp/);
    const [{id:linked}] = await makeCase([established("MODEL-A1"),established("QA-A2")]);
    const linkedCase = (await run("select customer,version from ncp_m_case where id=$1",[linked]))[0];
    assert.equal(linkedCase.customer,"Khách A");
    await assert.rejects(() => run("select ncp_m_update_case($1,$2)",[linked,{ ...external,customer:"Khách B",version:linkedCase.version }]),/không khớp/);
    await assert.rejects(() => run("select ncp_m_write_issue($1,null,$2)",[linked,established("QA-B1")]),/cùng một khách hàng/);
    const [{id:manual}] = await makeCase([established("FREE-NOT-IN-MES"),established("QA-NONE")],{...external,customer:"Khách nhập tay"});
    assert.equal((await run("select customer from ncp_m_case where id=$1",[manual]))[0].customer,"Khách nhập tay");
    await makeCase([{title:"Không model"}],{...external,customer:"Khách không model"});
    await makeCase([established("QA-A1"),established("QA-B1")],{source:"Nội bộ"});
    assert.equal((await run("select count(*)::int as n from master_products"))[0].n,4);
    await be("");
    const count = (await run("select count(*)::int as n from ncp_m_issue"))[0].n;
    await db.exec(catalogMigration);
    assert.equal((await run("select count(*)::int as n from ncp_m_issue"))[0].n,count);
    await db.exec(`
      alter table user_roles add column chuc_danh text;
      update user_roles set role='ky_thuat' where user_id='${ids.outsider}';
      insert into user_roles values('10000000-0000-0000-0000-000000000006','GD','Giám đốc','cong_nhan','giam_doc_sx');
      create or replace function has_role(variadic names text[]) returns boolean language sql stable as
        $$select exists(select 1 from user_roles where user_id=auth.uid() and (role=any(names) or chuc_danh=any(names)))$$;
      alter table duc_ncp add column last_updated_at timestamptz default now(),
        add column hinh_anh_phat_sinh_json jsonb default '[]', add column hinh_anh_luu_xuat_json jsonb default '[]',
        add column doi_sach_ps_tam_thoi_json jsonb default '[]',add column doi_sach_ps_lau_dai_json jsonb default '[]',
        add column doi_sach_lx_tam_thoi_json jsonb default '[]',add column doi_sach_lx_lau_dai_json jsonb default '[]';
      grant select on duc_ncp to authenticated;
      create table ncp_doi_sach(id uuid primary key,id_ncp text references duc_ncp(id_ncp),nhom_cu text,vi_tri_cu int,
        da_luu_tru boolean default false,van_de text,loai text,nguoi_phu_trach text,noi_dung_tra_loi text,
        han_tra_loi timestamptz,cap_nhat_luc timestamptz default now());
      create function touch_countermeasure() returns trigger language plpgsql as
        $$begin new.cap_nhat_luc=clock_timestamp();return new;end$$;
      create trigger touch_countermeasure before update on ncp_doi_sach for each row execute function touch_countermeasure();
      insert into ncp_doi_sach(id,id_ncp,noi_dung_tra_loi) values('10000000-0000-0000-0000-000000000111','LEGACY-1','Nội dung cũ');
      create function cv_pd_ds_ten(text) returns uuid[] language sql as $$select '{}'::uuid[]$$;
      create function duc_ten_nguoi_hien_tai() returns text language sql as $$select 'QA'::text$$;
      create function ncp_anh_xoa(uuid) returns void language plpgsql as
        $$declare a record; begin a:=row('LEGACY-1');
          if not public.ncp_anh_duoc_sua(a.id_ncp) then raise exception 'denied';end if;
        end$$;
      create function duc_ncp_update_root_cause(p_id_ncp text,p_nguoi_dam_nhiem_doi_sach text,
        p_nguyen_nhan_phat_sinh text,p_nguyen_nhan_luu_xuat text,p_hinh_anh_phat_sinh jsonb,p_hinh_anh_luu_xuat jsonb,
        p_doi_sach_ps_tam_thoi jsonb,p_doi_sach_ps_lau_dai jsonb,p_doi_sach_lx_tam_thoi jsonb,p_doi_sach_lx_lau_dai jsonb,
        p_user text,p_han_tra_loi_doi_sach date) returns jsonb language sql as $$select '{"ok":true}'::jsonb$$;
    `);
    await db.exec(actionMigration);
    await db.exec(actionMigration);
    await be(ids.qc);
    const row1 = { row_id:request(),content:"Đối sách một",owners:[ids.named,ids.handling],roles:["ky_thuat"] };
    const row2 = { row_id:request(),content:"Đối sách hai",owners:[ids.handling],roles:[] };
    const payload = {actions:{ps_tam_thoi:[row1,row2]}};
    const flow = async(v,cmd,data={}) => (await run("select ncp_m_work($1,$2,$3,$4) v",[b.id,v,cmd,data]))[0].v;
    const save = async(id,expect,value,complete=false) =>
      (await run("select ncp_m_action_save($1,$2,$3,$4,$5) result",[b.id,id,expect,value,complete]))[0].result;
    const draft = await flow(1,"draft",payload);
    await be(ids.outsider);
    assert.equal((await run("select count(*)::int n from ncp_m_issue where id=$1",[b.id]))[0].n,1);
    const edited = await save(row1.row_id,row1,"Sửa cùng vai trò");
    await assert.rejects(()=>save(row2.row_id,row2,"Không được sửa"),/quyền/);
    await be(ids.named);
    await assert.rejects(()=>save(row1.row_id,row1,"Bản cũ không được ghi đè"),/vừa được cập nhật/);
    await be(ids.handling);
    const separate = await save(row2.row_id,row2,"Sửa dòng độc lập");
    await be(ids.qc);
    const submitted = await flow(separate.version,"submit",{actions:{ps_tam_thoi:[edited.entry,separate.entry]}});
    await be(ids.outsider);
    await assert.rejects(()=>save(row1.row_id,edited.entry,"Phiếu đang duyệt"),/đang khóa/);
    await be(ids.qc);
    await flow(submitted,"approve");
    await be(ids.outsider);
    const evidencePath=b.id+"/action-"+row1.row_id+"--ket-qua.pdf";
    await addObject(evidencePath,ids.outsider);
    assert.equal((await run("delete from storage.objects where name=$1 returning name",[evidencePath])).length,0);
    const complete=await save(row1.row_id,edited.entry,"Đã thực hiện",true);
    assert.equal(complete.entry.content,"Sửa cùng vai trò");
    assert.ok(complete.entry.completed_at);
    await be(ids.named);
    assert.deepEqual((await save(row1.row_id,edited.entry,"Hoàn thành lần hai",true)).entry,complete.entry);
    const history=await run("select action,account,full_name,before_data,after_data from ncp_action_audit where issue_id=$1 and row_id=$2 order by id",[b.id,row1.row_id]);
    assert.deepEqual(history.map(row=>row.action),["add","edit","evidence_add","complete"]);
    assert.equal(history[1].account,"EMP003");
    assert.equal(history[1].before_data.content,row1.content);
    assert.equal(history[3].after_data.implementation,"Đã thực hiện");
    await assert.rejects(()=>run("delete from ncp_action_audit"),/permission denied/);
    await assert.rejects(()=>run("update ncp_action_audit set account='bad'"),/permission denied/);
    await be("10000000-0000-0000-0000-000000000006");
    assert.equal((await run("delete from storage.objects where name=$1 returning name",[evidencePath])).length,1);
    const reopened = await be(ids.qc).then(()=>flow(complete.version,"request_update",{note:"Xem xét"}));
    const savedByDirector=(await be("10000000-0000-0000-0000-000000000006").then(()=>flow(reopened,"draft",{actions:{ps_tam_thoi:[separate.entry]}})));
    assert.ok(savedByDirector>reopened);
    const legacyId="10000000-0000-0000-0000-000000000111";
    const legacyInfo = async () => (await run("select ncp_legacy_action_info($1) v",[legacyId]))[0].v;
    const legacySave = async(expected,mode,data) => (await run("select ncp_legacy_action_save($1,$2,$3,$4) v",[legacyId,expected,mode,data]))[0].v;
    const assigned = await legacySave((await legacyInfo()).cap_nhat_luc,"plan",{content:"Phiếu cũ",owners:[ids.named],roles:["ky_thuat"]});
    await be(ids.outsider);
    assert.equal((await legacyInfo()).can_implement,true);
    await assert.rejects(()=>legacySave(assigned.cap_nhat_luc,"delete",{}),/không có quyền/);
    const legacyDone=await legacySave(assigned.cap_nhat_luc,"complete",{implementation:"Đã làm"});
    assert.ok(legacyDone.completed_at);
    assert.deepEqual((await run("select action from ncp_action_audit where legacy_id='LEGACY-1' order by id")).map(row=>row.action),["edit","complete"]);
    assert.ok(draft>1);
    console.log("PASS NCP PostgreSQL: transaction and retry, assignments, RLS and photo scope, optional quantities, scoped evidence and deletion policies, approvals, history, cron and reminder deduplication.");
  } finally {
    await db.close();
  }
})().catch(e=>{ console.error(e);process.exitCode=1; });
