const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {chromium}=require(process.env.MES_PLAYWRIGHT_PATH||'playwright');
const {extendChemistry}=require('./iqc-chemistry-fixture.cjs');
const legacy=fs.readFileSync('tests/iqc-workspace-browser.cjs','utf8');
const base=legacy.slice(legacy.indexOf('function backend()'),legacy.indexOf('\n(async () => {'));
(async()=>{
 const browser=await chromium.launch({channel:'chrome',headless:true});
 try{
  const page=await browser.newPage({viewport:{width:1366,height:768}}),errors=[],answers=[],dialogs=[];page.on('pageerror',e=>errors.push(e.message));page.on('dialog',d=>{dialogs.push(d.message());d.accept(answers.shift());});
  await page.addInitScript({content:base+`window.sb=backend();window.MesAuth={getSession:async()=>({user:{id:'00000000-0000-0000-0000-000000000001'}}),requireAuth:async()=>({user:{id:'00000000-0000-0000-0000-000000000001'}}),getCurrentUserIdentity:async()=>'ADMIN_Admin'};(${extendChemistry.toString()})();
  sb.tables.master_products.push({ma_sp:'MULTI',ten_sp:'Model test'});sb.tables.user_roles=[{user_id:'00000000-0000-0000-0000-000000000001',role:'admin'}];sb.tables.master_employees.push({ma_nv:'QC02',ten_nhan_vien:'Lê QC',chuc_danh:'iqc'});sb.tables.iqc_lan_kiem=[];sb.tables.iqc_lan_kiem_loi=[];sb.tables.quality_defect_catalog=[...Array.from({length:41},(_,i)=>({code:'D'+String(i+1).padStart(2,'0'),ma_loi:'D'+String(i+1).padStart(2,'0'),label:i===0?'Xước':'Lỗi ngoại quan '+(i+1),defect_group:'NG ngoại quan',is_active:true,processes:['OQC'],sort_order:i+1})),...Array.from({length:3},(_,i)=>({code:'D'+String(i+42).padStart(2,'0'),ma_loi:'D'+String(i+42).padStart(2,'0'),label:'Sai kích thước '+(i+1),defect_group:'NG kích thước',is_active:true,processes:['OQC'],sort_order:50+i}))];const old=sb.rpc.bind(sb);let seq=1;
  sb.rpc=async(name,args={})=>{if(name==='iqc_bat_dau_lan_kiem')throw Error('Unexpected report-entry timestamp');if(name==='iqc_dang_ky_lot_hoa_hoc'){const m=sb.saved.materials.find(x=>x.code===args.p_ma_nvl),lot={id:'chem-'+seq++,created_at:new Date().toISOString(),updated_at:new Date().toISOString(),doi_tuong:'nvl',ma_nvl:m.code,nhom_vat_lieu:m.group,mac_vat_lieu:m.grade,product_code:m.code,product_name:m.name,lot_no:args.p_lot_no,supplier:args.p_supplier,phuong_thuc:'hoa_hoc',iqc_khoi_luong_hoa_hoc:args.p_so_luong,iqc_don_vi_hoa_hoc:args.p_don_vi,status:'Chưa lấy hàng'};sb.tables.iqc_lots.push(lot);return {data:{id:lot.id},error:null};}if(name==='iqc_luu_lan_kiem_thuc_te'){let lot=sb.tables.iqc_lots.find(x=>String(x.id)===String(args.p_lot_id));if(!lot){lot={id:'lot-'+seq,created_at:new Date().toISOString(),...args.p_lot,inspector:args.p_lan?.nguoi_kiem||args.p_lot.inspector,status:'Chưa lấy hàng',phuong_thuc:'ngoai_quan'};sb.tables.iqc_lots.push(lot);}if(args.p_lan){const r={id:seq++,lot_id:lot.id,...args.p_lan,nguoi_tao:'00000000-0000-0000-0000-000000000001',tao_luc:'2026-11-29T02:00:00Z',sua_luc:new Date().toISOString()};sb.tables.iqc_lan_kiem.push(r);for(const d of args.p_lan.loi)sb.tables.iqc_lan_kiem_loi.push({id:seq++,lan_kiem_id:r.id,...d});}return {data:{lot_id:lot.id},error:null};}if(name==='iqc_sua_lan_kiem_thuc_te'){const r=sb.tables.iqc_lan_kiem.find(x=>x.id===args.p_id);Object.assign(r,args.p_lan,{sua_luc:new Date().toISOString()});sb.tables.iqc_lan_kiem_loi=sb.tables.iqc_lan_kiem_loi.filter(x=>x.lan_kiem_id!==r.id);for(const d of args.p_lan.loi)sb.tables.iqc_lan_kiem_loi.push({id:seq++,lan_kiem_id:r.id,...d});return {data:{lot_id:r.lot_id},error:null};}return old(name,args)};`});
  await page.route('**/*',route=>{const u=new URL(route.request().url());if(u.hostname!=='mes.test'||['/shared/supabase-client.js','/shared/navbar.js'].includes(u.pathname))return route.fulfill({body:'',contentType:'application/javascript'});const f=path.resolve('.'+decodeURIComponent(u.pathname));if(!f.startsWith(process.cwd()+path.sep)||!fs.existsSync(f))return route.fulfill({status:404,body:''});return route.fulfill({body:fs.readFileSync(f),contentType:f.endsWith('.js')?'application/javascript':f.endsWith('.css')?'text/css':'text/html'});});
  await page.goto('https://mes.test/iqc.html');await page.waitForSelector('#iqcLotList');assert.equal(await page.locator('#iqcLotList').isVisible(),true);assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true,'1366px viewport must not overflow horizontally');await page.locator('#iqcNewTab').click();
  assert.equal(await page.locator('#receivedDate').isVisible(),false);await page.locator('#supplier').selectOption('BRV');
  await page.locator('#productCode').fill('MULTI');await page.waitForFunction(()=>document.querySelector('#productName').value==='Model test');
  await page.locator('#lotNo').fill('LOT-100');await page.locator('#lotQty').fill('10000');await page.locator('#iqcScope').selectOption('Đúc');
  await page.locator('#inspectionType').selectOption('Kiểm tra 100%');
  await page.waitForSelector('#iqcMultiRows [data-catalog="1"]');
  assert.equal(await page.locator('#iqcMultiRows [data-catalog="1"] .qty').first().inputValue(), '0');
  assert.match(await page.locator('#iqcMultiRows').textContent(), /NG ngoại quan \(41\)/);
  assert.match(await page.locator('#iqcMultiRows').textContent(), /NG kích thước \(3\)/);
  for (const [width, height] of [[1366, 768], [1920, 1080]]) {
    await page.setViewportSize({width, height});
    await page.evaluate(() => window.scrollTo(0, 0));
    const layout = await page.evaluate(() => {
      const bounds = (selector) => document.querySelector(selector).getBoundingClientRect();
      return {
        overflow: document.documentElement.scrollWidth > innerWidth,
        formBottom: bounds('#formSection').bottom,
        sideRatio: bounds('.iqc-report-side').width / bounds('.iqc-report-top').width,
        topUnused: bounds('.iqc-report-top').right - bounds('#lotQty').right,
        aligned: Math.abs(bounds('.iqc-report-side').top - bounds('#iqcMultiEntry').top) <= 1,
        columns: getComputedStyle(document.querySelector('#iqcMultiRows')).gridTemplateColumns.split(' ').length,
        extraOpen: document.querySelector('.iqc-report-extra').open,
      };
    });
    assert.equal(layout.overflow, false);
    assert.ok(layout.formBottom <= height, `${width}×${height} form bottom ${layout.formBottom}`);
    assert.ok(layout.sideRatio >= 0.18 && layout.sideRatio <= 0.22);
    assert.ok(layout.topUnused <= 2);
    assert.ok(layout.aligned);
    assert.equal(layout.columns, 4);
    assert.equal(layout.extraOpen, false);
    assert.equal(await page.locator('#iqcMultiRows [data-catalog="1"]:visible').count(), 44);
    await page.screenshot({path:`.review/iqc-actual-entry-${width}x${height}.png`,fullPage:true});
  }
  for (const [width, height, columns] of [[1180, 820, 3], [390, 844, 1]]) {
    await page.setViewportSize({width, height});
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
    assert.equal(await page.locator('#iqcMultiRows').evaluate(el => getComputedStyle(el).gridTemplateColumns.split(' ').length), columns);
  }
  await page.setViewportSize({width:1366, height:768});
  await page.locator('#saveBtn').click();await page.waitForFunction(()=>sb.tables.iqc_lots.some(x=>x.lot_no==='LOT-100'));
  assert.equal(await page.evaluate(()=>sb.tables.iqc_lan_kiem.length),0);await page.waitForFunction(()=>document.querySelector('#iqcMultiProgress').textContent.includes('Chưa kiểm'),null,{timeout:7000}).catch(async e=>{throw Error(JSON.stringify({errors,dialogs,state:await page.evaluate(()=>({status:document.getElementById('iqcMultiStatus').textContent,progress:document.getElementById('iqcMultiProgress').textContent,selected:document.getElementById('iqcMultiLot').value}))}),{cause:e});});
  async function time(day,start,end,pause=0,endDay='') {
    for(const [id,v] of Object.entries({Date:day,Start:start,End:end,Pause:String(pause),EndDate:endDay}))await page.locator('#iqcMulti'+id).fill(v);
  }
  await page.locator('#inspector').fill('QC01_Trần QC');
  await page.locator('#iqcMultiChecked').fill('2000');
  const okInput=page.locator('#iqcMultiOk'), ngInput=page.locator('#iqcMultiNg');
  const defect = page.locator('#iqcMultiRows [data-code="D01"]');
  const secondDefect = page.locator('#iqcMultiRows [data-code="D02"]');
  assert.equal(await okInput.inputValue(),'2000');
  await defect.locator('.qty').fill('100');
  await secondDefect.locator('.qty').fill('100');
  assert.equal(await ngInput.inputValue(),'200');
  assert.equal(await okInput.inputValue(),'1800');
  assert.equal(await page.locator('#iqcTotalNg').textContent(),'200');
  assert.equal(await page.locator('#iqcTotalOk').textContent(),'1800');
  await page.locator('#iqcMultiChecked').fill('150');
  assert.equal(await okInput.inputValue(),'');
  assert.equal(await page.locator('#iqcMultiNgNotice').isVisible(),true);
  await page.locator('#iqcMultiChecked').fill('2000');
  await secondDefect.locator('.qty').fill('0');
  await defect.locator('.qty').fill('0');
  assert.equal(await page.locator('#iqcMultiStart').inputValue(),'');
  await time('2026-11-25','08:00','16:00',60);
  await page.locator('#iqcMultiPeople').fill('2');
  await page.locator('#iqcMultiHelpers').fill('QC02_Lê QC');
  assert.equal(await page.locator('#iqcMultiHours').textContent(),'7 giờ');
  assert.equal(await page.locator('#iqcMultiRate').textContent(),'285,71');
  await page.setViewportSize({width:1366,height:900});
  await page.evaluate(()=>window.scrollTo(0,0));
  await page.locator('#formSection').screenshot({path:'.review/iqc-actual-entry-filled.png'});
  await page.setViewportSize({width:1366,height:768});
  await page.locator('#iqcMultiDefectSearch').fill('D01');
  assert.equal(await page.locator('#iqcMultiRows [data-catalog="1"]:visible').count(), 1);
  await defect.locator('.qty').fill('20');
  assert.match(await defect.getAttribute('class'), /has-ng/);
  assert.equal(await page.locator('#iqcTotalDefects').textContent(), '20');
  assert.equal(await page.locator('#iqcTotalChecked').textContent(), '2000');
  assert.equal(await page.locator('#iqcTotalRemaining').textContent(), '8000');
  assert.equal(await page.locator('#iqcTotalOkRate').textContent(), '99.0%');
  assert.equal(await page.locator('#iqcTotalNgRate').textContent(), '1.0%');
  await defect.locator('.qty').fill('0');
  assert.doesNotMatch(await defect.getAttribute('class'), /has-ng/);
  assert.equal(await page.locator('#iqcTotalDefects').textContent(), '0');
  await defect.locator('.qty').fill('20');
  await defect.getByRole('button', {name:'Chi tiết'}).click();
  await defect.locator('.detail').fill('Mặt A');
  await page.locator('#iqcMultiAdd').click();
  await page.locator('#iqcMultiOtherRows .name').last().fill('Lỗi khác');
  await page.locator('#iqcMultiOtherRows .qty').last().fill('3');
  assert.match(await page.locator('#iqcMultiOtherRows .iqc-other-row').last().getAttribute('class'), /has-ng/);
  assert.equal(await page.locator('#iqcTotalDefects').textContent(), '23');
  assert.equal(await ngInput.inputValue(),'23');
  assert.equal(await okInput.inputValue(),'1977');
  await page.locator('#iqcMultiOtherRows .iqc-other-row').last().getByRole('button', {name:'Xóa'}).click();
  assert.equal(await page.locator('#iqcTotalDefects').textContent(), '20');
  await page.locator('#iqcMultiAdd').click();
  await page.locator('#iqcMultiOtherRows .name').last().fill('Lỗi khác');
  await page.locator('#iqcMultiOtherRows .qty').last().fill('3');
  await ngInput.fill('20');
  assert.equal(await okInput.inputValue(),'1980');
  await page.locator('#iqcMultiNgAuto').click();
  assert.equal(await ngInput.inputValue(),'23');
  await ngInput.fill('20');
  await page.locator('#saveBtn').click();await page.waitForFunction(()=>sb.tables.iqc_lan_kiem.length===1);
  assert.deepEqual(await page.evaluate(()=>[sb.tables.iqc_lan_kiem[0].so_ok,sb.tables.iqc_lan_kiem[0].so_ng]),[1980,20]);
  assert.equal(await page.evaluate(()=>sb.tables.iqc_lan_kiem_loi[0].ten_loi),'Xước');assert.equal(await page.evaluate(()=>sb.tables.iqc_lan_kiem_loi[0].ma_loi),'D01');assert.equal(await page.evaluate(()=>sb.tables.iqc_lan_kiem_loi.length),2);
  await page.waitForFunction(()=>document.querySelector('#iqcMultiProgress').textContent.includes('Đã kiểm 2000'));
  await page.locator('#iqcMultiChecked').fill('3000');assert.equal(await ngInput.inputValue(),'0');await ngInput.fill('40');await time('2026-11-25','22:00','06:00',30,'2026-11-26');await page.locator('#saveBtn').click();
  await page.waitForFunction(()=>sb.tables.iqc_lan_kiem.length===2,{},{timeout:5000}).catch(async e=>{console.error('STATUS',await page.locator('#iqcMultiStatus').textContent(), 'INVALID',await page.locator(':invalid').evaluateAll(es=>es.map(x=>x.id)), 'ERRORS',errors);throw e});await page.waitForFunction(()=>document.querySelector('#iqcMultiProgress').textContent.includes('Đã kiểm 5000'));
  await page.setViewportSize({width:1920,height:1080});
  await page.locator('#iqcMultiHistory').screenshot({path:'.review/iqc-actual-history.png'});
  await page.setViewportSize({width:1366,height:768});
  await page.locator('#iqcListTab').click();await page.locator('#iqcLotQuick').fill('LOT-100');assert.match(await page.locator('#iqcLotRows').textContent(),/Đang kiểm/);assert.equal(await page.locator('#iqcLotRows .iqc-lot-status').getAttribute('class'),'iqc-lot-status yellow');
  assert.notEqual(await page.locator('#iqcLotRows tr td').nth(8).textContent(),'');assert.equal(await page.locator('#iqcLotRows tr td').nth(9).textContent(),'');
  await page.locator('#iqcLotStartDate').fill('2026-11-25');assert.equal(await page.locator('#iqcLotRows tr').count(),1);await page.locator('#iqcLotStartDate').fill('');
  await page.screenshot({path:'.review/iqc-progressive-list.png',fullPage:true});
  await page.locator('#iqcLotRows button').filter({hasText:'Tiếp tục kiểm'}).click();
  assert.equal(await page.locator('#lotNo').evaluate(e=>e.readOnly),true);
  await page.locator('#iqcMultiHistory button').first().click();
  assert.match(await page.locator('#iqcMultiStart').inputValue(),/^08:00/);
  assert.equal(await page.locator('#iqcMultiPause').inputValue(),'60');
  assert.equal(await page.locator('#iqcTotalChecked').textContent(), '5000');
  assert.equal(await ngInput.inputValue(),'20');
  assert.equal(await okInput.inputValue(),'1980');
  await page.locator('#iqcMultiChecked').fill('1000');await ngInput.fill('10');
  assert.equal(await page.locator('#iqcTotalChecked').textContent(), '4000');
  await page.locator('#saveBtn').click();
  await page.waitForFunction(()=>document.querySelector('#iqcMultiProgress').textContent.includes('Đã kiểm 4000'));
  await page.evaluate(()=>showPage('stats'));await page.locator('#iqcMLot').fill('LOT-100');
  assert.equal(await page.locator('#iqcMultiTable tr').count(),1);assert.match(await page.locator('#iqcMultiTable').textContent(),/4000/);
  assert.match(await page.locator('#iqcMTimes').textContent(),/2026-11-25.*14,5.*21,5/);
  await page.locator('#iqcMFrom').fill('2026-11-29');
  assert.match(await page.locator('#iqcMTimes').textContent(),/Chưa có lần kiểm/);
  await page.locator('#iqcMFrom').fill('');
  await page.locator('#iqcMGroup').selectOption('person');assert.match(await page.locator('#iqcMTimes').textContent(),/QC02_Lê QC.*500/);
  await page.evaluate(()=>showPage('iqc'));await page.locator('#iqcLotQuick').fill('LOT-100');await page.locator('#iqcLotRows button').filter({hasText:'Tiếp tục kiểm'}).click();
  assert.match(await page.locator('#iqcLotStartedAt').textContent(),/Bắt đầu LOT/);await page.locator('#iqcMultiChecked').fill('6000');assert.equal(await okInput.inputValue(),'6000');await time('2026-11-27','08:00','10:00');await page.locator('#saveBtn').click();
  await page.waitForFunction(()=>document.querySelector('#iqcMultiProgress').textContent.includes('Đã kiểm 10000'));await page.locator('#iqcListTab').click();await page.locator('#iqcLotQuick').fill('LOT-100');
  assert.match(await page.locator('#iqcLotRows').textContent(),/Hoàn thành/);assert.notEqual(await page.locator('#iqcLotRows tr td').nth(9).textContent(),'');await page.locator('#iqcLotProgress').selectOption('Hoàn thành');assert.equal(await page.locator('#iqcLotRows tr').count(),1);await page.locator('#iqcLotProgress').selectOption('');
  await page.evaluate(()=>{
    const prev=sb.rpc;
    sb.rpc=async(name,args)=>{
      if(name!=='iqc_sua_thong_tin_lot')return prev(name,args);
      const row=sb.tables.iqc_lots.find(l=>l.id===args.p_id);
      Object.assign(row,args.p_lot,{updated_at:new Date().toISOString()});
      return {data:row,error:null};
    };
  });
  await page.locator('#iqcLotRows').getByRole('button',{name:'Sửa',exact:true}).click();
  await page.waitForFunction(()=>document.getElementById('iqcMultiRoundMode').textContent.includes('lần 3'));
  assert.equal(await page.locator('#lotNo').inputValue(),'LOT-100');
  assert.equal(await page.locator('#lotNo').evaluate(el=>el.readOnly),true);
  assert.equal(await page.locator('#iqcMultiChecked').inputValue(),'6000');
  assert.match(await page.locator('#iqcMultiStart').inputValue(),/^08:00/);
  await page.locator('#note').fill('Ghi chú LOT đã cập nhật');
  await page.locator('#iqcSaveLotDetails').click();
  await page.waitForFunction(()=>document.getElementById('iqcLotDetailsStatus').textContent.startsWith('Đã cập nhật'));
  assert.deepEqual(await page.evaluate(()=>[
    sb.tables.iqc_lots.filter(x=>x.lot_no==='LOT-100').length,
    sb.tables.iqc_lots.find(x=>x.lot_no==='LOT-100').note,
    sb.tables.iqc_lan_kiem.length,
  ]),[1,'Ghi chú LOT đã cập nhật',3]);
  assert.equal(await page.locator('#iqcMultiChecked').inputValue(),'6000');

  await page.evaluate(()=>showPage('iqc'));await page.locator('#iqcNewTab').click();await page.locator('#productCode').fill('AL-01');await page.waitForFunction(()=>!document.querySelector('#iqc-chemical-entry').hidden);
  await page.locator('#lotNo').fill('CHEM-NEW');await page.locator('#iqcChemLotQty').fill('500');await page.locator('#iqcChemRegister').click();
  await page.waitForFunction(()=>sb.tables.iqc_lots.some(x=>x.lot_no==='CHEM-NEW'));await page.waitForFunction(()=>!document.querySelector('#iqcLotList').hidden);
  await page.locator('#iqcLotQuick').fill('CHEM-NEW');assert.match(await page.locator('#iqcLotRows').textContent(),/500 kg/);assert.match(await page.locator('#iqcLotRows').textContent(),/Chưa kiểm/);
  await page.locator('#iqcLotRows button').filter({hasText:'Tiếp tục kiểm'}).click();await page.waitForFunction(()=>document.querySelectorAll('#iqcChemRows [data-measure]').length===2);
  await page.evaluate(()=>showPage('iqc'));await page.locator('#iqcNewTab').click();await page.locator('#supplier').selectOption('BRV');await page.locator('#productCode').fill('MULTI');await page.waitForFunction(()=>document.querySelector('#productName').value==='Model test');
  await page.locator('#lotNo').fill('AQL-LOT');await page.locator('#lotQty').fill('1000');await page.locator('#iqcScope').selectOption('Đúc');await page.locator('#inspectionType').selectOption('Kiểm tra AQL');await page.locator('#saveBtn').click();
  await page.waitForFunction(()=>sb.tables.iqc_lots.some(x=>x.lot_no==='AQL-LOT'));await page.waitForFunction(()=>document.querySelector('#iqcMultiProgress').textContent.includes('Chưa có kế hoạch lấy mẫu'));
  await page.evaluate(()=>{sb.tables.iqc_aql_lua_chon=[];sb.tables.iqc_aql_cau_hinh=[{id:1,da_duyet:true,phien_ban:'TEST',nguon:'Fixture',cap_do:'III',aql:'0.25',phuong_an:'Normal',san_pham:['MULTI'],bang:{lotRanges:[{min:1,max:null,code:'B'}],plans:{B:{sample:20,ac:1,re:2}}}}];const prev=sb.rpc;sb.rpc=async(n,a)=>{if(n==='iqc_chon_aql'){const x={lot_id:a.p_id,cap_do:a.p_cap_do,aql:a.p_aql,che_do:a.p_che_do};sb.tables.iqc_aql_lua_chon=[x];return {data:x,error:null};}return prev(n,a)};});
  await page.evaluate(()=>IqcAqlSelection.show(IqcMultiEntry.getData().lots.find(x=>x.lotNo==='AQL-LOT')));
  await page.locator('#iqcAqlLevel').selectOption('III');await page.locator('#iqcAqlValue').selectOption('0.25');await page.locator('#iqcAqlMode').selectOption('Normal');
  await page.waitForFunction(()=>document.querySelector('#iqcAqlPreview').textContent.includes('Mẫu 20'));await page.locator('#iqcAqlChoose').click();await page.waitForFunction(()=>sb.tables.iqc_aql_lua_chon.length===1);assert.equal(await page.locator('#iqcAqlLevel').inputValue(),'III');

  await page.locator('#inspector').fill('QC01_Trần QC');await page.locator('#iqcMultiChecked').fill('10');await ngInput.fill('1');await time('2026-11-28','09:00','10:00');await page.locator('#saveBtn').click();
  await page.waitForFunction(()=>sb.tables.iqc_lan_kiem.some(x=>x.so_kiem===10));await page.waitForFunction(()=>document.querySelector('#iqcMultiProgress').textContent.includes('Đã kiểm 10')&&!document.querySelector('#saveBtn').disabled);
  await page.evaluate(()=>{const prev=sb.rpc;sb.rpc=async(name,args)=>{if(name==='iqc_tra_ke_hoach_aql')return {data:{mau_yeu_cau:10,ac:1,re:2,nguon:'Bảng thử giả lập',phien_ban:'TEST',ma_chu:'A',cap_do:'II',aql:'1.0'},error:null};if(name==='iqc_duyet_ke_hoach_aql'){sb.tables.iqc_aql_ke_hoach.push({lot_id:args.p_id,mau_yeu_cau:args.p_mau,ac:args.p_ac,re:args.p_re,nguon:args.p_nguon});return {data:null,error:null};}if(name==='iqc_phan_quyet_lot'){const l=sb.tables.iqc_lots.find(x=>x.id===args.p_id);l.iqc_ket_luan=args.p_ket_luan;return {data:null,error:null};}return prev(name,args);};});
  await page.evaluate(async()=>{showPage('stats');await IqcWorkspace.refresh();});await page.locator('#iqcMLot').fill('AQL-LOT');await page.locator('#iqcMultiTable button').filter({hasText:'Duyệt mẫu AQL'}).click();
  await page.locator('#iqcAqlSample').waitFor();await page.waitForFunction(()=>document.getElementById('iqcAqlSample').value==='10');await page.locator('#iqcAqlForm button[type=submit]').click();
  await page.waitForFunction(()=>sb.tables.iqc_aql_ke_hoach.length===1,null,{timeout:5000});await page.locator('#iqcMultiTable button').filter({hasText:'Kết luận'}).click();await page.locator('#iqcDecisionValue').selectOption('OK');await page.locator('#iqcDecisionReason').fill('Căn cứ mẫu thử');await page.locator('#iqcDecisionForm button[type=submit]').click();await page.waitForFunction(()=>document.querySelector('#iqcMultiTable').textContent.includes('PASS'),null,{timeout:5000}).catch(async e=>{console.error('AQL ROW',await page.locator('#iqcMultiTable').textContent(),errors,dialogs);throw e});
  await page.evaluate(()=>{const prev=sb.rpc;sb.rpc=async(n,a)=>n==='iqc_luu_cau_hinh_aql'?(window.savedAql=a,{data:1,error:null}):prev(n,a)});
  await page.getByRole('button',{name:'Cấu hình AQL'}).click();const config=page.locator('#iqcAqlConfigForm');
  for(const [key,value] of Object.entries({group:'Nhóm thử',products:'MULTI',source:'Nguồn thử',version:'v1',level:'II',aql:'0.65',method:'Normal',ranges:'1, 999, A\n1000, , B',plans:'A, 10, 0, 1\nB, →, A'}))if(key==='method')await config.locator('[name="'+key+'"]').selectOption(value);else await config.locator('[name="'+key+'"]').fill(value);
  await config.locator('button[type=submit]').click();await page.waitForFunction(()=>window.savedAql);const saved=await page.evaluate(()=>window.savedAql);assert.equal(saved.p_aql,'0.65');assert.deepEqual(saved.p_bang.plans.B,{use:'A'});assert.equal(saved.p_duyet,true);
  assert.deepEqual(errors,[]);console.log('PASS visual LOT creation with defect, continued inspection and LOT dashboard');
 }finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1});
