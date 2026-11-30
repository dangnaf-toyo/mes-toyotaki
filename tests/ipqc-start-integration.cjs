const assert=require('assert/strict'),{IDBFactory}=require(process.env.MES_FAKE_IDB_PATH||'fake-indexeddb');
const {page,wait,selected}=require('./ipqc-session-fixture.cjs');
function profile(p){const rpc=p.db.rpc.bind(p.db);p.db.rpc=async(name,args)=>name==='ipqc_do_du_lieu'?{data:{btk:{id:1,phien_ban:'A',so_mau:1},muc:[{muc_no:1,kieu:'ok_ng',hang_muc:'Fit check',tieu_chuan:'OK'}]},error:null}:rpc(name,args);}
(async()=>{
 const p=page('ipqc.html');profile(p);await selected(p);await wait();const e=id=>p.w.document.getElementById(id);assert.ok(p.run('state.btk'));const first=e('ck-btk').querySelector('[data-ok]');assert.equal(first.disabled,true);assert.equal(e('cl-ok-0').disabled,true);assert.equal(p.run('state.checkStartedAt'),null);assert.ok(e('ipqc-session-start').closest('.session-panel').compareDocumentPosition(e('ck-btk'))&p.w.Node.DOCUMENT_POSITION_FOLLOWING);
 await p.run('MesIpqcSession.start()');assert.equal(e('ck-btk').querySelector('[data-ok]').disabled,false);assert.equal(e('cl-ok-0').disabled,true);assert.equal(e('cl-bad-0').disabled,true);e('ck-btk').querySelector('[data-ok]').click();assert.equal(p.run('state.checklistAnswers[0].dat'),true);const started=p.run('state.checkStartedAt');p.run('MesIpqcSession.syncControls()');assert.equal(e('cl-ok-0').disabled,true);assert.equal(p.run('state.checkStartedAt'),started);p.dom.window.close();console.log('PASS T133: Start above measurements, inputs locked until saved start, automatic dimension result stays locked and updates correctly');
 const factory=new IDBFactory();let release;const delayed={open(...args){const request=factory.open(...args);return new Proxy(request,{get(t,k){return Reflect.get(t,k,t);},set(t,k,value){if(k==='onsuccess')t[k]=event=>{release=()=>value(event);};else t[k]=value;return true;}});}};
 const slow=page('ipqc.html',{indexedDB:delayed});profile(slow);await selected(slow);await wait();const pending=slow.run('MesIpqcSession.start()');for(let i=0;i<20&&!release;i++)await wait();assert.ok(release);assert.ok(slow.run('state.checkStartedAt'));slow.run('MesIpqcSession.syncControls()');assert.equal(slow.w.document.querySelector('#ck-btk [data-ok]').disabled,true);release();await pending;assert.equal(slow.w.document.querySelector('#ck-btk [data-ok]').disabled,false);assert.equal(slow.w.document.getElementById('cl-ok-0').disabled,true);slow.dom.window.close();console.log('PASS T133 async overlap: synchronization during pending draft persistence restores controls after successful start, no extra session');

 const takeover=page('ipqc.html');
 try {
  profile(takeover);
  const rpc=takeover.db.rpc.bind(takeover.db);
  const requested=[];
  takeover.db.rpc=async(name,args)=>{
   if(name==='duc_ipqc_session'&&!args.p_start){
    return {data:{session:null,nguoi_khac:{ten:'QC trước',started_at:'2026-10-08T01:00:00Z'},server_now:new Date().toISOString()},error:null};
   }
   if(name==='duc_ipqc_session'&&args.p_start)requested.push(args.p_kiem_thay);
   return rpc(name,args);
  };
  await selected(takeover);
  await wait();
  const result=takeover.w.document.querySelector('#ck-btk [data-ok]');
  assert.equal(result.disabled,true);
  assert.match(takeover.w.document.querySelector('.session-panel').textContent,/QC trước đang kiểm/);
  takeover.w.confirm=()=>false;
  await takeover.run('MesIpqcSession.start()');
  assert.deepEqual(requested,[]);
  assert.equal(result.disabled,true);
  takeover.w.confirm=()=>true;
  await takeover.run('MesIpqcSession.start()');
  assert.deepEqual(requested,[true]);
  assert.equal(result.disabled,false);
 } finally {
  takeover.dom.window.close();
 }
 console.log('PASS T242: confirmation required before taking over a session; measurements unlock only after the server accepts.');
 console.log('TOTAL 3 IPQC integration groups; APIs mocked.');
})().catch(e=>{console.error(e.stack||e);process.exitCode=1;});
