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
const screenshots = ".review/ncp-quality";
let db, accounts;

async function choose(root,group,uid) {
  const picker = root.locator('[data-picker="' + group + '"]');
  await picker.locator("summary").click();
  const input = picker.locator('input[value="' + uid + '"]');
  await input.check();
  await picker.locator("summary").click();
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
  await page.locator("#ncp-quality [data-filter]").waitFor({timeout:35000});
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
  const browser = await chromium.launch({channel:"chrome",headless:true});
  try {
    const qc = await browserPage(browser,accounts.qc);
    await qc.getByRole("button",{name:"Mở phiếu mới",exact:true}).click();
    const form = qc.locator("form[data-create]");
    await form.locator('[name="customer"]').fill("Khách hàng kiểm thử NCP");
    await form.locator('[name="source"]').selectOption("Khách hàng");
    await form.locator('[name="reference"]').fill(accounts.reference);
    await choose(form,"caseHandlers",accounts.handler.uid);
    const first = form.locator("[data-new-issue]").first();
    await first.locator('[name="title"]').fill("Bao bì thiếu nhãn");
    await choose(first,"departments","QC");
    await choose(first,"departments","Đóng gói");
    await choose(first,"related_departments","Thiết bị");
    await choose(first,"responders",accounts.responder.uid);
    const image = await qc.evaluate(() => {
      const c = document.createElement("canvas");
      c.width=110;c.height=70;
      const g=c.getContext("2d");
      g.fillStyle="#edf1f5";g.fillRect(0,0,110,70);g.fillStyle="#345";g.fillText("NCP QA",30,40);
      return c.toDataURL("image/png").split(",")[1];
    });
    await first.locator("[data-files]").setInputFiles({name:"qa.png",mimeType:"image/png",buffer:Buffer.from(image,"base64")});
    await form.getByRole("button",{name:"+ Thêm vấn đề",exact:true}).click();
    const second = form.locator("[data-new-issue]").last();
    await second.locator('[name="title"]').fill("Bavia tại mặt A");
    await second.locator('[name="code"]').fill("QA-FREE-002");
    await second.locator('[name="name"]').fill("Sản phẩm không tạo trong danh mục");
    await second.locator('[name="model"]').fill("QA-MOD-002");
    await second.locator('[name="suspect_qty"]').fill("0");
    await second.locator('[name="reference_ng_qty"]').fill("0");
    await second.locator('[name="due_on"]').fill(m.addDays(m.date(new Date()),3));
    await choose(second,"departments","Đúc");
    await choose(second,"departments","Bavia");
    await choose(second,"responders",accounts.qc.uid);
    await capture(qc,"01-mo-phieu");
    await form.getByRole("button",{name:"Lưu phiếu",exact:true}).click();
    const dialog = qc.locator("#ncp-quality-dialog[open]");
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
    assert.equal(ticket.issues[1].products[0].code,"QA-FREE-002");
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
    const filter = qc.locator("#ncp-quality [data-filter]");
    await filter.locator('[name="q"]').fill(ticket.number);
    await filter.getByRole("button",{name:"Áp dụng"}).click();
    assert.equal(await qc.locator("#ncp-quality tbody tr").count(),1);
    assert.match(await qc.locator("#ncp-quality tbody").textContent(),/1\/2/);
    await capture(qc,"03-danh-sach-tim-kiem");
    await qc.getByRole("button",{name:"Dashboard NCP",exact:true}).click();
    await qc.locator("#ncp-quality .nqm-metric").first().waitFor();
    await capture(qc,"04-dashboard-thang");
    await qc.locator("#ncp-quality .nqm-metric").filter({hasText:"Vấn đề phát sinh"}).click();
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
