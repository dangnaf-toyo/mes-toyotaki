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
const screenshots = process.env.MES_NCP_SCREENSHOTS || ".review/ncp-entry-ux";
let db, accounts;

async function choose(root,group,uid) {
  const picker = root.locator('[data-picker="' + group + '"]');
  await picker.locator("[data-open-picker]").click();
  await picker.locator('[data-pick="' + uid + '"]').click();
  assert.equal(await picker.locator(".nqm-pick-menu").isVisible(),false);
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
    await first.locator("[data-files]").setInputFiles({name:"qa.png",mimeType:"image/png",buffer:Buffer.from(image,"base64")});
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
    await firstIssue(qc).locator("dd",{hasText:"Mô tả bổ sung giữ nguyên tên lỗi lịch sử"}).waitFor();
    await qc.goto(appUrl + "&ncp_case=" + ticket.id + "&ncp_issue=" + ticket.issues[0].id);
    await firstIssue(qc).locator("dd",{hasText:"Mô tả bổ sung giữ nguyên tên lỗi lịch sử"}).waitFor();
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
    await response.locator('[data-action-group="ps_tam_thoi"] [name="content"]').first().fill("Bổ sung nhãn trước bàn giao");
    await response.getByRole("button",{name:"Lưu nháp",exact:true}).click();
    await response.locator('[name="root_occurrence"]').waitFor();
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
    await firstIssue(handler).locator('[data-work] [name="note"]').fill("Đã xác nhận đủ nhãn và hướng dẫn QC");
    await firstIssue(handler).getByRole("button",{name:"Xác nhận hoàn thành",exact:true}).click();
    await firstIssue(handler).locator("summary").first().getByText("Hoàn thành",{exact:true}).waitFor();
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
