/* Paired, deterministic viewport captures with one local NCP dataset. */
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { randomUUID } = require("node:crypto");
const { chromium } = require(process.env.MES_PLAYWRIGHT_PATH || "playwright");
const { fixture, browserMock } = require("./ncp-quality-browser-fixture.cjs");
const metrics = require("../shared/ncp-quality-metrics.js");

const root = process.cwd();
const output = path.resolve(".review/ncp-design");
const snapshot = path.resolve(process.env.MES_NCP_BEFORE_ROOT || path.join(output,"before-source"));
const origin = "https://mes.test";
const sizes = [[1366,768],[1440,900],[1920,1080],[2560,1440],[768,1024],[390,844]];
const today = metrics.date(new Date());
const overdue = metrics.addDays(today,-4);
const soon = metrics.addDays(today,2);

async function seed(db) {
  const qc = db.accounts.qc.uid;
  const responder = db.accounts.responder.uid;
  const handler = db.accounts.handler.uid;
  const users = [qc,responder,handler];
  const issue = (title,due_on) => ({
    title,due_on,description:"Thiếu tiêu chuẩn kiểm tra ở vị trí mép đúc. Phân tích mẫu của từng tổ.",
    products:[{ code:"MES-A9-B0-032-LONG",model:"ASTEMO-HOUSING-RIGHT-HAND-LONG-MODEL-032",name:"Vỏ nhôm tay phải dùng cho mô tơ" }],
    departments:["Đúc","Cắt viền","Đánh bóng Kẽm","Bảo dưỡng khuôn"],
    related_departments:["Thiết bị","Kỹ thuật","IPQC"],
  });
  const create = async (titles,assignees = users) => {
    const result = await db.bridge(qc,{kind:"rpc",name:"ncp_m_create",args:{
      p_request:randomUUID(),
      p_case:{source:"Nội bộ",customer:"Công ty TNHH Linh kiện Cơ khí Chính xác và Thiết bị Công nghiệp Toyotaki Việt Nam",
        handlers:assignees,responders:[responder]},
      p_issues:titles,
    }});
    assert.equal(result.error,null);
    const rows = await db.bridge(qc,{kind:"select",table:"ncp_m_issue",filters:[["case_id",result.data,"eq"]],
      sort:[["ordinal",true]],from:0,limit:100});
    assert.equal(rows.error,null);
    return {id:result.data,issues:rows.data};
  };
  const change = async (id,version,action,payload) => {
    const result = await db.bridge(qc,{kind:"rpc",name:"ncp_m_work",args:{
      p_issue:id,p_version:version,p_action:action,p_payload:payload,
    }});
    assert.equal(result.error,null,result.error?.message);
    return result.data;
  };
  const reply = {
    root_occurrence:"Gá lệch sau thao tác thay khuôn.",
    root_escape:"Tần suất kiểm tra mép chưa được quy định.",
    actions:{
      ps_tam_thoi:[
        {row_id:randomUUID(),content:"Cách ly và kiểm tra lại toàn bộ mẫu nghi vấn.",owners:[handler],due_on:soon,evaluation:"Theo dõi ca kế tiếp."},
        {row_id:randomUUID(),content:"Thông báo kiểm tra điều kiện máy và đặt lại dưỡng.",owners:[qc,handler],due_on:soon},
      ],
      ps_lau_dai:[{row_id:randomUUID(),content:"Cập nhật tiêu chuẩn và đào tạo lại.",owners:[responder],evaluation:"Xác nhận lỗi không tái phát."}],
    },
  };
  const closed = await create([issue("Đã xác nhận lỗi vết xước")],[qc]);
  const rich = await create([
    issue("Bavia ở mép lắp ráp — cần QC phê duyệt đối sách",soon),
    issue("Kích thước lỗ gá đã xác nhận đạt yêu cầu",soon),
    issue("Vết nứt thân vỏ — chưa trả lời và đã quá hạn",overdue),
  ]);
  await create([issue("Chưa có đối sách hoặc hạn trả lời")]);
  await change(rich.issues[0].id,1,"submit",reply);
  for (const i of [closed.issues[0],rich.issues[1]]) {
    let version = await change(i.id,1,"submit",reply);
    version = await change(i.id,version,"approve",{});
    await change(i.id,version,"close",{note:"Đã xác nhận hiệu quả."});
  }
  return rich;
}

async function makePage(browser,db,source,uid,size,large = false) {
  const context = await browser.newContext({viewport:{width:size[0],height:size[1]}});
  await context.exposeBinding("ncpBridge",async (_,actor,request)=>{
    if (large && request.table === "duc_ncp_theo_doi") {
      const start = request.from;
      return {error:null,data:Array.from({length:Math.max(0,Math.min(request.limit,2000-start))},(_,offset)=>({
        id_ncp:"NCP-VOLUME-"+String(start+offset+1).padStart(4,"0"),trang_thai:"dong",rc_trang_thai_duyet:"da_duyet",
        tien_do_tra_loi:"da_tra_loi",trang_thai_han:"hoan_thanh",ngay_tao:"2026-08-05",ma_sp:"VOL-01",
        mo_ta_loi:"Đối chiếu danh sách phân trang",
      }))};
    }
    const result = await db.bridge(actor,request);
    if (!result.error && request.table === "duc_ncp_theo_doi" && Array.isArray(result.data)) {
      const stages = {25:"dang_loc",24:"da_cach_ly",23:"cho_duyet_phe",22:"dang_sua"};
      result.data = result.data.map(row=>{
        const stage = stages[Number(row.id_ncp.slice(-3))];
        if (!stage) return row;
        return {...row,trang_thai:stage,rc_trang_thai_duyet:"nhap",tien_do_tra_loi:"chua_tra_loi",
          trang_thai_han:stage==="da_cach_ly"?"qua_han":"sap_den_han",han_tra_loi_doi_sach:stage==="da_cach_ly"?overdue:soon,
          source_department:"Gia Công",nguoi_dam_nhiem:"Nguyễn Thị Minh Trang Phòng Quản lý Chất lượng",
          nguoi_dam_nhiem_doi_sach:"Trần Nguyễn Phương Thảo Tổ Kiểm tra Gia công",
        };
      });
    }
    return result;
  });
  await context.addInitScript(browserMock,{uid});
  await context.route("**/*",route=>{
    const url = new URL(route.request().url());
    if (url.origin !== origin || ["/shared/navbar.js","/shared/supabase-client.js"].includes(url.pathname)) {
      return route.fulfill({body:"",contentType:"application/javascript"});
    }
    const file = path.resolve(source,"." + (url.pathname === "/qc-manager" ? "/qc-manager.html" : decodeURIComponent(url.pathname)));
    if (!file.startsWith(source+path.sep) || !fs.existsSync(file)) return route.fulfill({status:404});
    if (url.pathname === "/duc-dashboard.html") {
      const html = fs.readFileSync(file,"utf8").replace("document.addEventListener('DOMContentLoaded', bootstrap);","");
      return route.fulfill({body:html,contentType:"text/html; charset=utf-8"});
    }
    return route.fulfill({path:file});
  });
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror",err=>errors.push(err.message));
  return {page,context,errors};
}
const snap = (page,kind,name) => page.screenshot({path:path.join(output,kind,name+".png"),animations:"disabled"});
const noPageOverflow = page => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1);

async function captureNcp(browser,db,rich,kind,source) {
  const modern = kind === "after";
  const view = await makePage(browser,db,source,db.accounts.qc.uid,sizes[0]);
  const {page,context,errors} = view;
  try {
    for (const size of sizes) {
      const name = size.join("x");
      await page.setViewportSize({width:size[0],height:size[1]});
      await page.goto(origin+"/qc-manager?tab=ncp",{waitUntil:"domcontentloaded"});
      await page.locator("#ncp-quality .nqm-primary-metrics").waitFor();
      if (modern) {
        await page.locator("[data-overview=total]").waitFor();
        assert.equal(await noPageOverflow(page),true,"dashboard "+name);
        assert.deepEqual(await page.locator("[data-overview] b").allTextContents(),["28","6","1","1","2","2","22"]);
      }
      await snap(page,kind,name+"-dashboard");
      await page.getByRole("button",{name:"Danh sách phiếu",exact:true}).click();
      await page.locator("#ncp-quality tbody tr").first().waitFor();
      await page.locator("#ncp-quality tbody a").filter({hasText:"NCP-OLD-"}).first().waitFor();
      if (modern) {
        assert.equal(await noPageOverflow(page),true,"list "+name);
        assert.equal(await page.locator(".nqm-case-table").evaluate(node=>node.scrollWidth<=node.clientWidth+1),true,"table "+name);
        assert.equal(await page.locator(".nqm-case-table tbody tr").count(),10);
        assert.ok(await page.locator(".nqm-deadline[data-tone=red]").count());
        assert.ok(await page.locator(".nqm-progress-row progress").count());
        await page.locator(".nqm-cell-summary").getByText("Công ty TNHH Linh kiện Cơ khí Chính xác và Thiết bị Công nghiệp Toyotaki Việt Nam",{exact:true}).first().waitFor();
        if (size[0] >= 1366) {
          const rowHeights = await page.locator(".nqm-case-table tbody tr").evaluateAll(rows=>rows.map(r=>Math.round(r.getBoundingClientRect().height)));
          assert.ok(Math.max(...rowHeights)-Math.min(...rowHeights)<=2,"uniform row height "+name+": "+rowHeights);
        }
      }
      await snap(page,kind,name+"-list");
      if ([1440,390].includes(size[0])) {
        await page.getByRole("button",{name:"Mở phiếu mới",exact:true}).click();
        await page.locator("[data-create]").waitFor();
        if (modern) assert.equal(await noPageOverflow(page),true,"create "+name);
        await snap(page,kind,name+"-create");
        await page.getByRole("button",{name:"Danh sách phiếu",exact:true}).click();
        await page.locator('[data-case="'+rich.id+'"]').first().click();
        await page.locator("#ncp-quality-dialog:not([hidden]) .nfe-table").first().waitFor();
        await snap(page,kind,name+"-detail");
      }
    }
    if (modern) {
      await page.setViewportSize({width:1440,height:900});
      await page.getByRole("button",{name:"Dashboard NCP",exact:true}).click();
      await page.locator("[data-overview=overdue]").click();
      assert.equal(await page.locator(".nqm-case-table tbody tr").count(),2);
      const rows = await page.locator(".nqm-case-table tbody tr").allTextContents();
      assert.ok(rows.some(row=>row.includes("NCP-OLD-024")));
      assert.ok(await page.locator('[data-case="'+rich.id+'"]').count());
      await page.getByRole("button",{name:"Về danh sách",exact:true}).click();
      const more = page.locator(".nqm-case-table").getByText("Nguyễn Thị Minh Trang Phòng Quản lý Chất lượng",{exact:true}).first();
      await more.click();
      await page.getByText("Trần Nguyễn Phương Thảo Tổ Kiểm tra Gia công",{exact:true}).first().waitFor();
      await page.getByRole("button",{name:"Đối sách của tôi",exact:false}).click();
      await page.locator(".nqm-mine-table").waitFor();
    }
    assert.deepEqual(errors,[]);
  } finally { await context.close(); }
}

async function captureCasting(browser,db) {
  const {page,context} = await makePage(browser,db,root,db.accounts.qc.uid,sizes[0]);
  try {
    await page.goto(origin+"/duc-dashboard.html",{waitUntil:"domcontentloaded"});
    await page.evaluate(date=>{
      state.ngay = date;state.ca = "Ca ngày";state.phuongAnCa = "2 ca 12h";
      state.machines = ["DC01","DC02","DC03","DC04","DC05","DC06"];
      state.rows = [0,1,2,3].map((index)=>({
        id_dong:"DESIGN-"+index,ma_may:state.machines[index],ma_sp:"MES-A9-032-"+(index+1),
        ten_sp:"Vỏ nhôm tay phải",so_khuon:"K"+(index+1),kh_ca:1200,tt_ca:970-index*240,
        shot_dau:1100,shot:100+index*21,sl_ng:index*3,ng:index*3,cavity:2,
        open_gio_phat_sinh:index>1?new Date(Date.now()-60000*(index===2?3:45)).toISOString():null,
      }));
      renderTable();updateSummary();startClock();hideOverlay();
    },today);
    await page.locator("#table-body [data-id-dong]").first().waitFor();
    for (const size of sizes) {
      await page.setViewportSize({width:size[0],height:size[1]});
      await snap(page,"casting",size.join("x")+"-reference");
    }
  } finally {await context.close();}
}

async function verifyRoles(browser,db,rich) {
  for (const [uid,allowed] of [[db.accounts.responder.uid,true],[db.accounts.handler.uid,true],
    ["10000000-0000-0000-0000-000000000004",false]]) {
    const {page,context} = await makePage(browser,db,root,uid,sizes[1]);
    try {
      await page.goto(origin+"/qc-manager?tab=ncp&ncp_case="+rich.id+"&ncp_issue="+rich.issues[0].id);
      await page.getByRole("button",{name:"Danh sách phiếu",exact:true}).waitFor();
      if (allowed) await page.locator("#ncp-quality-dialog:not([hidden])").waitFor();
      else await page.getByText("Không tìm thấy phiếu hoặc bạn không có quyền xem.").waitFor();
      assert.equal(await page.getByRole("button",{name:"Duyệt",exact:true}).count(),0);
      assert.equal(await page.getByRole("button",{name:"Mở phiếu mới",exact:true}).isVisible(),false);
    } finally { await context.close(); }
  }
}

async function verifyVolume(browser,db) {
  const {page,context} = await makePage(browser,db,root,db.accounts.qc.uid,sizes[0],true);
  try {
    await page.goto(origin+"/qc-manager?tab=ncp",{waitUntil:"domcontentloaded"});
    await page.locator("[data-overview=total] b").getByText("2003",{exact:true}).waitFor({timeout:15000});
    await page.getByRole("button",{name:"Danh sách phiếu",exact:true}).click();
    assert.equal(await page.locator(".nqm-case-table tbody tr").count(),10);
    await page.getByRole("searchbox",{name:"Tìm phiếu NCP",exact:true}).fill("NCP-VOLUME-0001");
    await page.getByRole("link",{name:"NCP-VOLUME-0001",exact:true}).waitFor();
    assert.equal(await page.locator(".nqm-case-table tbody tr").count(),1);
  } finally { await context.close(); }
}

(async()=>{
  for (const variant of ["before","after","casting"]) fs.mkdirSync(path.join(output,variant),{recursive:true});
  const browser = await chromium.launch({channel:"chrome",headless:true});
  const db = await fixture();
  try {
    const rich = await seed(db);
    if (fs.existsSync(path.join(snapshot,"qc-manager.html"))) await captureNcp(browser,db,rich,"before",snapshot);
    await captureNcp(browser,db,rich,"after",root);
    await verifyRoles(browser,db,rich);
    await captureCasting(browser,db);
    await verifyVolume(browser,db);
    console.log("PASS 6 viewport pairs, KPI scope/drill, stable rows, deadlines, assignments, permissions, and 2,003-case search.");
  } finally { await browser.close(); await db.close(); }
})().catch(error=>{console.error(error);process.exitCode=1;});
