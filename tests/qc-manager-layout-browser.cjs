const fs=require('fs'),path=require('path'),assert=require('assert/strict');
const {chromium}=require(process.env.MES_PLAYWRIGHT_PATH||'playwright');
const fixture=fs.readFileSync('tests/qc-session-ui.cjs','utf8');const backend=fixture.slice(fixture.indexOf('const job='),fixture.indexOf('function page('));
(async()=>{const browser=await chromium.launch({channel:'chrome',headless:true});try{const context=await browser.newContext({viewport:{width:1440,height:1000}}),page=await context.newPage(),errors=[];page.on('pageerror',e=>errors.push(e.message));page.on('dialog',d=>d.accept());
await context.addInitScript({content:backend+`window.sb=database({role:'qc_manager'});window.sbTaiHet=async makeQuery=>makeQuery();window.MesAuth={getSession:async()=>({user:{id:'u1'}}),requireAuth:async()=>({user:{id:'u1'}}),getCurrentUserIdentity:async()=>'Inspector'};window.MesNav={setTitle(){}};`});
await context.route('**/*',route=>{const u=new URL(route.request().url());if(u.hostname!=='mes.test'||['/shared/supabase-client.js','/shared/navbar.js'].includes(u.pathname))return route.fulfill({body:'',contentType:'application/javascript'});const file=path.resolve('.'+decodeURIComponent(u.pathname));if(!file.startsWith(process.cwd()+path.sep)||!fs.existsSync(file))return route.fulfill({status:404,body:''});return route.fulfill({body:fs.readFileSync(file),contentType:file.endsWith('.js')?'application/javascript':file.endsWith('.css')?'text/css':'text/html'});});
await page.goto('https://mes.test/qc-manager.html');
await page.evaluate(()=>{
  const cp={...sb.tables.duc_ipqc_checkpoint[0],ket_qua:'NG',trang_thai:'da_kiem',nguoi_kiem:'Inspector',
    id_su_co_goc:'SC-QA-01',checklist:[{muc:'Scratch',dat:false}],anh_bang_chung_urls:['https://mes.test/photo.jpg']};
  sb.tables.duc_ipqc_checkpoint[0]=cp;
  const history={ma_may:cp.ma_may,ma_sp:cp.ma_sp,cong_doan:'duc',nguoi:'Inspector',dat:true};
  const diameter={muc_no:1,kieu:'so',hang_muc:'Đường kính',danh_nghia:10,dung_sai_tren:0.2,dung_sai_duoi:0.1,dung_cu:'Thước kẹp'};
  sb.tables.ipqc_do_lan=[
    {...history,id_checkpoint:cp.id_checkpoint,id_btk:12,thoi_diem:'2026-10-08T05:00:00Z',dat:false,
      so_muc_da_kiem:2,so_muc_chua_kiem:1,tieu_chuan:{phien_ban:'B'},
      muc_tieu_chuan:[{...diameter,id_btk:12,no_hien_thi:'1-1',don_vi:'mm'},
        {muc_no:2,kieu:'okng',hang_muc:'Bavia',tieu_chuan:'Không bavia'},
        {...diameter,muc_no:3,hang_muc:'Chiều dài'}]},
    {...history,id_checkpoint:'LEGACY',id_btk:11,tieu_chuan:{phien_ban:'A'},nguoi:'QC cũ',thoi_diem:'2026-10-07T05:00:00Z'},
    {...history,id_checkpoint:'SINGLE',id_btk:11,ma_sp:'PART-2',tieu_chuan:{phien_ban:'A'},thoi_diem:'2026-10-06T05:00:00Z'},
    {...history,id_checkpoint:'OTHER',id_btk:12,ma_may:'M2',thoi_diem:'2026-10-07T05:00:00Z'},
  ];
  sb.tables.ipqc_btk=[{id:11,phien_ban:'A'},{id:12,phien_ban:'B'},{id:99,phien_ban:'C'}];
  sb.tables.ipqc_btk_muc=[{...diameter,id_btk:11,hang_muc:'Đường kính cũ',danh_nghia:9},
    {...diameter,id_btk:12,hang_muc:'Tên đã thay đổi',danh_nghia:12},
    {...diameter,id_btk:99,hang_muc:'Tiêu chuẩn mới nhất',danh_nghia:99}];
  sb.tables.ipqc_do_kq=[
    {id_checkpoint:cp.id_checkpoint,muc_no:1,mau:1,ma_cvt:'V1',gia_tri:'10.05',dat:true},
    {id_checkpoint:cp.id_checkpoint,muc_no:1,mau:2,ma_cvt:'V2',gia_tri:'10.30',dat:false},
    {id_checkpoint:cp.id_checkpoint,muc_no:2,mau:1,gia_tri:null,dat:true},
    {id_checkpoint:'LEGACY',muc_no:1,mau:1,gia_tri:'99.02',dat:true},
    {id_checkpoint:'SINGLE',muc_no:1,mau:1,ma_cvt:'S1',gia_tri:'9.01',dat:true},
    {id_checkpoint:'OTHER',muc_no:1,mau:1,ma_cvt:'OTHER-V1',gia_tri:'15.0',dat:true},
  ];
  document.getElementById('done-tbody').innerHTML=doneRowHtml(cp);
});
const result=page.locator('#done-tbody tr td').nth(7);assert.equal(await result.textContent(),'NG');assert.equal(await result.locator('button,[data-ng-checkpoint]').count(),0);await page.screenshot({path:'.review/qc-manager-ng-desktop.png',fullPage:true});
await page.locator('#done-tbody [data-qc-check]').click();await page.waitForFunction(()=>document.querySelector('dialog[open] [data-ng-checkpoint]')?.textContent.includes('Chưa chuyển duyệt'));let dialog=page.locator('dialog[open]');assert.equal(await dialog.getByRole('button',{name:'Chuyển NG sang duyệt',exact:true}).count(),1);
const current=dialog.locator('[data-inspection="CP-A"]');
await current.locator('table').waitFor();
assert.equal(await current.getAttribute('open'),'');
assert.match(await current.locator('summary').textContent(),/DC6.*12:00.*08\/10\/2026.*Inspector.*Phiên bản B/);
assert.deepEqual(await current.locator('thead th').allTextContents(),
  ['STT','Hạng mục kiểm tra','Kích thước tiêu chuẩn','Dung sai','Dụng cụ đo','V1','V2','Đánh giá']);
assert.deepEqual((await current.locator('[data-item="1"] td').allTextContents()).slice(0,4),
  ['1-1','10 mm','+0.2 / −0.1','Thước kẹp']);
const ng=current.locator('td[data-result="ng"]');
assert.equal(await ng.textContent(),'10.30NG');
assert.equal(await current.locator('td[data-result="ok"]').count(),2);
assert.notEqual(await ng.evaluate(el=>getComputedStyle(el).backgroundColor),
  await current.locator('td[data-result="ok"]').first().evaluate(el=>getComputedStyle(el).backgroundColor));
assert.equal(await current.locator('[data-item="3"] [aria-label="Chưa kiểm"]').count(),3);
assert.match(await current.locator('.tong').textContent(),/Tổng hạng mục 3.*Đã kiểm 2.*Chưa kiểm 1.*Kết quả đo 2.*OK 1.*NG 1.*50.0%.*Kích thước NG/);
assert.doesNotMatch(await current.textContent(),/Tên đã thay đổi|Tiêu chuẩn mới nhất/);
assert.equal(await current.locator('input,select,button').count(),0);
assert.equal(await dialog.locator('[data-qc-photo]').count(),1);
assert.match(await dialog.textContent(),/SC-QA-01/);
const legacy=dialog.locator('[data-inspection="LEGACY"]'), single=dialog.locator('[data-inspection="SINGLE"]');
await legacy.locator('summary').waitFor();
for(const item of [legacy,single]){
  assert.equal(await item.getAttribute('open'),null);
  assert.equal(await item.locator('table').count(),0);
  await item.locator('summary').click();
  await item.locator('table').waitFor();
  assert.match(await item.locator('summary').textContent(),/Phiên bản A/);
}
assert.match(await legacy.textContent(),/Chưa có mã CVT.*Đường kính cũ.*99.02OK/);
assert.equal(await single.locator('.btk-cvt-head').textContent(),'S1');
assert.match(await single.locator('summary').textContent(),/PART-2/);
assert.doesNotMatch(await single.textContent(),/99.02|V2/);
assert.equal(await dialog.locator('[data-inspection="OTHER"]').count(),0);
await current.screenshot({path:'.review/qc-manager-cvt-history-desktop.png'});
await page.evaluate(async()=>{sb.tables.duc_ipqc_continue_request.push({id:7,checkpoint_id:'CP-A',request_code:'NG-A',status:'Đang có hiệu lực',ng_handling:{reason:'Controlled',scope:'50 PCS',next_process:'Machining',responsible:'QC',decided_by:'Manager',decided_at:'2026-10-22T01:00Z'},duc_ipqc_continue_approval:[]});await MesNg.refresh();});assert.match(await dialog.textContent(),/Đã duyệt tiếp tục SX/);assert.match(await dialog.textContent(),/Machining.*QC/);await dialog.getByRole('button',{name:'Xem quyết định / xử lý',exact:true}).click();assert.equal(await page.locator('dialog[open]').count(),2);const decision=page.locator('dialog[open]').last();for(const v of ['Controlled','50 PCS','Machining','Manager'])assert.ok((await decision.textContent()).includes(v));await decision.getByRole('button',{name:'Đóng',exact:true}).click();await dialog.getByRole('button',{name:'Đóng',exact:true}).click();assert.equal(await result.textContent(),'NG');console.log('PASS Chromium desktop: NG badge only; existing Details opens approval information, forwarding and complete decision details');
await page.setViewportSize({width:390,height:844});
await page.locator('#done-tbody [data-qc-check]').click();
await page.waitForFunction(()=>document.querySelector('dialog[open] [data-ng-checkpoint]')?.textContent.includes('Đã duyệt tiếp tục SX'));
dialog=page.locator('dialog[open]');
const box=await dialog.boundingBox();
assert.ok(box.x>=0&&box.x+box.width<=390&&box.height<=844);
assert.ok(await dialog.evaluate(e=>e.scrollWidth<=e.clientWidth+1),'Detail overflows horizontally');
const mobileGrid=dialog.locator('[data-inspection="CP-A"] .btk-grid-scroll');
assert.ok(await mobileGrid.evaluate(e=>e.scrollWidth>e.clientWidth),'Expected horizontal scroll inside the CVT grid');
await mobileGrid.evaluate(e=>{e.scrollLeft=e.scrollWidth;});
await dialog.locator('[data-inspection="CP-A"]').screenshot({path:'.review/qc-manager-cvt-history-mobile.png'});
await dialog.getByRole('button',{name:'Đóng',exact:true}).click();
assert.equal(await result.textContent(),'NG');
assert.deepEqual(errors,[]);
console.log('PASS Chromium mobile: CVT scroll stays inside the inspection detail; approval opens and closes; no page errors (mock APIs)');
await context.close();}finally{await browser.close();}})().catch(e=>{console.error(e.stack||e);process.exitCode=1;});
