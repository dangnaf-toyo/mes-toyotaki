const fs=require('fs'),path=require('path'),assert=require('assert/strict');
const {chromium}=require(process.env.MES_PLAYWRIGHT_PATH||'playwright');
const {backend}=require('./oqc-dashboard-fixture.cjs');
(async()=>{const browser=await chromium.launch({channel:'chrome',headless:true});try{
 const context=await browser.newContext({viewport:{width:1366,height:768},timezoneId:'America/Los_Angeles'}),page=await context.newPage(),errors=[];
 page.on('pageerror',e=>errors.push(e.message));
 await context.addInitScript({content:'window.sb=('+backend.toString()+')();window.MesAuth={requireAuth:async()=>({user:{id:"u1"}}),getSession:async()=>({user:{id:"u1"}}),getCurrentUserIdentity:async()=>"Admin"};window.MesNav={setTitle(){}};'});
 await context.route('**/*',route=>{const u=new URL(route.request().url());if(u.hostname!=='mes.test'||['/shared/supabase-client.js','/shared/navbar.js'].includes(u.pathname))return route.fulfill({body:'',contentType:'application/javascript'});const file=path.resolve('.'+decodeURIComponent(u.pathname));if(!file.startsWith(process.cwd()+path.sep)||!fs.existsSync(file))return route.fulfill({status:404,body:''});return route.fulfill({body:fs.readFileSync(file),contentType:file.endsWith('.js')?'application/javascript':file.endsWith('.css')?'text/css':'text/html'});});
 await page.goto('https://mes.test/oqc-daily.html');await page.waitForFunction(()=>OqcDashboard.getSnapshot()?.plans.length===2);
 assert.equal(await page.locator('#oqcReportDialog').isVisible(),false);
 const toolbar=await page.locator('#oqcHeaderActions').evaluate(e=>[...e.children].map(b=>{const r=b.getBoundingClientRect(),s=getComputedStyle(b);return {text:b.textContent,x:r.x,y:r.y,h:r.height,border:s.borderWidth,padding:s.padding,font:s.font,gap:getComputedStyle(e).gap};}));
 assert.deepEqual(toolbar.map(b=>b.text),['Dashboard OQC','Đóng gói Pallet','Nhập báo cáo ngày','Định mức kiểm tra','Kế hoạch tuần OQC']);for(const b of toolbar){assert.equal(b.y,toolbar[0].y);assert.equal(b.h,toolbar[0].h);assert.equal(b.border,toolbar[0].border);assert.equal(b.padding,toolbar[0].padding);assert.equal(b.font,toolbar[0].font);assert.equal(b.gap,'8px');}assert.equal(await page.locator('.oqc-actions').count(),0);
 assert.equal(await page.locator('#from').inputValue(),await page.evaluate(()=>sb.day));
 await page.screenshot({path:'.review/oqc-dashboard-desktop.png',fullPage:true});
 if(!process.argv.includes('--standards-only')){
   assert.equal(await page.locator('#cards .card').count(),9);assert.equal(await page.locator('#oqcDefectSummary').textContent(),'Chưa có dữ liệu');assert.equal(await page.locator('#oqcDailyStaff').isVisible(),false);assert.equal(await page.locator('#modelSummary th').count(),9);
 }
 console.log('PASS Chromium startup: dashboard loads without clicking Xem, Bangkok today, report initially closed');
 await page.evaluate(()=>{
   const versions=sb.tables.oqc_work_standard_version;
   versions.push({...versions[0],id:3,effective_from:'2099-01-01',seconds_per_piece:30,steps:[{name:'Future',seconds:30}]});
   window.XLSX={utils:{book_new:()=>[],aoa_to_sheet:rows=>rows,book_append_sheet:(book,rows,name)=>book.push({name,rows})},writeFile:(book)=>{window.exportedStandards=book;}};
 });
 await page.locator('#oqcOpenCapa').click();
 const register=page.locator('#oqcStandardRows tr');
 assert.equal(await register.count(),3);
 assert.deepEqual((await register.nth(1).locator('td').allTextContents()).slice(0,10),['A','Model A','3','18','200','7','90%','1.260','2026-01-01','v1']);
 await page.locator('#oqcStandardSearch').fill('MODEL b');
 assert.equal(await register.count(),2);
 assert.match(await register.nth(1).textContent(),/Model B/);
 await page.locator('#oqcStandardSearch').clear();
 await page.locator('#oqcStandardFilter').selectOption('future');
 assert.equal(await register.count(),2);
 await register.nth(1).getByRole('button',{name:'Xem / sửa'}).click();
 assert.equal(await page.locator('#oqcCapaEffective').inputValue(),'2099-01-01');
 assert.equal(await page.locator('#oqcCapaSteps input').first().inputValue(),'Future');
 await page.locator('#oqcStandardFilter').selectOption('all');
 await page.locator('#oqcStandardSort').selectOption('3');
 assert.match(await register.nth(1).textContent(),/v3/);
 await page.locator('#oqcStandardExport').click();
 assert.deepEqual(await page.evaluate(()=>window.exportedStandards.map(s=>[s.name,s.rows.length])),[['Đang hiệu lực',3],['Tất cả phiên bản',4]]);
 if(process.argv.includes('--standards-only')){
   await page.setViewportSize({width:390,height:844});
   assert.equal(await page.locator('#oqcStandardRows').evaluate(el=>el.scrollWidth>el.clientWidth),true);
   assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
   assert.deepEqual(errors,[]);
   console.log('PASS OQC standards: active and future versions, model search, sorting, exact-version editor, full Excel export and mobile layout.');
   return;
 }
 await page.locator('#oqcCapaEffective').fill('2026-01-01');
 await page.locator('#oqcCapaModel').selectOption('A');
 await page.waitForFunction(()=>document.getElementById('oqcDaily').textContent.includes('1.260'));
 for(const id of ['oqcPlanningHours','oqcTargetEfficiency','oqcCapaSave']){const r=await page.locator('#'+id).boundingBox();assert.ok(r.y>=0&&r.y+r.height<=768,id+' below desktop viewport');}assert.equal(await page.locator('#oqcCapaHistory').evaluate(e=>e.closest('details').open),false);assert.equal(await page.locator('#oqcCapaDialog > .head').count(),0);await page.locator('#oqcPlanningHours').fill('6,5');await page.locator('#oqcTargetEfficiency').fill('80');assert.equal(await page.locator('#oqcDaily').textContent(),'1.040');assert.equal(await page.locator('dialog[open]').count(),0);await page.screenshot({path:'.review/oqc-workspace-capa-1366.png',fullPage:true});await page.locator('#oqcDashboardHome').click();console.log('PASS Chromium 1366x768 CAPA: inputs and Save visible, formula follows custom 6.5h/80%, no popup, collapsed history');
 for(const [code,qty,hours]of [['A',630,3.5],['A',630,3.5],['B',360,2]]){
  const before=await page.evaluate(()=>sb.tables.oqc_daily_inspection.length);await page.locator('#oqcNewReport').click();
  if(before===0){assert.equal(await page.locator('#defects .oqc-priority-controls,#oqcSaveDefectOrder').count(),0);assert.equal(await page.locator('#inspectionLot').isVisible(),false);for(const id of ['date','shift','code','inspectionTask','inspectorCode','oqcInspectionHours','total','ng','ok','save']){const r=await page.locator('#'+id).boundingBox();assert.ok(r.y>=0&&r.y+r.height<=768,id+' outside 1366x768');}assert.equal(await page.locator('dialog[open]').count(),0);assert.ok(await page.evaluate(()=>document.documentElement.scrollHeight<=innerHeight+1));await page.evaluate(()=>{window.savedCatalog=[...catalog];for(let i=0;i<100;i++)catalog.push({code:'QA'+i,label:'Fault '+i,defect_group:i%2?'NG ngoại quan':'NG kích thước'});renderDefects();});assert.equal(await page.locator('#defects .defect').count(),102);assert.ok(await page.locator('.oqc-defects-layout').evaluate(e=>[e,...e.querySelectorAll('.oqc-defect-group')].some(n=>n.scrollHeight>n.clientHeight))); assert.ok(await page.evaluate(()=>document.documentElement.scrollHeight<=innerHeight+1));await page.screenshot({path:'.review/oqc-workspace-report-1366.png',fullPage:true});await page.evaluate(()=>{catalog=window.savedCatalog;renderDefects();});console.log('PASS Chromium 1366x768 report: all main inputs and Save visible without page scrolling; 102 faults scroll separately');}
  await page.locator('#code').selectOption(code);await page.locator('#inspectorCode').selectOption('QC01');await page.locator('#total').fill(String(qty));
  for(const input of await page.locator('#defects .defect').all())await input.fill('2');
  await page.locator('#oqcInspectionHours').fill(String(hours).replace('.',','));
  if(before===0){await page.locator('#oqcReportPhotos').setInputFiles({name:'fault.png',mimeType:'image/png',buffer:Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jvhoAAAAASUVORK5CYII=','base64')});}
  if(before===0)await page.waitForFunction(()=>document.querySelector('#oqcReportPhotoList img')?.src.startsWith('data:image/'));await page.locator('#save').click();await page.waitForFunction(n=>sb.tables.oqc_daily_inspection.length===n,before+1);
  await page.waitForFunction(()=>document.getElementById('oqcReportDialog').classList.contains('hidden'));
 }
 await page.waitForFunction(()=>OqcDashboard.getSnapshot()?.records.length===3);
 assert.deepEqual(await page.evaluate(()=>{const s=OqcDashboardMath.summary(OqcDashboard.getSnapshot().records,OqcDashboard.getSnapshot().plans);return [s.checked,s.ng,s.hours,s.people,Math.round(s.efficiency)];}),[1620,12,9,1,90]);
 await page.screenshot({path:'.review/oqc-dashboard-results.png',fullPage:true});console.log('PASS Chromium report workflow: three submissions, correct calculated NG/unique person and allocated hours, 90% efficiency');
 await page.locator('#modelSummary button').first().click();await page.locator('#oqcModelRecords button').last().click();
 assert.match(await page.locator('#oqcRecordBody').textContent(),/Worker One/);assert.equal(await page.locator('#oqcRecordBody img').count(),1);await page.locator('#oqcRecordBody img').click();await page.locator('.qc-zoom-viewer').getByRole('button',{name:'Phóng to +',exact:true}).click();await page.locator('.qc-zoom-viewer').getByRole('button',{name:'Đóng ×',exact:true}).click();await page.locator('#oqcRecordClose').click();await page.locator('#oqcModelClose').click();
 await page.locator('#period').selectOption('week');await page.waitForFunction(()=>OqcDashboard.getSnapshot()?.from===document.getElementById('from').value&&document.getElementById('period').value==='week');
 console.log('PASS Chromium model detail and weekly filters use the current range');
 await page.setViewportSize({width:390,height:844});
 for(const button of await page.locator('#oqcHeaderActions > *').all()){const box=await button.boundingBox();assert.ok(box.x>=0&&box.x+box.width<=390&&box.height>=34);}assert.equal(await page.locator('#oqcHeaderActions > *').count(),5);console.log('PASS Chromium mobile: active header actions wrap within viewport');await page.screenshot({path:'.review/oqc-dashboard-mobile.png',fullPage:true});
 assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),'Dashboard has horizontal overflow');
 await page.locator('#oqcNewReport').click();await page.screenshot({path:'.review/oqc-dashboard-report-mobile.png',fullPage:true});
 assert.ok(await page.locator('#oqcReportDialog').evaluate(e=>e.getBoundingClientRect().width<=innerWidth));
 await page.locator('#oqcDashboardHome').click();await page.locator('#oqcOpenCapa').click();await page.locator('#oqcCapaModel').selectOption('A');await page.screenshot({path:'.review/oqc-dashboard-capa-mobile.png',fullPage:true});
 assert.ok(await page.locator('#oqcCapaDialog').evaluate(e=>e.getBoundingClientRect().width<=innerWidth));assert.deepEqual(errors,[]);
 console.log('PASS Chromium mobile: dashboard/form/CAPA fit viewport, tables scroll; no page errors (mock APIs)');
 await page.locator('#oqcDashboardHome').click();for(const [scope,label]of [['POST_PAINTING','Kiểm tra sau Sơn'],['POST_OUTSOURCED_MACHINING','Kiểm tra sau Gia Công ngoài']]){await page.locator('#oqcNewReport').click();await page.locator('#code').selectOption('B');await page.locator('#inspectorCode').selectOption('QC01');await page.locator('#inspectionScope').selectOption(scope);await page.locator('#total').fill('50');for(const input of await page.locator('#defects .defect').all())await input.fill('1');await page.locator('#oqcInspectionHours').fill('0,5');await page.locator('#save').click();await page.waitForFunction(()=>document.getElementById('oqcReportDialog').classList.contains('hidden'));await page.locator('#oqcDashboardScope').selectOption(scope);await page.waitForFunction(s=>OqcDashboard.getSnapshot()?.scope===s&&OqcDashboard.getSnapshot()?.records.length===1,scope);assert.equal(await page.evaluate(()=>OqcDashboard.getSnapshot().plans.length),0);await page.locator('#rows [data-record-id] td').first().click();await page.waitForFunction(l=>document.getElementById('oqcRecordBody').textContent.includes(l),label);await page.locator('#oqcRecordClose').click();}await page.locator('#oqcDashboardScope').selectOption('FULL_POST_MACHINING');await page.waitForFunction(()=>OqcDashboard.getSnapshot()?.scope==='FULL_POST_MACHINING'&&OqcDashboard.getSnapshot()?.records.length===3);assert.deepEqual(errors,[]);console.log('PASS Chromium three scopes: exact native selection, save, filter and report detail; no cross-scope plans');
 await page.goto('https://mes.test/khsx-tuan.html?cd=OQC');await page.waitForFunction(()=>document.getElementById('panelCd').classList.contains('active'),null,{timeout:5000}).catch(async e=>{throw Error(JSON.stringify({errors,state:await page.evaluate(()=>({active:document.querySelector('.tab-btn.active')?.textContent,summary:document.getElementById('qc-week-staff-summary')?.textContent,msg:document.getElementById('msg')?.textContent}))}));});assert.equal(await page.locator('#panelDuc').evaluate(e=>e.classList.contains('active')),false);assert.equal(await page.locator('.tab-btn.active').textContent(),'OQC');assert.equal(await page.locator('#qc-week-staff-summary,[id^=qc-staff-],[id^=qc-hours-],[id^=qc-draft-]').count(),0);assert.deepEqual(errors,[]);console.log('PASS Chromium existing weekly plan opens OQC quantity-only panel');await context.close();
}finally{await browser.close();}})().catch(e=>{console.error(e.stack||e);process.exitCode=1;});
