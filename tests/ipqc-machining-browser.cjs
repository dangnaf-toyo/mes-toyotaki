const fs = require("node:fs");
const path = require("node:path");
const assert = require("node:assert/strict");
const { chromium } = require(process.env.MES_PLAYWRIGHT_PATH || "playwright");
const { backend } = require("./ipqc-gc-fixture.cjs");

function fixture() {
  const now = new Date();
  const day = new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Ho_Chi_Minh" }).format(now);
  const stamp = (minutes) => new Date(now - minutes * 60000).toISOString();
  const gc = { id_tram:"ST", ma_may:"MC01", ma_sp:"PART", buoc:2, ca:"Ca ngày",
    due_at:stamp(32), deadline_at:stamp(-300), trang_thai:"chay",ngoai_ke_hoach:true };
  const cast = { id_checkpoint:"CAST", trang_thai:"da_kiem", ma_may:"MC01", ma_sp:"CAST-PART",
    ket_qua:"OK", nguoi_kiem:"QC Đúc", loai_kiem:"dinh_ky", thoi_diem_kiem_thuc_te:stamp(5) };
  const saved = {
    id:"GC-SAVED", ma_may:"MC01", ma_sp:"PART", ca:"Ca ngày", ngay_kiem:day, cong_doan:"2",
    ket_qua:"NG", nguoi_kiem:"QC Gia công", started_at:stamp(40), completed_at:stamp(20),
    due_at:stamp(80), ngoai_quan:"NG", pcs_ng:1, defect_codes:["GC01","GC03"], failed_dimensions:["Đường kính"], evidence:["GC-SAVED/photo.jpg"], id_lan:"R1",
  };
  const session = { ...gc, id:"GC-NEW", ngay_kiem:day, started_at:stamp(1) };
  const db = backend({tables:{
    ipqc_gc_inspection:[session],
    ipqc_gc_defect:[{code:"GC01",nhom:1,ten:"Cào xước"},{code:"GC03",nhom:1,ten:"Sứt mẻ"}],
    ipqc_gc_history:[saved,{...saved,id:"GC-LEGACY",ma_sp:"OLD",defect_codes:[],evidence:[],ngoai_quan:null,
      id_lan:null,started_at:null,due_at:null,ket_qua:"OK"}],
    duc_ipqc_checkpoint:[cast],
  }});
  const standard = db.tables.ipqc_btk[0];
  const feature = { ...db.tables.ipqc_btk_muc[0], no_hien_thi:'PIN-A', danh_nghia:0, lsl:-0.3, usl:0, co_mau:2 };
  db.tables.ipqc_btk_muc = [feature];
  db.tables.ipqc_lan_tong_hop = [{ id:"R1", cong_doan:"gia_cong", revision:"A", dat:false, ngay_kiem:day, thoi_diem:stamp(20),
    tieu_chuan:{muc:[feature]}, kq:[{muc_no:1,mau:1,gia_tri:-0.3,dat:true},{muc_no:1,mau:2,ma_cvt:"PIN-B",gia_tri:0.2,dat:false}] }];
  const rpc = db.rpc;
  let started = false;
  db.rpc = async (name,args) => {
    switch (name) {
      case "duc_ipqc_hang_doi": return {data:{}};
      case "ipqc_gc_active_account": return {data:true};
      case "ipqc_gc_queue_v2": return {data:[{...gc,...(started?{started_at:session.started_at,session_id:session.id,cua_toi:false}:{})},
        {...gc,id_tram:"WAIT",ma_may:"MC02",trang_thai:"cho_hang",due_at:null}]};
      case "ipqc_gc_preview_standard": return {data:{status:"ok",btk:standard,muc:[feature]}};
      case "ipqc_gc_ng_history": return {data:[{...saved,cong_doan:"2",points:[{no:1,label:"PIN-A",item:"Đường kính",mau:1,value:0.2}]}]};
      case "ipqc_gc_save_draft":
        if ((session.draft_version || 0) !== (args.p_version || 0)) return {error:{code:"40001",message:"Bản nháp đã thay đổi"}};
        session.draft_data = structuredClone(args.p_draft);
        return {data:session.draft_version=(session.draft_version || 0)+1};
      case "ipqc_gc_open_sessions": return {data:started?[session]:[]};
      case "ipqc_gc_start":
        db.beginArgs = args; started = true; return {data:session.id};
      case "ipqc_gc_read_draft": return {data:structuredClone(session)};
      case "ipqc_gc_session_standard": return {data:{status:"ok",btk:standard,muc:[feature]}};
      case "ipqc_gc_finish_shared": db.finished = args; started = false; return {data:"NG"};
      case "ipqc_do_du_lieu":
        return {data:{btk:standard,muc:[feature],gioi_han:[],lan:[
          {id_btk:standard.id,thoi_diem:stamp(15),ma_may:"MC01",tieu_chuan:standard,muc_tieu_chuan:[feature],
            kq:[{muc_no:1,gia_tri:-0.2,dat:true}]},
          {id_btk:2,thoi_diem:stamp(10),ma_may:"MC01",tieu_chuan:{id:2,phien_ban:"B",buoc_gia_cong:"OP 3"},
            muc_tieu_chuan:[{...feature,hang_muc:"Lỗ OP 3",danh_nghia:20,lsl:19,usl:21}],
            kq:[{muc_no:1,gia_tri:20,dat:true},{muc_no:1,gia_tri:null},{muc_no:1,gia_tri:" "},{muc_no:1}]},
        ]}};
      case "ipqc_qc_history_filters":
        return {data:{days:[day],machines:["MC01"],models:args.p_department==="gia_cong"?["PART","OLD"]:
          args.p_department==="duc"?["CAST-PART"]:["CAST-PART","PART","OLD"],inspectors:[]}};
      default: return rpc(name,args);
    }
  };
  window.sb = db;
  window.IS_PROD = false;
  window.MesAuth = {getSession:async()=>({user:{id:"u1"}}),requireAuth:async()=>({user:{id:"u1"}}),getMyRow:async()=>({role:"admin"}),getCurrentUserIdentity:async()=>"Inspector"};
  window.MesNav = {setTitle(){}};
  window.sbTaiHet = async make => await make();
  window.XLSX = {utils:{book_new:()=>({}),json_to_sheet:r=>r,book_append_sheet:(book,rows)=>book.rows=rows},
    writeFile:book=>window.exported=book.rows};
}

(async () => {
  const browser = await chromium.launch({ channel:"chrome", headless:true });
  try {
    const context = await browser.newContext({ viewport:{width:1440,height:1000} });
    await context.addInitScript({ content:backend.toString() + "\n(" + fixture.toString() + ")();" });
    await context.route("**/*", route => {
      const url = new URL(route.request().url());
      if (url.hostname !== "mes.test" || ["/shared/supabase-client.js","/shared/navbar.js"].includes(url.pathname))
        return route.fulfill({body:"",contentType:"application/javascript"});
      const file = path.resolve("." + decodeURIComponent(url.pathname));
      if (!file.startsWith(process.cwd() + path.sep) || !fs.existsSync(file)) return route.fulfill({status:404,body:""});
      return route.fulfill({body:fs.readFileSync(file),contentType:file.endsWith(".js")?"application/javascript":
        file.endsWith(".css")?"text/css":"text/html"});
    });
    const page = await context.newPage(), errors = [];
    page.on("dialog",d => d.accept());
    page.setDefaultTimeout(12000);
    page.on("pageerror", error => errors.push(error.message));
    await page.goto("https://mes.test/ipqc-gia-cong.html");
    assert.match(await page.locator("#gcActive .gc-card").first().textContent(),/MC01.*Quá hạn.*PART.*OP 2/);
    await page.getByRole("button",{name:"MC01",exact:true}).click();
    await page.locator("#gcMeasureRows").getByText("PIN-A",{exact:true}).waitFor();
    assert.equal(await page.evaluate(() => !!sb.beginArgs),false);
    assert.equal(await page.locator("#gcSessionInfo").isHidden(),true);
    assert.equal(await page.locator("[data-result]").first().isDisabled(),true);
    await page.getByRole("button",{name:"Bắt đầu kiểm tra",exact:true}).click();
    await page.locator("[data-result]").first().waitFor();
    assert.equal(await page.locator("#gcMachine").isDisabled(),true);
    assert.equal(await page.locator("#gcFinishInspection").isDisabled(),true);
    assert.equal(await page.locator("#gcShots,#gcAppearance,#gcVisualQty").count(),0);
    assert.equal(await page.locator("#gcDefects fieldset").count(),8);
    assert.equal(await page.locator("#gcDefects input:checked").count(),0);
    assert.equal(await page.locator(".gc-card progress").count(),0);
    await page.locator("[data-result]").first().fill("−0,3");
    assert.equal(await page.getByRole("button",{name:"Không tái phát",exact:true}).first().getAttribute("aria-pressed"),"false");
    assert.equal(await page.locator(".measure-ok").count(),1);
    assert.equal(await page.locator(".measure-ng").count(),0);
    await page.locator("[data-cvt]").nth(1).fill("PIN-B");
    await page.locator("[data-group=\"1\"]").getByRole("button",{name:"Không đạt",exact:true}).click();
    await page.getByLabel("Cào xước").check();
    await page.getByLabel("Sứt mẻ").check();
    await page.locator("#gcInspectionNote").fill("Kiểm tra NG trong fixture.");
    await page.locator("#gcSaveDraft").click();
    await page.waitForFunction(() => document.getElementById("gcDraftStatus").textContent==="Đã lưu nháp");
    await page.evaluate(() => {
      const server=sb.tables.ipqc_gc_inspection[0];
      server.draft_data.appearance["2"]={mark:"OK",codes:[],note:""};
      server.draft_version++;
    });
    await page.getByRole("button",{name:"Không tái phát",exact:true}).first().click();
    await page.locator("#gcSaveDraft").click();
    await page.waitForFunction(() => sb.tables.ipqc_gc_inspection[0].draft_data.recurrence["GC-SAVED:size:1"]==="khong_tai_phat");
    await page.evaluate(() => {
      const server=sb.tables.ipqc_gc_inspection[0];
      server.draft_data.appearance["1"]={mark:"OK",codes:[],note:""};
      server.draft_version++;
    });
    await page.locator('[data-group="1"] textarea').fill("Ghi chú đầu đo");
    await page.locator("#gcSaveDraft").click();
    await page.locator("#gcResolveDraft").waitFor();
    assert.equal(await page.getByLabel("Cào xước").isChecked(),true);
    await page.locator("#gcResolveDraft").click();
    await page.waitForFunction(() => sb.tables.ipqc_gc_inspection[0].draft_data.appearance["1"].note==="Ghi chú đầu đo");
    await page.getByRole("button",{name:"Về hàng đợi",exact:true}).click();
    await page.getByRole("button",{name:"MC01",exact:true}).click();
    await page.getByRole("button",{name:"Tiếp tục kiểm tra",exact:true}).click();
    await page.waitForFunction(() => document.querySelector("[data-result]")?.value==="−0,3");
    assert.match(await page.locator("#gcAssessmentStatus").textContent(),/Kết luận · NG/);
    await page.locator("#gcAlbum").setInputFiles({name:"proof.png",mimeType:"image/png",
      buffer:Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMBAAZmNSsAAAAASUVORK5CYII=","base64")});
    await page.locator("#gcFinishInspection").click();
    await page.waitForFunction(() => window.sb.finished);
    const { p_id,p_data } = await page.evaluate(() => window.sb.finished);
    assert.equal(p_id,"GC-NEW");
    assert.equal("dieu_kien_may" in p_data,false);
    assert.equal(p_data.handling,"AUTO");
    assert.deepEqual(p_data.appearance["1"].codes,["GC01","GC03"]);
    assert.equal(p_data.measurement.kq.length,1);
    assert.equal(p_data.measurement.kq[0].gia_tri,-0.3);
    assert.equal(p_data.recurrence["GC-SAVED:size:1"],"khong_tai_phat");
    assert.equal(p_data.evidence.length,1);
    assert.equal(await page.evaluate(() => sb.beginArgs.p_operation),2);
    await page.waitForFunction(() => document.getElementById("gcMessage").textContent.includes("NG"));
    assert.equal(await page.locator("#gcVisual").isHidden(),true);

    await page.goto("https://mes.test/qc-manager.html");
    await page.waitForFunction(() => document.getElementById("done-count").textContent==="3");
    assert.match(await page.locator("#qc02-machines").textContent(),/Gia công · MC01/);
    assert.match(await page.locator("#qc02-machines").textContent(),/Đúc · MC01/);
    await page.locator("#board-department").selectOption("gia_cong");
    await page.waitForFunction(() => document.getElementById("done-count").textContent==="2");
    assert.doesNotMatch(await page.locator("#done-tbody").textContent(),/CAST-PART/);
    assert.match(await page.locator("#pending-tbody").textContent(),/OP 2[\s\S]*Quá hạn/);
    assert.match(await page.locator("#qc02-defects").textContent(),/Cào xước.*Sứt mẻ/);
    assert.match(await page.locator("#qc02-defects").textContent(),/Kích thước · Đường kính/);
    assert.match(await page.locator("#pending-tbody").textContent(),/Ngoài kế hoạch/);
    await page.locator("#board-model").selectOption("PART");
    assert.equal(await page.locator("#done-count").textContent(),"1");
    assert.equal(await page.locator("#nguoi-tbody tr").count(),1);
    await page.locator("#tab-btn-tracuu").click();
    await page.locator("#fl-department").selectOption("gia_cong");
    await page.waitForFunction(() => document.getElementById("history-count").textContent==="2");
    assert.doesNotMatch(await page.locator("#fl-ma-sp").textContent(),/CAST-PART/);
    await page.locator("#history-export").click();
    assert.deepEqual(await page.evaluate(() => exported.map(r=>r["Bộ phận"])),["Gia công","Gia công"]);
    await page.locator('#history-tbody [data-qc-check="gia_cong:GC-SAVED"]').click();
    const detail = page.locator("dialog[open]");
    await detail.locator(".btk-cvt-head").first().waitFor();
    assert.deepEqual(await detail.locator(".btk-cvt-head").allTextContents(),["CVT 1","PIN-B"]);
    assert.match(await detail.locator('td[data-result="ok"]').textContent(),/-0.3OK/);
    assert.match(await detail.locator('td[data-result="ng"]').textContent(),/0.2NG/);
    assert.match(await detail.textContent(),/PCS NG ngoại quan1/);
    await detail.getByRole("button",{name:"Xem ảnh 1",exact:true}).click();
    await page.locator(".qc-zoom-viewer").getByRole("button",{name:"Phóng to +"}).waitFor();
    await page.locator(".qc-zoom-viewer").getByRole("button",{name:"Đóng ×"}).click();
    assert.doesNotMatch(await detail.textContent(),/Điều kiện máy/);
    assert.equal(await detail.getByText("Chuyển NG sang duyệt").count(),0);
    await page.goto("https://mes.test/bieu-do-chat-luong.html?tab=kiemsoat");
    const versions = page.locator('[data-l="revision"]');
    await versions.waitFor();
    assert.equal(await versions.locator("option").count(),2);
    const overview = page.locator("[data-tq]");
    assert.doesNotMatch(await overview.textContent(),/Lỗ OP 3/);
    await versions.selectOption("2");
    await overview.getByText(/Lỗ OP 3/).waitFor();
    assert.deepEqual(await overview.locator("tr").last().locator("td").nth(2).allTextContents(),["1"]);
    assert.deepEqual(errors,[]);
    console.log("PASS Chromium: preview without timing, shared draft, partial signed readings, NG appearance, recurrence, attachment zoom, department filters and SPC");
  } finally {
    await browser.close();
  }
})().catch(error => { console.error(error.stack || error); process.exitCode = 1; });
