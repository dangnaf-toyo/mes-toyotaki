/* Real Worker and Supabase STAGING acceptance with dedicated QA accounts. */
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { chromium } = require(process.env.MES_PLAYWRIGHT_PATH || "playwright");
const m = require("../shared/ncp-quality-metrics.js");
const profilePath = process.env.MES_NCP_QA_PROFILE;
const offline = !profilePath;
const origin = offline ? "https://mes.test" : "https://mes-toyotaki.dangnaf.workers.dev";
const stageRef = "jcjbleugnclzsghfpmvk";
const appUrl = origin + "/qc-manager?tab=ncp";
const screenshots = process.env.MES_NCP_SCREENSHOTS || ".review/ncp-standard-forms";
let samplePhoto;
let db, accounts;

async function choose(root,group,uid) {
  const picker = root.locator('[data-picker="' + group + '"]');
  await picker.locator("[data-open-picker]").click();
  await picker.locator('[data-pick="' + uid + '"]').click();
  assert.equal(await picker.locator(".nqm-pick-menu").isVisible(),false);
}
async function transfer(locator,kind,files) {
  await locator.evaluate((node,{kind,files}) => {
    const data = new DataTransfer();
    for (const {name,type,bytes} of files) data.items.add(new File([Uint8Array.from(bytes)],name,{type}));
    const event = kind === "paste" ? new ClipboardEvent("paste",{bubbles:true,cancelable:true,clipboardData:data}) :
      new DragEvent("drop",{bubbles:true,cancelable:true,dataTransfer:data});
    node.dispatchEvent(event);
  },{kind,files:files.map(f=>({name:f.name,type:f.type,bytes:[...f.buffer]}))});
}
async function browserPage(browser,account,mobile = false) {
  const context = await browser.newContext({ viewport: mobile ? { width:430,height:920 } : { width:1440,height:1000 } });
  if (offline) {
    await context.exposeBinding("ncpBridge",(_,uid,request)=>db.bridge(uid,request));
    await context.addInitScript(require("./ncp-quality-browser-fixture.cjs").browserMock,{uid:account.uid});
  } else await context.addInitScript(({ origin,stageRef,account,timestamp }) => {
    if (location.origin !== origin) return;
    localStorage.setItem("sb-" + stageRef + "-auth-token",JSON.stringify({
      ...account.session,expires_at:timestamp + account.session.expires_in,
    }));
  },{ origin,stageRef,account,timestamp:Math.floor(Date.now()/1000) });
  const page = await context.newPage();
  // The fixture accounts and test calls must never reach PROD.
  await context.route("**/*",route => {
    const url = new URL(route.request().url());
    if (offline) {
      if (url.origin!==origin || ["/shared/supabase-client.js","/shared/navbar.js"].includes(url.pathname)) {
        return route.fulfill({body:"",contentType:"application/javascript"});
      }
      if (url.pathname === "/nfe-qa.png" && samplePhoto) return route.fulfill({body:samplePhoto,contentType:"image/png"});
      const relative = url.pathname === "/qc-manager" ? "/qc-manager.html" : url.pathname;
      const file = path.resolve("." + decodeURIComponent(relative));
      if (!file.startsWith(process.cwd()+path.sep) || !fs.existsSync(file)) return route.fulfill({status:404});
      return route.fulfill({ path:file });
    }
    return url.hostname === "mes.toyotaki.vn" || url.hostname === "dangnaf-toyo.github.io" ||
      (url.hostname.endsWith(".supabase.co") && url.hostname !== stageRef + ".supabase.co") ? route.abort() : route.continue();
  });
  await page.goto(appUrl,{ waitUntil:"domcontentloaded" });
  await page.getByRole("button",{ name:"Danh sách phiếu",exact:true }).waitFor();
  await page.locator("#ncp-quality [data-search]").waitFor({timeout:35000});
  return page;
}
const capture = (page,file) => page.screenshot({path:screenshots + "/" + file + ".png",fullPage:true});
const firstIssue = page => page.locator('#ncp-quality-dialog details[id^="issue-"]').filter({hasText:"Bao bì thiếu nhãn"});
const pendingIssue = page => page.locator('#ncp-quality-dialog details[id^="issue-"]').filter({hasText:"Bavia tại mặt A"});
const openIssue = async locator => { if (await locator.getAttribute("open") === null) await locator.locator(":scope > summary").click(); };

(async () => {
  db = offline ? await require("./ncp-quality-browser-fixture.cjs").fixture() : null;
  accounts = offline ? db.accounts : JSON.parse(fs.readFileSync(profilePath,"utf8"));
  assert.equal(accounts.ref,stageRef);
  fs.mkdirSync(screenshots,{recursive:true});
  const browser = await chromium.launch(process.env.MES_CHROME ? {executablePath:process.env.MES_CHROME,headless:true} : {channel:"chrome",headless:true});
  try {
    if(process.argv.includes("--ticket-info-only")){
      assert.ok(offline,"Use isolated database fixtures for the ticket update test.");
      const {randomUUID}=require("node:crypto");
      const call = async (name,args) => {
        const result=await db.bridge(accounts.qc.uid,{kind:"rpc",name,args});
        if(result.error) throw Error(result.error.message);
        return result.data;
      };
      const id=await call("ncp_m_create",{p_request:randomUUID(),p_case:{source:"Nội bộ",reference:"Ban đầu"},
        p_issues:[{title:"Lỗi nghiệm thu",description:"Nội dung cũ",suspect_qty:3,reference_ng_qty:1}]});
      const page=await browserPage(browser,accounts.qc);
      const issues = await page.evaluate(async () => (await sb.from("ncp_m_issue").select("*")).data);
      const issue = issues.find(row => row.case_id===id);
      await call("ncp_m_work",{p_issue:issue.id,p_version:issue.version,p_action:"draft",
        p_payload:{root_occurrence:"Nguyên nhân giữ lại",actions:{ps_tam_thoi:[{row_id:randomUUID(),content:"Đối sách phải giữ"}]}}});
      await db.bridge(accounts.qc.uid,{kind:"storage",op:"upload",path:issue.id+"/occurrence--"+randomUUID()+"_cause.pdf"});
      await page.reload();
      await page.getByRole("button",{name:"Danh sách phiếu",exact:true}).click();
      await page.locator('[data-case="'+id+'"]').first().click();
      await page.getByRole("button",{name:"Cập nhật phiếu",exact:true}).click();
      const general=page.locator("[data-edit-case]");
      await general.locator("[data-case-supplement] summary").click();
      await general.locator("[name=reference]").fill("Tham chiếu đã cập nhật");
      let warned=false;
      page.on("dialog",modal => {
        if (modal.message().includes("Xóa tệp")) return modal.accept();
        warned=modal.message().includes("chưa lưu");
        return modal.dismiss();
      });
      await page.locator("#tab-btn-monitor").click();
      assert.equal(warned,true);
      assert.equal(await general.isVisible(),true);
      await general.getByRole("button",{name:"Lưu cập nhật",exact:true}).click();
      await general.getByText("Đã lưu cập nhật.",{exact:true}).waitFor();
      await page.locator("[data-ticket-heading]").getByText(/Tham chiếu đã cập nhật/).waitFor();
      const details=page.locator("#issue-"+issue.id);
      await details.getByText("Cập nhật hoặc sao chép vấn đề",{exact:true}).click();
      const row=details.locator("[data-edit-issue]");
      await row.locator("[name=description]").fill("Nội dung lỗi mới");
      await row.locator("[data-issue-extra]>summary").click();
      await row.locator("[name=suspect_qty]").fill("6");
      await row.locator("[data-ef-input]").setInputFiles({name:"loi.pdf",mimeType:"application/pdf",buffer:Buffer.from("%PDF test")});
      await row.getByRole("button",{name:"Lưu cập nhật",exact:true}).click();
      await row.getByText("Đã lưu cập nhật.",{exact:true}).waitFor();
      await details.locator("[data-issue-description]").getByText("Nội dung lỗi mới",{exact:true}).waitFor();
      await row.getByText(/loi\.pdf/).waitFor();
      await details.locator("[data-info-history]>summary").click();
      await details.locator("[data-info-history]").getByText("Thêm minh chứng lỗi",{exact:true}).waitFor();
      const values=await page.evaluate(async () => (await sb.from("ncp_m_issue").select("*")).data);
      const updated=values.find(item=>item.id===issue.id);
      assert.equal(updated.root_occurrence,"Nguyên nhân giữ lại");
      assert.equal(updated.actions.ps_tam_thoi[0].content,"Đối sách phải giữ");
      assert.equal(Number(updated.suspect_qty),6);
      const errors=await page.evaluate(async id => (await sb.from("ncp_m_event").select("*").eq("issue_id",id)).data,issue.id);
      assert.ok(errors.some(e=>e.snapshot?.ticket_changes?.description?.before==="Nội dung cũ"));
      assert.ok(errors.some(e=>e.snapshot?.ticket_changes?.reference?.after==="Tham chiếu đã cập nhật"));
      assert.equal((await call("ncp_form_evidence",{p_folder:issue.id})).length,2);
      await row.locator("[data-ef-remove]").first().click();
      assert.equal((await call("ncp_form_evidence",{p_folder:issue.id})).length,2);
      await row.getByRole("button",{name:"Lưu cập nhật",exact:true}).click();
      await details.locator("[data-info-history]").getByText("Xóa minh chứng lỗi",{exact:true}).waitFor();
      assert.equal((await call("ncp_form_evidence",{p_folder:issue.id})).length,1);
      console.log("PASS Chromium NCP: clear save, cancel unsafe navigation, existing ticket, issue changes, evidence and audit; response and other evidence preserved");
      return;
    }
    if(process.argv.includes("--countermeasures-only")){
      assert.ok(offline,"Use isolated database fixtures for the countermeasure test.");
      const {randomUUID}=require("node:crypto");
      const call = async (account,name,args) => {
        const r=await db.bridge(account.uid,{kind:"rpc",name,args});
        if(r.error)throw Error(r.error.message);
        return r.data;
      };
      const id=await call(accounts.qc,"ncp_m_create",{p_request:randomUUID(),p_case:{source:"Nội bộ"},
        p_issues:[{title:"Kiểm thử nhiều người thực hiện",responders:[accounts.responder.uid]}]});
      const open = async account => {
        const page=await browserPage(browser,account);
        await page.getByRole("button",{name:"Danh sách phiếu",exact:true}).click();
        await page.locator('[data-case="'+id+'"]').first().click();
        return page;
      };
      const writer=await open(accounts.responder);
      let response=writer.locator("[data-response]");
      await response.getByRole("button",{name:"+ Dòng đối sách",exact:true}).last().click();
      const row=response.locator("[data-action-row]").last();
      await row.locator('[name="content"]').fill("Nội dung gốc");
      await choose(row,"owners",accounts.responder.uid);
      await choose(row,"owners",accounts.handler.uid);
      await choose(row,"roles","ky_thuat");
      await row.locator("[data-ef-input]").first().setInputFiles({name:"khoi-tao.pdf",mimeType:"application/pdf",buffer:Buffer.from("%PDF")});
      await response.getByRole("button",{name:"Lưu nháp",exact:true}).click();
      await response.locator("[data-existing-action]").waitFor();
      await response.getByText(/khoi-tao\.pdf/).waitFor();
      assert.equal(await response.locator("[data-existing-action] [data-remove-action]").count(),0);
      await response.getByRole("button",{name:"Gửi duyệt",exact:true}).click();
      await response.getByRole("button",{name:"Gửi duyệt",exact:true}).waitFor({state:"detached"});
      const manager=await open(accounts.qc);
      await manager.locator("[data-work]").getByRole("button",{name:"Duyệt",exact:true}).click();
      await manager.locator("[data-response] [name='implementation']").waitFor();
      const direct=await open(accounts.handler);
      const byRole=await open(accounts.role);
      const roleRow=byRole.locator("[data-response] [data-existing-action]");
      assert.equal(await roleRow.locator("[data-ef-remove]").count(),0);
      const directRow=direct.locator("[data-response] [data-existing-action]");
      await directRow.locator('[name="implementation"]').fill("Đã nhập từ tài khoản được tag");
      await directRow.getByRole("button",{name:"Lưu dòng",exact:true}).click();
      await directRow.locator("[data-action-status]").getByText("Đã lưu").waitFor();
      await roleRow.locator('[name="implementation"]').fill("Nội dung thay đổi bị xung đột");
      await roleRow.getByRole("button",{name:"Lưu dòng",exact:true}).click();
      await byRole.locator("#ncp-quality-dialog [data-message]").getByText(/vừa được cập nhật/).waitFor();
      assert.equal(await roleRow.locator('[name="implementation"]').inputValue(),"Nội dung thay đổi bị xung đột");
      const refreshed=await open(accounts.role);
      const fresh=refreshed.locator("[data-response] [data-existing-action]");
      assert.equal(await fresh.locator('[name="implementation"]').inputValue(),"Đã nhập từ tài khoản được tag");
      await fresh.locator("[data-ef-input]").first().setInputFiles({name:"ket-qua.pdf",mimeType:"application/pdf",buffer:Buffer.from("%PDF")});
      await fresh.getByRole("button",{name:"Hoàn thành",exact:true}).click();
      await refreshed.locator("[data-action-progress]").getByText("1 / 1 đối sách hoàn thành").waitFor();
      await fresh.locator("[data-action-history] > summary").click();
      await fresh.locator("[data-action-log]").getByText(/Hoàn thành ·.*EMP003/).waitFor();
      assert.match(await fresh.locator("[data-action-log]").textContent(),/Cập nhật minh chứng/);
      console.log("PASS Chrome countermeasures: role and names, no delete, stale-write conflict, evidence, completion and history.");
      return;
    }
    const qc = await browserPage(browser,accounts.qc);
    await qc.getByRole("button",{name:"Mở phiếu mới",exact:true}).click();
    let form = qc.locator("form[data-create]");
    assert.equal(await qc.locator("#ncp-quality [data-results]").count(),0);
    if (offline) {
      await form.locator('[name="source"]').selectOption("Khách hàng");
      const row = form.locator("[data-new-issue]").first();
      const code = row.locator('[name="code"]');
      await row.locator('[name="defect"]').fill("B03");
      await code.fill("MODEL-A1");
      await code.press("Tab");
      assert.equal(await code.inputValue(),"QA-A1");
      assert.equal(await row.locator('[name="defect"]').inputValue(),"B03 Sứt mẻ");
      assert.equal(await row.locator('[name="name"]').inputValue(),"Thân máy A1");
      assert.equal(await row.locator('[name="model"]').inputValue(),"MODEL-A1");
      assert.equal(await form.locator('[name="customer"]').inputValue(),"Khách A");
      assert.equal(await form.locator('[name="customer"]').evaluate(el=>el.readOnly),true);
      await capture(qc,"02-khach-hang-tu-model");
      await row.getByRole("button",{name:"+ Sản phẩm/model",exact:true}).click();
      const alternate = row.locator("[data-product]").last().locator('[name="code"]');
      await alternate.fill("QA-B1");
      await alternate.press("Tab");
      assert.match(await form.locator("[data-customer-hint]").textContent(),/cùng một khách hàng/);
      assert.equal(await form.locator('[name="customer"]').inputValue(),"Khách A");
      assert.equal(await form.evaluate(el=>el.checkValidity()),false);
      await alternate.fill("QA-A2");
      await alternate.press("Tab");
      assert.equal(await form.evaluate(el=>el.checkValidity()),true);
      await row.locator("[data-product]").last().getByRole("button",{name:"Bỏ sản phẩm",exact:true}).click();
      await code.fill("QA-NONE");
      await code.press("Tab");
      assert.equal(await form.locator('[name="customer"]').evaluate(el=>el.readOnly),false);
      await form.locator('[name="customer"]').fill("Khách nhập tay");
      await qc.getByRole("button",{name:"Dashboard NCP",exact:true}).click();
      assert.equal(await qc.locator("form[data-create]").count(),0);
      await qc.getByRole("button",{name:"Mở phiếu mới",exact:true}).click();
      form = qc.locator("form[data-create]");
    }
    assert.equal(await form.locator('[name="customer"]').isVisible(),false);
    await form.locator('[name="source"]').selectOption("Khách hàng");
    await form.locator('[name="customer"]').fill("Khách hàng kiểm thử NCP");
    const supplements = form.locator("[data-case-supplement]");
    assert.equal(await supplements.getAttribute("open"),null);
    await supplements.locator(":scope > summary").click();
    await supplements.locator('[name="reference"]').fill(accounts.reference);
    await choose(form,"caseHandlers",accounts.handler.uid);
    await choose(form,"caseHandlers",accounts.qc.uid);
    const assigneePicker = form.locator('[data-picker="caseHandlers"]');
    const pickedPeople = assigneePicker.locator("[data-picked]");
    assert.equal(await pickedPeople.count(),2);
    const assigneeOption = assigneePicker.locator('[data-pick="' + accounts.handler.uid + '"]');
    await assigneePicker.locator("[data-open-picker]").click();
    assert.equal(await assigneeOption.count(),0);
    await assigneePicker.locator("[data-picker-search]").press("Escape");
    await assigneePicker.locator('[data-picked="' + accounts.handler.uid + '"] [data-unpick]').click();
    await assigneePicker.locator("[data-open-picker]").click();
    if (offline) await assigneePicker.locator("[data-picker-search]").fill("emp002");
    assert.equal(await assigneeOption.isVisible(),true);
    await assigneeOption.click();
    assert.equal(await pickedPeople.count(),2);
    await assigneePicker.locator("[data-open-picker]").click();
    assert.equal(await assigneeOption.count(),0);
    await capture(qc,"03-chon-nhieu-nguoi");
    await assigneePicker.locator("[data-picker-search]").press("Escape");
    const first = form.locator("[data-new-issue]").first();
    const firstExtra = form.locator("[data-extra-for]").first();
    await first.locator('[name="defect"]').fill("Lỗi khác");
    await first.locator('[name="other_title"]').fill("Bao bì thiếu nhãn");
    await choose(first,"departments","IPQC");
    await choose(first,"departments","Đóng gói");
    const departmentPicker = first.locator('[data-picker="departments"]');
    await first.getByRole("button",{name:"Bỏ chọn Đóng gói",exact:true}).click();
    await departmentPicker.locator("[data-open-picker]").click();
    assert.equal(await departmentPicker.locator('[data-pick="Đóng gói"]').isVisible(),true);
    await departmentPicker.locator("[data-picker-search]").press("Escape");
    await choose(first,"departments","Đóng gói");
    await firstExtra.locator(":scope > summary").click();
    await choose(firstExtra,"related_departments","Thiết bị");
    await firstExtra.locator("[data-assignment] > summary").click();
    await choose(firstExtra,"responders",accounts.responder.uid);
    const image = await qc.evaluate(() => {
      const c = document.createElement("canvas");
      c.width=110;c.height=70;
      const g=c.getContext("2d");
      g.fillStyle="#edf1f5";g.fillRect(0,0,110,70);g.fillStyle="#345";g.fillText("NCP QA",30,40);
      return c.toDataURL("image/png").split(",")[1];
    });
    samplePhoto = Buffer.from(image,"base64");
    const file = (name="qa.png") => ({name,type:"image/png",buffer:samplePhoto});
    const pdf = name => ({name,type:"application/pdf",buffer:Buffer.from("%PDF-1.7\n% TEST QA\n%%EOF")});
    if (offline) {
      await qc.context().grantPermissions(["clipboard-read","clipboard-write"],{origin});
      await qc.evaluate(bytes => navigator.clipboard.write([new ClipboardItem({"image/png":new Blob([Uint8Array.from(bytes)],{type:"image/png"})})]),[...samplePhoto]);
      await first.locator('[name="description"]').focus();
      await qc.keyboard.press("Control+V");
    } else await transfer(first.locator('[name="description"]'),"paste",[file()]);
    const defectFiles = first.locator('[data-form-evidence="defect"]');
    await defectFiles.locator("img").waitFor();
    assert.equal(await defectFiles.locator("img").count(),1);
    assert.equal(await defectFiles.locator("input[capture=environment]").count(),1);
    await defectFiles.locator("[data-ef-preview]").click();
    await qc.locator(".nfe-preview img").waitFor();
    await qc.locator(".nfe-preview").getByRole("button",{name:"Đóng",exact:true}).click();
    await form.getByRole("button",{name:"+ Thêm vấn đề",exact:true}).click();
    assert.equal(await first.getAttribute("open"),null);
    assert.match(await first.locator("[data-issue-preview]").textContent(),/IPQC.*Đóng gói|Đóng gói.*IPQC/);
    const second = form.locator("[data-new-issue]").last();
    const secondExtra = form.locator("[data-extra-for]").last();
    await second.locator('[name="defect"]').fill("Lỗi khác");
    await second.locator('[name="other_title"]').fill("Bavia tại mặt A");
    await second.locator('[name="code"]').fill("QA-FREE-002");
    assert.equal(await second.locator("[data-product]").count(),1);
    await second.getByRole("button",{name:"+ Sản phẩm/model",exact:true}).click();
    assert.equal(await second.locator("[data-product]").count(),2);
    await second.locator("[data-product]").last().getByRole("button",{name:"Bỏ sản phẩm",exact:true}).click();
    await second.locator("[data-product-extra] > summary").click();
    await second.locator('[name="name"]').fill("Sản phẩm không tạo trong danh mục");
    await second.locator('[name="model"]').fill("QA-MOD-002");
    await second.getByRole("button",{name:"+ Sản phẩm/model",exact:true}).click();
    await second.locator("[data-product]").last().locator('[name="code"]').fill("QA-FREE-003");
    await secondExtra.locator(":scope > summary").click();
    await secondExtra.locator('[name="suspect_qty"]').fill("0");
    await secondExtra.locator('[name="reference_ng_qty"]').fill("0");
    await second.locator('[name="due_on"]').fill(m.addDays(m.date(new Date()),3));
    await choose(second,"departments","Đúc");
    await choose(second,"departments","Bavia");
    await secondExtra.locator("[data-assignment] > summary").click();
    await choose(secondExtra,"responders",accounts.qc.uid);
    await second.getByRole("button",{name:"Sao chép",exact:true}).click();
    assert.equal(await form.locator("[data-new-issue]").count(),3);
    assert.equal(await form.locator("[data-extra-for]").last().locator('[name="suspect_qty"]').inputValue(),"0");
    await form.locator("[data-new-issue]").last().getByRole("button",{name:"Xóa dòng",exact:true}).click();
    assert.equal(await second.getAttribute("open"),null);
    await second.locator(":scope > summary").click();
    await second.getByRole("button",{name:"Thu gọn",exact:true}).click();
    assert.equal(await second.getAttribute("open"),null);
    assert.match(await second.locator("[data-issue-preview]").textContent(),/QA-MOD-002.*QA-FREE-003/);
    await supplements.locator(":scope > summary").click();
    assert.match(await supplements.locator(":scope > summary").textContent(),/2 vấn đề có bổ sung/);
    if (offline) {
      await qc.setViewportSize({width:390,height:844});
      assert.ok(await form.evaluate(el=>el.scrollWidth<=el.clientWidth));
      await capture(qc,"01-mo-phieu-mobile");
      await qc.setViewportSize({width:1440,height:1000});
    }
    await capture(qc,"01-mo-phieu");
    await form.getByRole("button",{name:"Lưu phiếu",exact:true}).click();
    const dialog = qc.locator("#ncp-quality-dialog:not([hidden])");
    await Promise.race([
      dialog.getByRole("heading",{name:/NCP-Q-/}).waitFor({timeout:35000}),
      qc.locator("#ncp-quality > [data-message]:visible").waitFor({timeout:35000}).then(async () => {
        throw new Error(await qc.locator("#ncp-quality > [data-message]").textContent());
      }),
    ]);
    const ticket = await qc.evaluate(async reference => {
      const {data,error} = await sb.from("ncp_m_case").select("id,number").eq("reference",reference).single();
      if (error) throw new Error(error.message);
      const issues = await sb.from("ncp_m_issue").select("id,ordinal,suspect_qty,products").eq("case_id",data.id).order("ordinal");
      return {...data,issues:issues.data};
    },accounts.reference);
    assert.equal(ticket.issues.length,2);
    assert.equal(ticket.issues[0].suspect_qty,null);
    assert.equal(Number(ticket.issues[1].suspect_qty),0);
    assert.deepEqual(ticket.issues[1].products.map(p=>p.code),["QA-FREE-002","QA-FREE-003"]);
    await firstIssue(qc).locator("[data-evidence] a").waitFor();
    const edit = firstIssue(qc).locator("[data-edit-issue]");
    await firstIssue(qc).getByText("Cập nhật hoặc sao chép vấn đề",{exact:true}).click();
    assert.equal(await edit.locator('[name="other_title"]').inputValue(),"Bao bì thiếu nhãn");
    await edit.locator('[name="description"]').fill("Mô tả bổ sung giữ nguyên tên lỗi lịch sử");
    await edit.getByRole("button",{name:"Lưu cập nhật"}).click();
    await firstIssue(qc).locator("p",{hasText:"Mô tả bổ sung giữ nguyên tên lỗi lịch sử"}).waitFor();
    await qc.goto(appUrl + "&ncp_case=" + ticket.id + "&ncp_issue=" + ticket.issues[0].id);
    await firstIssue(qc).locator("p",{hasText:"Mô tả bổ sung giữ nguyên tên lỗi lịch sử"}).waitFor();
    await firstIssue(qc).locator("[data-evidence] a").waitFor();
    const responder = await browserPage(browser,accounts.responder,true);
    await responder.getByRole("button",{name:/Đối sách của tôi/}).click();
    await responder.getByText("Bao bì thiếu nhãn",{exact:true}).waitFor();
    assert.equal(await responder.getByText("Bavia tại mặt A",{exact:true}).count(),0);
    await capture(responder,"05-doi-sach-cua-toi");
    await responder.getByRole("button",{name:ticket.number,exact:true}).click();
    const work = firstIssue(responder);
    assert.equal(await responder.locator("#ncp-quality-dialog").getByRole("button",{name:"Duyệt",exact:true}).count(),0);
    const response = work.locator("[data-response]");
    await response.locator('[name="root_occurrence"]').fill("Thiếu bước kiểm nhãn trong hướng dẫn đóng gói");
    await response.locator('[name="root_escape"]').fill("Chưa xác nhận nhãn trước xuất hàng");
    const group = response.locator('[data-action-group="ps_tam_thoi"]');
    assert.deepEqual(await response.locator("thead th").allTextContents(),
      ["Phân loại","Nội dung đối sách","Người thực hiện","Thời hạn","Ảnh/File","Đánh giá"]);
    assert.equal(await response.locator("[data-action-group]").count(),4);
    await group.locator('[name="content"]').first().fill("Bổ sung nhãn trước bàn giao");
    await transfer(response.locator('[name="root_occurrence"]'),"paste",[file("nguyen-nhan.png")]);
    const firstRow = group.locator("[data-action-row]").first();
    await transfer(firstRow.locator("[data-form-evidence]"),"drop",[file("doi-sach-a.png"),pdf("doi-sach-a.pdf")]);
    await group.getByRole("button",{name:"+ Dòng đối sách",exact:true}).click();
    const otherRow = group.locator("[data-action-row]").last();
    await otherRow.locator('[name="content"]').fill("Đối chiếu lô mẫu");
    await otherRow.locator("[data-ef-input]").setInputFiles({name:"doi-sach-b.pdf",mimeType:"application/pdf",buffer:pdf("doi-sach-b.pdf").buffer});
    assert.equal(await firstRow.locator(".nfe-file").count(),2);
    assert.equal(await otherRow.locator(".nfe-file").count(),1);
    await response.getByRole("button",{name:"Lưu nháp",exact:true}).click();
    await response.locator('[name="root_occurrence"]').waitFor();
    await firstRow.getByRole("link",{name:"doi-sach-a.pdf",exact:true}).waitFor();
    await otherRow.getByRole("link",{name:"doi-sach-b.pdf",exact:true}).waitFor();
    assert.equal(await firstRow.getByRole("link",{name:"doi-sach-b.pdf",exact:true}).count(),0);
    const replacePicker = responder.waitForEvent("filechooser");
    await firstRow.locator(".nfe-file").filter({hasText:"doi-sach-a.pdf"}).getByRole("button",{name:"Thay",exact:true}).click();
    await (await replacePicker).setFiles({name:"doi-sach-a-thay.pdf",mimeType:"application/pdf",buffer:pdf("doi-sach-a-thay.pdf").buffer});
    await response.getByRole("button",{name:"Lưu nháp",exact:true}).click();
    await firstRow.getByRole("link",{name:"doi-sach-a-thay.pdf",exact:true}).waitFor();
    await responder.setViewportSize({width:1440,height:1000});
    await firstRow.locator(".nfe-file img").evaluate(img=>img.decode().catch(()=>{}));
    await response.locator(".nfe-table-wrap").screenshot({path:path.join(screenshots,"02-bang-doi-sach.png")});
    await responder.setViewportSize({width:430,height:920});
    assert.ok(await response.locator(".nfe-table-wrap").evaluate(node=>node.scrollWidth>node.clientWidth));
    assert.ok(await responder.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
    await capture(responder,"02-tra-loi-doi-sach");
    await response.getByRole("button",{name:"Gửi duyệt",exact:true}).click();
    await work.locator("summary").first().getByText("Chờ duyệt",{exact:true}).waitFor();
    const openQc = async () => qc.goto(appUrl + "&ncp_case=" + ticket.id + "&ncp_issue=" + ticket.issues[0].id);
    await openQc();
    await firstIssue(qc).locator('[data-work] [name="note"]').fill("Bổ sung cách xác nhận nhãn");
    await firstIssue(qc).getByRole("button",{name:"Trả lại",exact:true}).click();
    await firstIssue(qc).locator("summary").first().getByText("Cần bổ sung",{exact:true}).waitFor();
    await responder.goto(appUrl + "&ncp_case=" + ticket.id + "&ncp_issue=" + ticket.issues[0].id);
    await response.locator('[data-action-group="ps_tam_thoi"] [name="evaluation"]').first().fill("QC đối chiếu 2 ca");
    await response.getByRole("button",{name:"Gửi duyệt",exact:true}).click();
    await work.locator("summary").first().getByText("Chờ duyệt",{exact:true}).waitFor();
    await openQc();
    await firstIssue(qc).getByRole("button",{name:"Duyệt",exact:true}).click();
    await firstIssue(qc).locator("summary").first().getByText("Đã duyệt",{exact:true}).waitFor();
    const handler = await browserPage(browser,accounts.handler);
    await handler.getByRole("button",{name:/Đối sách của tôi/}).click();
    await handler.getByRole("button",{name:ticket.number,exact:true}).first().click();
    await openIssue(firstIssue(handler));
    await firstIssue(handler).getByRole("button",{name:"Bắt đầu thực hiện",exact:true}).click();
    await firstIssue(handler).locator("summary").first().getByText("Đang thực hiện",{exact:true}).waitFor();
    const effectNote = firstIssue(handler).locator('[data-work] [name="note"]');
    await effectNote.fill("Đã xác nhận đủ nhãn và hướng dẫn QC");
    await transfer(effectNote,"paste",[file("xac-nhan.png")]);
    await firstIssue(handler).locator('[data-form-evidence="effect"] img').waitFor();
    await effectNote.locator("xpath=ancestor::section[1]").screenshot({path:path.join(screenshots,"07-xac-nhan-hieu-qua.png")});
    await firstIssue(handler).getByRole("button",{name:"Xác nhận hoàn thành",exact:true}).click();
    await firstIssue(handler).locator("summary").first().getByText("Hoàn thành",{exact:true}).waitFor();
    await firstIssue(handler).locator('[data-form-evidence="effect"] img').waitFor();
    assert.equal(await firstIssue(handler).locator('[data-form-evidence="effect"] [data-ef-remove]').count(),0);
    await openQc();
    await firstIssue(qc).locator('[data-form-evidence="effect"] img').waitFor();
    if (offline) {
      const popupPromise = qc.waitForEvent("popup");
      await qc.getByRole("button",{name:"In báo cáo",exact:true}).click();
      const report = await popupPromise;
      report.setDefaultTimeout(15000);
      await report.getByRole("heading",{name:"Xác nhận hiệu quả",exact:true}).first().waitFor();
      await report.evaluate(()=>{window.print=()=>{document.documentElement.dataset.printTest="ok";};});
      await report.getByRole("button",{name:"In báo cáo",exact:true}).click();
      await report.waitForFunction(()=>document.documentElement.dataset.printTest==="ok",null,{timeout:15000});
      await report.emulateMedia({media:"print"});
      await report.waitForFunction(()=>getComputedStyle(document.querySelector(".nfe-table")).borderCollapse==="collapse",null,{timeout:15000});
      await report.waitForFunction(()=>[...document.querySelectorAll(".nfe-file img")].some(img=>img.naturalWidth>0),null,{timeout:10000});
      assert.equal(await report.getByRole("columnheader",{name:"Ảnh/File",exact:true}).count(),2);
      assert.ok(await report.getByRole("link",{name:"doi-sach-a-thay.pdf",exact:true}).count());
      await capture(report,"08-in-bao-cao");
      await report.close();
    }
    await pendingIssue(handler).locator("summary").first().getByText("Chưa trả lời",{exact:true}).waitFor();
    await qc.goto(appUrl);
    await qc.getByRole("button",{name:"Danh sách phiếu",exact:true}).click();
    const filters = qc.locator("#ncp-quality [data-filter]");
    const query = qc.getByRole("searchbox",{name:"Tìm phiếu NCP",exact:true});
    const results = qc.locator("#ncp-quality [data-results]");
    assert.equal(await filters.isVisible(),false);
    assert.equal(await query.getAttribute("placeholder"),"Tìm số phiếu, model, ngày, tên lỗi...");
    if (offline) {
      assert.equal(await results.getByRole("row").count(),11);
      await results.getByRole("button",{name:"Trang sau"}).click();
      assert.match(await results.textContent(),/Trang 2\/3/);
      assert.equal(await results.getByRole("row").count(),11);
      await capture(qc,"04-toan-bo-phieu-phan-trang");
      assert.equal(await results.getByRole("link",{name:"NCP-OLD-025",exact:true}).count(),0);
      await query.fill("Mep HAN rong MODEL-A1 31/07/2026");
      await results.getByRole("link",{name:"NCP-OLD-025",exact:true}).waitFor();
      assert.equal(await results.getByRole("row").count(),2);
      assert.match(await results.textContent(),/Trang 1\/1/);
    }
    await query.fill("qa-mod BAVIA " + m.date(new Date()));
    await query.press("Enter");
    await results.getByRole("button",{name:ticket.number,exact:true}).waitFor();
    assert.equal(await query.evaluate(input=>document.activeElement===input),true);
    await qc.getByRole("button",{name:"Bộ lọc",exact:true}).click();
    await filters.locator('[name="sourceDetail"]').selectOption("Khách hàng");
    await filters.locator('[name="model"]').fill("QA-MOD");
    await filters.getByRole("button",{name:"Áp dụng"}).click();
    assert.equal(await filters.isVisible(),false);
    assert.equal(await qc.locator("[data-active-filters] button").count(),2);
    await qc.getByRole("button",{name:"Xóa lọc Model / mã sản phẩm: QA-MOD",exact:true}).click();
    assert.equal(await qc.locator("[data-active-filters] button").count(),1);
    await qc.getByRole("button",{name:"Xóa nội dung tìm kiếm",exact:true}).click();
    assert.equal(await query.inputValue(),"");
    await query.fill(ticket.number);
    await query.press("Enter");
    assert.equal(await qc.locator("#ncp-quality tbody tr").count(),1);
    assert.match(await qc.locator("#ncp-quality tbody").textContent(),/1\/2/);
    const mainFilters = qc.locator("[data-main-filters]");
    await mainFilters.locator('[name="source"]').selectOption("Khách hàng");
    await mainFilters.locator('[name="department"]').selectOption("Đúc");
    await mainFilters.locator('[name="answer"]').selectOption("waiting");
    assert.equal(await qc.locator("#ncp-quality tbody tr").count(),1);
    await mainFilters.locator('[name="answer"]').selectOption("answered");
    assert.equal(await qc.locator("#ncp-quality tbody tr").count(),0);
    await mainFilters.locator('[name="answer"]').selectOption("waiting");
    assert.equal(await qc.locator("#ncp-quality tbody tr").count(),1);
    await capture(qc,"03-danh-sach-tim-kiem");
    await mainFilters.locator('[name="department"]').selectOption("");
    await mainFilters.locator('[name="answer"]').selectOption("");
    await mainFilters.locator('[name="source"]').selectOption("");
    await qc.getByRole("button",{name:"Dashboard NCP",exact:true}).click();
    const kpis = qc.locator("#ncp-quality .nqm-metric:visible");
    assert.deepEqual(await kpis.locator("span").allTextContents(),
      ["Tổng phiếu","Tổng vấn đề","Chưa trả lời","Đang xử lý","Hoàn thành","Quá hạn"]);
    assert.deepEqual(await kpis.locator("b").allTextContents(),["1","2","1","0","1","0"]);
    assert.ok(await qc.locator(".nqm-department-item").count() > 0); // T431: chỉ bộ phận có phát sinh
    assert.equal(await qc.locator(".nqm-month-item").count(),6);
    assert.equal(await qc.locator("[data-dashboard-more]").getAttribute("open"),null);
    await capture(qc,"04-dashboard-thang");
    if (offline) {
      await qc.setViewportSize({width:390,height:844});
      assert.ok(await qc.locator(".nqm-dashboard-charts").evaluate(el=>el.scrollWidth<=el.clientWidth));
      await capture(qc,"04-dashboard-mobile");
      await qc.setViewportSize({width:1440,height:1000});
      const month = qc.locator("[data-report-month]");
      const originalMonth = await month.inputValue();
      await month.fill("2020-01");
      assert.equal(await qc.locator(".nqm-empty",{hasText:"Chưa có dữ liệu"}).count(),2);
      await month.fill(originalMonth);
    }
    await qc.locator("[data-dashboard-more] > summary").click();
    await qc.getByRole("button",{name:/Tỷ lệ hoàn thành/}).waitFor();
    await qc.locator("[data-dashboard-more] > summary").click();
    await kpis.filter({hasText:"Tổng vấn đề"}).click();
    await qc.getByRole("button",{name:ticket.number,exact:true}).waitFor();
    await responder.goto(origin + "/thong-bao.html");
    await responder.getByText(/Bạn được phân công trả lời nguyên nhân và đối sách/).first().waitFor({timeout:35000});
    await capture(responder,"06-chuong-thong-bao");
    if (offline) {
      assert.equal(await db.remind(),1);
      assert.equal(await db.remind(),0);
      await qc.goto(origin + "/thong-bao.html");
      await qc.getByText(/Còn 3 ngày đến hạn trả lời đối sách/).first().waitFor();
      await capture(qc,"07-nhac-han-doi-sach");
    }
    fs.writeFileSync(screenshots + "/verified-case.json",JSON.stringify(ticket));
    console.log("PASS Chrome " + (offline?"with local PostgreSQL fixture":"on STAGING") +
      ": multi-issue, quantities, attachments, assignments, drafts, return/approve, close, search, drill-down and notifications.");
  } finally {
    await browser.close();
    if (db) await db.close();
  }
})().catch(e=>{ console.error(e.message);process.exitCode=1; });
