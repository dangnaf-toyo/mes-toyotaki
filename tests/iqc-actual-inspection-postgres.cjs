const assert = require('node:assert/strict');
const fs = require('node:fs');
const { PGlite } = require(process.env.MES_PGLITE_PATH || '@electric-sql/pglite');
const Time = require('../shared/iqc-actual-time.js');

const admin = '00000000-0000-0000-0000-000000000001';
const inspector = '00000000-0000-0000-0000-000000000002';
const outsider = '00000000-0000-0000-0000-000000000003';
const request = (n) => '00000000-1111-0000-0000-' + String(n).padStart(12,'0');
const read = (file) => fs.readFileSync('supabase/'+file+'.sql','utf8');

(async () => {
  const db = new PGlite();
  try {
    const multiday=read('migration_iqc_multiday'), progressive=read('migration_iqc_progressive');
    await db.exec(`
      create role anon; create role authenticated; create schema auth;
      create function auth.uid() returns uuid language sql as
        $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;
      create function has_role(variadic roles text[]) returns boolean language sql as
        $$select case auth.uid() when '${admin}'::uuid then 'admin'=any(roles)
                              when '${inspector}'::uuid then 'iqc'=any(roles) else false end$$;
      create function duc_ten_nguoi_hien_tai() returns text language sql as $$select 'Fixture'::text$$;
      create table master_products(ma_sp text primary key);
      insert into master_products values('PART');
      create table iqc_lots(
        id bigserial primary key, received_at timestamptz,supplier text,product_code text,product_name text,
        lot_no text,lot_qty bigint,pham_vi text,doi_tuong text,ma_nvl text,phuong_thuc text,inspection_type text,
        aql text,inspector text,nguoi_kiem_id text,nguoi_kiem_ten text,nguoi_tao_uid uuid,
        da_luu_tru boolean default false,status text default 'Chưa lấy hàng',result text,ok_qty numeric default 0,
        ng_qty numeric default 0,ok_pct numeric,ng_pct numeric,ngay_kiem date,ca_kiem text,hoa_hoc_json jsonb
      );
      create table iqc_defects(lot_id bigint);
      create table iqc_lich_su(loai text,khoa text,du_lieu_cu jsonb,du_lieu_moi jsonb,nguoi_uid uuid,nguoi text);
      create table iqc_aql_ke_hoach(lot_id bigint primary key,mau_yeu_cau integer);
      create function iqc_phan_loai_tu_danh_muc(text) returns table(nhom text) language sql as $$select null::text where false$$;
      ${multiday.slice(multiday.indexOf('alter table public.iqc_lots'),multiday.indexOf('create or replace function public.iqc_ghi_lich_su_phan_tich'))}
      alter table iqc_lan_kiem add column bat_dau_luc timestamptz, add column ket_thuc_luc timestamptz;
      alter table iqc_lan_kiem_loi add column ma_loi text;
      ${progressive.slice(progressive.indexOf('create or replace function public.iqc_tinh_tong_lot('),progressive.indexOf('-- Historical time corrections'))}
      insert into iqc_lots(id,lot_no,lot_qty,phuong_thuc,inspection_type) values(900,'LEGACY',100,'ngoai_quan','Kiểm tra 100%');
      insert into iqc_lan_kiem(lot_id,ngay_kiem,nguoi_kiem,nguoi_tao,so_kiem,so_ok,so_ng,bat_dau_luc,ket_thuc_luc)
      values(900,'2026-01-02','QC01','${inspector}',10,10,0,'2026-01-02T09:00:00+07:00','2026-01-02T09:15:00+07:00');
    `);
    const one=async(sql,params=[]) => (await db.query(sql,params)).rows[0];
    const before=await one('select to_jsonb(r) payload from iqc_lan_kiem r where lot_id=900');
    await db.exec(read('migration_iqc_actual_inspection_time'));
    const legacy=await one('select to_jsonb(r) payload from iqc_lan_kiem r where lot_id=900');
    assert.deepEqual(legacy.payload,{...before.payload,phut_nghi:null,so_nguoi_kiem:null,nguoi_kiem_cung:null});
    assert.equal(Time.timing(legacy.payload),null);
    const login=(id)=>one("select set_config('request.jwt.claim.sub',$1,false)",[id]);
    const save=async(lot,payload,n,lotData=null) => (await one(
      'select iqc_luu_lan_kiem_thuc_te($1,$2,$3,$4) answer',[lot,lotData,payload,request(n)])).answer;
    const edit=(row,payload,n) => one('select iqc_sua_lan_kiem_thuc_te($1,$2,$3,$4)',
      [row.id,payload,row.sua_luc,request(n)]);
    const session=(day,start,end,qty,extra={})=>({
      ngay_kiem:day,bat_dau_luc:start,ket_thuc_luc:end,phut_nghi:0,so_nguoi_kiem:1,
      nguoi_kiem:'QC01',nguoi_kiem_cung:[],so_kiem:qty,so_ok:qty,so_ng:0,loi:[],...extra,
    });
    const lotData={supplier:'NCC',product_code:'PART',product_name:'Fixture',lot_no:'LOT-01',
      lot_qty:100,pham_vi:'Đúc',inspection_type:'Kiểm tra 100%'};
    const first=session('2026-01-03','2026-01-03T08:00:00+07:00','2026-01-03T16:00:00+07:00',40,{
      phut_nghi:60,so_nguoi_kiem:2,nguoi_kiem_cung:['QC02'],so_ok:39,so_ng:1,
      loi:[{ma_loi:'D01',ten_loi:'Xước',nhom_loi:'NG ngoại quan',so_luong:1,chi_tiet:'Mặt A'}],
    });
    assert.equal((await one("select has_function_privilege('anon','iqc_luu_lan_kiem_thuc_te(bigint,jsonb,jsonb,uuid)','EXECUTE') allowed")).allowed,false);
    await login(outsider);
    await assert.rejects(save(null,first,1,lotData),/Chỉ IQC/);
    await login(inspector);
    await assert.rejects(save(null,{...first,phut_nghi:500},2,lotData),/Số phút nghỉ/);
    await assert.rejects(save(null,{...first,ket_thuc_luc:'2026-01-03T06:00:00+07:00'},3,lotData),/Giờ kết thúc/);
    await assert.rejects(save(null,{...first,nguoi_kiem_cung:['QC01']},4,lotData),/nhập trùng/);
    const a=await save(null,first,5,lotData);
    assert.deepEqual(await save(null,first,5,lotData),a);
    assert.equal((await one('select ma_loi from iqc_lan_kiem_loi where lan_kiem_id=$1',[a.lan_kiem_id])).ma_loi,'D01');
    const second=session('2026-01-03','2026-01-03T22:00:00+07:00','2026-01-04T06:00:00+07:00',30,{phut_nghi:30});
    await save(a.lot_id,second,6);
    const third=session('2026-01-05','2026-01-05T08:00:00+07:00','2026-01-05T09:00:00+07:00',30);
    await save(a.lot_id,third,7);
    const rows=async(lot)=> (await db.query('select to_jsonb(r) row from iqc_lan_kiem r where lot_id=$1 order by id',[lot])).rows.map(x=>x.row);
    let all=await rows(a.lot_id);
    assert.equal(all.length,3);
    assert.notEqual(all[0].tao_luc.slice(0,10),'2026-01-03');
    assert.equal(Time.summarize(all,100).net,15.5*3600);
    assert.equal(Time.summarize(all,100).labor,22.5*3600);
    assert.equal(Time.summarize(all,100).rate,100/15.5);
    assert.equal(Time.day(Time.summarize(all,100).completed),'2026-01-05');
    assert.equal((await one('select status from iqc_lots where id=$1',[a.lot_id])).status,'Đã kiểm tra');
    await assert.rejects(edit(all[0],{...first,phut_nghi:30},8),/Quản lý QC/);
    await edit(all[0],{...first,so_kiem:35,so_ok:34},9);
    await assert.rejects(edit(all[0],first,10),/đã thay đổi/);
    all=await rows(a.lot_id);
    assert.equal(all[0].phut_nghi,60);
    assert.equal(Time.summarize(all,100).completed,null);
    assert.equal((await one('select ok_qty+ng_qty checked from iqc_lots where id=$1',[a.lot_id])).checked,'95');
    await login(admin);
    await edit(all[0],{...first,phut_nghi:30,ly_do_thoi_gian:'Phiếu kiểm gốc'},11);
    all=await rows(a.lot_id);
    assert.equal(Time.summarize(all,100).net,16*3600);
    assert.ok((await one("select du_lieu_moi->>'ly_do_thoi_gian' reason from iqc_lich_su where loai='sua_lan_kiem' order by (du_lieu_moi->>'sua_luc')::timestamptz desc limit 1")).reason);
    await edit(legacy.payload,{nguoi_kiem:'QC01',so_kiem:10,so_ok:10,so_ng:0,loi:[]},12);
    assert.equal(Time.timing((await rows(900))[0]),null);
    const aql=await save(null,null,13,{...lotData,lot_no:'AQL',inspection_type:'Kiểm tra AQL'});
    await db.query('insert into iqc_aql_ke_hoach values($1,10)',[aql.lot_id]);
    await save(aql.lot_id,session('2026-01-05',third.bat_dau_luc,third.ket_thuc_luc,10),14);
    assert.ok(Time.summarize(await rows(aql.lot_id),10).completed);
    await db.exec(read('rollback_iqc_actual_inspection_time'));
    assert.equal((await one("select has_function_privilege('authenticated','iqc_luu_lan_kiem_thuc_te(bigint,jsonb,jsonb,uuid)','EXECUTE') allowed")).allowed,false);
    assert.equal((await rows(a.lot_id)).length,3);
    console.log('PASS PostgreSQL: actual windows, same-day/multi-day/overnight, delayed entry, rest, labor, defects, idempotency, roles, edits, 100%, AQL, legacy and rollback.');
  } finally {
    await db.close();
  }
})().catch(error=>{console.error(error);process.exitCode=1;});
