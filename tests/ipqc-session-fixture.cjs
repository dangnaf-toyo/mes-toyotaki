// Isolated IPQC browser-state fixture; all APIs and storage are mocked.
const fs=require('node:fs'),vm=require('node:vm');
const {JSDOM}=require(process.env.MES_JSDOM_PATH||'jsdom');
const {IDBFactory}=require(process.env.MES_FAKE_IDB_PATH||'fake-indexeddb');
const read=f=>fs.readFileSync(f,'utf8');
const job={id_dong:'JOB-A',ma_may:'DC6',ma_sp:'MODEL-A',row_seq:2,ngay:'2026-10-08',ca:'Ca ngày',sp_start_time:'2026-10-08T00:00:00Z',tt_ca:50};
const checkpoint={id_checkpoint:'CP-A',id_dong:job.id_dong,ma_may:job.ma_may,ma_sp:job.ma_sp,ngay:job.ngay,ca:job.ca,loai_kiem:'doi_khuon',trang_thai:'cho_kiem',ket_qua:null,ghi_chu:'Lỗi xước'};
function database(options={}){
  const tables={duc_ipqc_inspection_session:[],duc_ca_hien_tai:[{...job}],duc_bao_cao_ca:[],duc_ipqc_checkpoint:[{...checkpoint}],duc_ipqc_tieuchuan:[{ma_sp:job.ma_sp,file_pdf_url:'https://example.invalid/spec.pdf',danh_sach_muc_kiem_json:['Only reference data']}],duc_ipqc_continue_request:[],duc_ipqc_continue_audit:[],
    master_products:[{ma_sp:job.ma_sp,ten_sp:'Model A'}],master_employees:[{ma_nv:'NV01',ten_nhan_vien:'Inspector',vai_tro:'oqc'}],user_roles:[{user_id:'u1',username:'NV01',full_name:'Inspector',role:options.role||'ipqc'}],
    quality_defect_catalog:[{code:'xuoc',label:'Xước',defect_group:'NG ngoại quan',processes:['OQC'],is_active:true,sort_order:1},{code:'khac_chuan',label:'Lỗi khác chuẩn',defect_group:'NG khác',processes:['OQC'],is_active:true,sort_order:2}],...options.tables};
  const calls=[],uploads=[],hub=options.broadcastHub||[];
  const db={tables,calls,uploads,failAfterCreate:false,
    channel(name){const listeners=[];const channel={on(type,filter,callback){listeners.push({type,filter,callback});return channel},subscribe(){hub.push({name,listeners});return channel},async send(message){for(const peer of hub)if(peer.name===name)for(const l of peer.listeners)if(l.type==='broadcast'&&l.filter.event===message.event)l.callback({payload:message.payload});return 'ok'}};return channel},
    from(table){let filters=[],range=[0,Infinity],single=false,ordering=null;
      const q={is(key,val){filters.push(row=>(row[key]??null)===val);return q},or(){return q},single(){single=true;return q},select(){return q},order(key,opts){ordering=[key,opts];return q},eq(key,val){filters.push(row=>row[key]===val);return q},gte(key,val){filters.push(row=>row[key]>=val);return q},lte(key,val){filters.push(row=>row[key]<=val);return q},contains(key,val){filters.push(row=>Array.isArray(val)?val.every(v=>row[key]?.includes(v)):Object.entries(val).every(([k,v])=>row[key]?.[k]===v));return q},in(key,val){filters.push(row=>val.includes(row[key]));return q},range(a,b){range=[a,b];return q},limit(n){range=[0,n-1];return q},maybeSingle(){single=true;return q},
        then(resolve,reject){if(table==='duc_ipqc_tieuchuan'&&options.standardError)return Promise.resolve({data:null,error:{message:'Reference offline'}}).then(resolve,reject);let rows=(tables[table]||[]).filter(row=>filters.every(filter=>filter(row)));if(ordering){const [key,opts]=ordering;rows=[...rows].sort((a,b)=>String(a[key]??'').localeCompare(String(b[key]??''))*(opts?.ascending===false?-1:1));}rows=rows.slice(range[0],range[1]===Infinity?undefined:range[1]+1);return Promise.resolve({data:single?rows[0]||null:rows,error:null}).then(resolve,reject);}
      };return q;},
    async rpc(name,args){calls.push({name,args});if(name==='duc_ipqc_session'){let row=tables.duc_ipqc_inspection_session.find(s=>s.checkpoint_id===args.p_checkpoint);if(!row&&args.p_start){row={owner_id:'u1',checkpoint_id:args.p_checkpoint,started_at:new Date().toISOString(),completed_at:null};tables.duc_ipqc_inspection_session.push(row);}return {data:{session:row||null,server_now:new Date().toISOString()},error:null};}if(name==='duc_ipqc_session_submit_time'){const row=tables.duc_ipqc_inspection_session.find(s=>s.checkpoint_id===args.p_checkpoint);if(!row)return {data:null,error:{message:'Start required'}};row.submission_at=args.p_clear?null:new Date().toISOString();return {data:{...row},error:null};}if(name==='duc_submit_ipqc_session'){const row=tables.duc_ipqc_checkpoint.find(c=>c.id_checkpoint===args.p_id_checkpoint);const active=tables.duc_ipqc_inspection_session.find(s=>s.checkpoint_id===args.p_id_checkpoint);if(active)active.completed_at=active.submission_at;Object.assign(row,{ket_qua:args.p_ket_qua,trang_thai:'da_kiem',ghi_chu:args.p_ghi_chu,anh_bang_chung_url:args.p_anh_urls,checklist_json:args.p_checklist,nguoi_kiem:args.p_nguoi_kiem,thoi_diem_kiem_thuc_te:'2026-10-08T03:00:00Z'});if(db.failAfterCheck){db.failAfterCheck=false;return {data:null,error:{message:'Response lost after saved warning'}};}return {data:{ok:true},error:null};}
      if(name==='duc_ipqc_create_continue_request'){const id=tables.duc_ipqc_continue_request.length+1;tables.duc_ipqc_continue_request.push({id,requester_id:'u1',status:'Chờ duyệt',current_step:1,created_at:'2026-10-08T03:00:00Z',...args.p_data});tables.duc_ipqc_continue_audit.push({request_id:id,action:'TẠO YÊU CẦU',detail:args.p_data});if(db.failAfterCreate){db.failAfterCreate=false;return {data:null,error:{message:'Response lost after database accepted request'}};}return {data:id,error:null};}
      return {data:name==='duc_get_ipqc_periodic_due'?[]:null,error:null};},
    storage:{from(){return {async upload(path,blob,opts){uploads.push({path,blob,opts});return {error:null}},getPublicUrl(path){return {data:{publicUrl:'https://example.invalid/evidence/'+path}}}};}}
  };return db;
}
function page(file,options={}){
  const dom=new JSDOM(read(file),{url:'https://mes-toyotaki.dangnaf.workers.dev/'+file,runScripts:'outside-only'}),w=dom.window,context=dom.getInternalVMContext(),db=database(options);
  Object.defineProperty(w,'indexedDB',{value:options.indexedDB||new IDBFactory()});w.sb=db;w.MesAuth={getSession:async()=>({user:{id:'u1',email:'unused@example.invalid'}}),requireAuth:async()=>({user:{id:'u1'}}),getCurrentUserIdentity:async()=>'NV01_Inspector'};w.MesNav={setTitle(){}};
  w.testIntervals=[];w.setInterval=fn=>w.testIntervals.push(fn);w.scrollTo=()=>{};w.HTMLElement.prototype.scrollIntoView=function(){};w.alerts=[];w.alert=s=>w.alerts.push(s);w.prompt=()=>null;w.CSS={escape:s=>String(s).replace(/[^\w-]/g,'')};
  w.HTMLDialogElement.prototype.showModal=function(){this.setAttribute('open','')};w.HTMLDialogElement.prototype.close=function(){this.removeAttribute('open');this.dispatchEvent(new w.Event('close'))};
  const add=w.addEventListener.bind(w);w.addEventListener=(event,...args)=>{if(event!=='load')add(event,...args);};
  w.sbTaiHet=async make=>make();
  const run=source=>new vm.Script(source).runInContext(context);
  for(const script of read(file).matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)){
    const src=/\bsrc="([^"]+)"/.exec(script[1]);if(src){const clean=src[1].split('?')[0];if(clean.startsWith('shared/')&&!['shared/supabase-client.js','shared/navbar.js'].includes(clean))run(read(clean));}else run(script[2]);
  }
  return {dom,w,db,run};
}
const wait=()=>new Promise(r=>setTimeout(r,25));
async function selected(p){p.run('state.queue='+JSON.stringify([checkpoint]));await p.w.openCheck(checkpoint.id_checkpoint);}
module.exports={page,wait,selected};
