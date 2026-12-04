const assert = require("node:assert/strict");
const fs = require("node:fs");
const { PGlite } = require(process.env.MES_PGLITE_PATH || "@electric-sql/pglite");

async function main() {
  const db = new PGlite();
  try {
    await db.exec(`
      create role anon;
      create role authenticated;
      create schema auth;
      create schema storage;
      grant usage on schema auth to authenticated;
      create function auth.uid() returns uuid language sql as
        $$select nullif(current_setting('test.uid',true),'')::uuid$$;
      create table user_roles(id uuid primary key, role text, chuc_danh text);
      insert into user_roles values
        ('00000000-0000-0000-0000-000000000001','iqc',null),
        ('00000000-0000-0000-0000-000000000002','nhan_vien_oqc',null),
        ('00000000-0000-0000-0000-000000000003','qc_manager',null),
        ('00000000-0000-0000-0000-000000000004','other','giam_doc_sx'),
        ('00000000-0000-0000-0000-000000000005','admin',null);
      create function has_role(variadic names text[]) returns boolean stable language sql security definer as
        $$select exists(select 1 from user_roles where id=auth.uid() and (role=any(names) or chuc_danh=any(names)))$$;
      create table storage.objects(bucket_id text,name text);
      create function storage.foldername(text) returns text[] language sql as $$select string_to_array($1,'/')$$;
      create policy iqc_file_them on storage.objects for insert with check (false);
      create policy ipqc_gc_ket_qua_them on storage.objects for insert with check (false);
      create table iqc_lots(id bigint primary key, phuong_thuc text not null, da_luu_tru boolean not null default false);
      create table iqc_defects(id bigserial primary key, lot_id bigint references iqc_lots(id),
        defect_type text, defect_name text, defect_qty numeric, note text, images text, updated_at timestamptz default now());
      create table iqc_appearance_defects(id bigint primary key);
      do $rls$ declare t text; begin
        foreach t in array array['iqc_lots','iqc_defects','iqc_appearance_defects'] loop
          execute format('alter table %I enable row level security',t);
          execute format('grant select, insert, update, delete on %I to authenticated',t);
          execute format('create policy reading on %I for select using (auth.uid() is not null)',t);
          execute format('create policy %I on %I for insert with check (has_role(''admin'',''qc_manager'',''iqc'',''ipqc''))','qc insert '||t,t);
          execute format('create policy %I on %I for update using (has_role(''admin'',''qc_manager'',''iqc'',''ipqc''))','qc update '||t,t);
          execute format('create policy %I on %I for delete using (has_role(''admin'',''qc_manager''))','qc delete '||t,t);
        end loop;
      end $rls$;
      grant usage on sequence iqc_defects_id_seq to authenticated;
      create policy chemical on iqc_lots as restrictive for delete using(phuong_thuc<>'hoa_hoc');
      insert into iqc_lots values (1,'ngoai_quan',false),(2,'hoa_hoc',false);
      insert into iqc_defects(lot_id,defect_name,defect_qty,images) values(1,'Xước',1,'old.jpg');
      create table oqc_daily_inspection(id bigint primary key, da_xoa boolean default false, ngay_xoa timestamptz,
        nguoi_xoa uuid, updated_at timestamptz default now());
      insert into oqc_daily_inspection(id) values (1),(2),(3);
      create table oqc_inspection_work(inspection_id bigint);
      create table oqc_inspection_context(inspection_id bigint);
      create table oqc_dashboard_audit(inspection_id bigint,entity text,actor_id uuid,actor_name text,before_data jsonb,after_data jsonb);
      create function oqc_capacity_actor() returns text language sql as $$select 'Test actor'::text$$;
      create function oqc_quyen_bao_cao() returns jsonb language sql as $$select '{}'::jsonb$$;
      create function test_defect_stamp() returns trigger language plpgsql as
        $$begin new.updated_at=clock_timestamp();return new;end$$;
      create trigger iqc_defect_update before update on iqc_defects for each row execute function test_defect_stamp();
    `);
    const variants = [
      "oqc_dashboard_info()", "oqc_save_daily_report(bigint,jsonb)", "oqc_save_dashboard_inspection(bigint,jsonb)",
      "oqc_save_capa_config(text,date,jsonb,numeric,numeric)", "iqc_luu_lan_kiem_thuc_te(bigint,jsonb,jsonb,uuid)",
      "iqc_sua_lan_kiem_thuc_te(bigint,jsonb,timestamptz,uuid)", "iqc_luu_tru_hoa_hoc(bigint)",
      "iqc_luu_hoa_hoc(bigint,jsonb)", "iqc_dang_ky_lot_hoa_hoc(uuid,text,text,text,numeric,text)",
      "duc_submit_ipqc_cvt(text,jsonb,text,jsonb,text,numeric,text,jsonb)", "ipqc_gc_luu_do(jsonb)", "ipqc_gc_luu_do_t217(jsonb)",
    ];
    for (const sig of variants) {
      await db.exec(`create function ${sig} returns boolean language sql as $$select has_role('admin','qc_manager')$$`);
    }
    await db.exec(`
      create function duc_ipqc_session(text,boolean,boolean) returns boolean language sql as
        $$select has_role('admin','ipqc','qc_manager')$$;
      create function oqc_bao_ve_nguoi_nhap() returns trigger language plpgsql as
        $$begin perform has_role('admin','qc_manager');return new;end$$;
      create function iqc_sua_thong_tin_lot(bigint,jsonb,timestamptz) returns void language plpgsql as
        $$begin perform has_role('admin','qc_manager');perform iqc_tinh_tong_lot(p_id);end$$;
      create table ipqc_btk(id bigint, nguoi_lap_uid uuid, trang_thai text);
      create table duc_ipqc_tieuchuan_de_xuat(id bigint, nguoi_lap_uid uuid, trang_thai text);
      insert into ipqc_btk values (1,'00000000-0000-0000-0000-000000000001','ban_nhap'),
        (2,'00000000-0000-0000-0000-000000000001','da_duyet');
    `);
    const original = fs.readFileSync("supabase/migration_phase_T163_tieu_chuan_phe_duyet.sql", "utf8");
    await db.exec(original.slice(original.indexOf("create or replace function public.ipqc_tc_huy"), original.indexOf("revoke execute on function public.ipqc_tc_huy")));
    const migration = fs.readFileSync("supabase/migration_quality_edit_delete_staging.sql", "utf8");
    await db.exec(migration);
    await db.exec(migration);
    const q = async (sql, args) => (await db.query(sql, args)).rows;
    const user = async id => {
      await db.exec("reset role");
      await q("select set_config('test.uid',$1,false)", ["00000000-0000-0000-0000-00000000000" + id]);
      await db.exec("set role authenticated");
    };
    await user(1);
    const [saved] = await q("select id,updated_at::text from iqc_defects where id=1");
    const edit = { id: saved.id, updated_at: saved.updated_at, defect_type: "NG ngoại quan",
      defect_name: "Xước đã sửa", defect_qty: 2, images: "new.jpg" };
    await assert.rejects(() => q("select iqc_luu_loi_lot(1,$1)", [JSON.stringify([edit, { ...edit, id: 999 }])]), /không thuộc LOT/);
    assert.equal((await q("select images from iqc_defects where id=1"))[0].images,"old.jpg");
    await q("select iqc_luu_loi_lot(1,$1)", [JSON.stringify([edit])]);
    assert.equal((await q("select images from iqc_defects where id=1"))[0].images,"old.jpg|new.jpg");
    assert.deepEqual(await q("delete from iqc_defects where id=1 returning id"), []);
    assert.equal((await q("select ipqc_tc_huy('btk',1) as result"))[0].result.ok,false);
    await user(2);
    assert.equal((await q("select oqc_quyen_bao_cao() as result"))[0].result.can_delete,false);
    await assert.rejects(() => q("select oqc_xoa_bao_cao(1,null)"), /không có quyền xóa/);
    for (const id of [3,4,5]) {
      await user(id);
      assert.equal((await q("select oqc_quyen_bao_cao() as result"))[0].result.can_delete,true);
      await db.exec("reset role");
      const now = (await q("select updated_at::text from oqc_daily_inspection where id=$1",[id-2]))[0].updated_at;
      await db.exec("set role authenticated");
      await assert.rejects(() => q("select oqc_xoa_bao_cao($1,'2000-01-01')",[id-2]), /đã thay đổi/);
      await q("select oqc_xoa_bao_cao($1,$2)",[id-2,now]);
    }
    await user(4);
    assert.deepEqual(await q("delete from iqc_lots where id=2 returning id"), []);
    assert.equal((await q("delete from iqc_defects where id=1 returning id")).length, 1);
    assert.equal((await q("select ipqc_tc_huy('btk',2) as result"))[0].result.ok,false);
    assert.equal((await q("select ipqc_tc_huy('btk',1) as result"))[0].result.ok,true);
    await db.exec("reset role");
    assert.equal((await q("select count(*)::int as n from oqc_dashboard_audit"))[0].n,3);
    assert.equal((await q("select count(*)::int as n from oqc_daily_inspection where da_xoa"))[0].n,3);
    console.log("PASS PostgreSQL: IQC atomic updates and evidence, OQC role checks and audited soft delete, IPQC draft and approval lock.");
  } finally {
    await db.close();
  }
}

main().catch(error => { console.error(error); process.exitCode = 1; });
