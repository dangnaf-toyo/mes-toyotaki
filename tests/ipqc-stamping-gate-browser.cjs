const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { chromium } = require(process.env.MES_PLAYWRIGHT_PATH || "playwright");

const { backend } = require("./qc-session-ui.cjs");
const staging = process.env.MES_IPQC_STAGING_BROWSER === "1";
const site = new URL(staging ? "https://mes-toyotaki.dangnaf.workers.dev" : "https://mes.test");
const labels = ["Dập lẹm", "Dập vênh", "Dập nứt", "Dập lõm", "Dập không hết vết"];
const jobs = [
  [staging ? "Dập Ghế" : "Dập ghế", staging ? null : "Dập 50Ton", "doi_khuon", "OK"],
  ["Dập KFM", staging ? null : "Dập 50Ton", "dinh_ky", "NG"],
  ["Cắt gate 8001", staging ? null : "Phay CNC", "sau_su_co", "CANH_BAO"],
  ["Cắt gate 8002", staging ? null : "Phay CNC", "sau_thay_doi", "OK"],
  ["PRESS-03", "Máy dập", "dinh_ky", "OK"],
  ["GATE-03", "Cắt gate", "dinh_ky", "OK"],
  ["Dập bổ sung", null, "dinh_ky", "OK"],
  ["DC 8", staging ? "Đúc nhôm" : "Toshiba DC350J", "dinh_ky", null],
];

(async () => {
  const browser = await chromium.launch({ channel: "chrome", headless: true });
  try {
    fs.mkdirSync(".review", { recursive: true });
    const context = await browser.newContext({ viewport: { width: 1366, height: 1000 } });
    await context.addInitScript({ content: backend + `
      window.sb = database({ role: 'qc_manager' });
      if (location.pathname.startsWith('/ipqc-approval')) {
        sb.tables.duc_ipqc_checkpoint = JSON.parse(sessionStorage.getItem('approval-fixture') || '[]');
      }
      window.tableReads = [];
      const from = sb.from.bind(sb);
      sb.from = table => {
        tableReads.push(table);
        return from(table);
      };
      window.sbTaiHet = async makeQuery => makeQuery();
      window.MesAuth = { getSession: async () => ({ user: { id: 'u1' } }),
        requireAuth: async () => ({ user: { id: 'u1' } }), getCurrentUserIdentity: async () => 'QC01' };
      window.MesNav = { setTitle() {} };
      const rpc = sb.rpc.bind(sb);
      sb.rpc = async (name, args) => {
        if (name === 'duc_ipqc_hang_doi') return { data: {} };
        if (name === 'ipqc_do_du_lieu') {
          sb.calls.push({ name, args });
          if (window.waitForMeasurements) await new Promise(resolve => window.releaseMeasurements = resolve);
          return { data: { btk: { id: 1, phien_ban: 'A' },
            muc: [{ muc_no: 1, kieu: 'so', hang_muc: 'Đường kính', danh_nghia: 10, dung_sai_tren: .2, dung_sai_duoi: .2 }] } };
        }
        return rpc(name, args);
      };
    ` });
    await context.route("**/*", (route) => {
      const url = new URL(route.request().url());
      if (url.origin !== site.origin || ["/shared/supabase-client.js", "/shared/navbar.js"].includes(url.pathname))
        return route.fulfill({ body: "", contentType: "application/javascript" });
      if (route.request().method() !== "GET") return route.abort();
      if (staging) return route.continue();
      const file = path.resolve("." + decodeURIComponent(url.pathname));
      if (!file.startsWith(process.cwd() + path.sep) || !fs.existsSync(file)) return route.fulfill({ status: 404 });
      return route.fulfill({ path: file });
    });
    const page = await context.newPage();
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await page.goto(new URL(staging ? "/ipqc" : "/ipqc.html", site).href);
    await page.evaluate((jobs) => {
      sb.tables.master_machines = jobs.map(([ma_may, loai_may]) => ({ ma_may, loai_may }));
      const original = sb.tables.duc_ipqc_checkpoint[0];
      sb.tables.duc_ipqc_checkpoint = jobs.map(([ma_may, , loai_kiem], i) => ({
        ...original, id_checkpoint: "VIS-" + i, id_dong: "JOB-" + i, ma_may, loai_kiem, phut_da_troi: 20, ds_su_co: [],
      }));
      sb.tables.duc_ca_hien_tai = jobs.map(([ma_may], i) => ({ ...sb.tables.duc_ca_hien_tai[0], id_dong: "JOB-" + i, ma_may }));
      state.queue = [...sb.tables.duc_ipqc_checkpoint];
      renderQueue();
    }, jobs);

    const visual = page.locator('#ck-checklist [data-check-group="Ngoại quan"]');
    const condition = page.locator('#ck-checklist [data-check-group="Điều kiện máy"]');
    const evidence = await page.evaluate(() => {
      const canvas = document.createElement("canvas");
      canvas.width = canvas.height = 120;
      const drawing = canvas.getContext("2d");
      drawing.fillStyle = "#dce3ec";
      drawing.fillRect(0, 0, 120, 120);
      drawing.fillStyle = "#334155";
      drawing.font = "20px sans-serif";
      drawing.fillText("QA", 45, 65);
      return canvas.toDataURL("image/png").split(",")[1];
    });
    const saved = [];
    for (const [i, [machine, , , result]] of jobs.entries()) {
      if (result === null) break;
      const id = "VIS-" + i;
      await page.getByText(machine, { exact: true }).click();
      assert.deepEqual(await visual.locator(".cl-text").allTextContents(), labels);
      assert.equal(await page.locator('#ck-checklist [data-check-group="Kích thước"]').count(), 0);
      assert.equal(await page.locator("#ck-btk").isVisible(), false);
      assert.equal(await page.locator("#ck-pdf-btn").isVisible(), false);
      assert.equal(await page.locator("#ck-dk-xn").isVisible(), false);
      assert.equal(await visual.getByRole("button", { name: "Đạt", exact: true }).first().isDisabled(), true);
      assert.equal(await condition.count(), 0);
      assert.equal(await page.getByText("Toàn bộ chữ màu đen", { exact: true }).count(), 0);
      await page.locator("#ipqc-session-start").click();
      await visual.getByRole("button", { name: "Đạt", exact: true }).first().waitFor();
      await page.locator("#ck-ghi-chu").fill("Ghi chú kiểm thử");
      assert.equal(await page.locator("#ck-photo-btn").isVisible(), true);
      assert.equal(await page.locator("#ck-album-btn").isVisible(), true);
      await page.locator("#ck-album-input").setInputFiles({
        name: "evidence.png", mimeType: "image/png", buffer: Buffer.from(evidence, "base64"),
      });
      await page.locator("#ck-photo-grid img").waitFor();
      const started = await page.evaluate(() => state.checkStartedAt);
      assert.ok(started > 0);

      if (i === 0) {
        // An open session may have a draft saved by the preceding form.
        await page.evaluate(async () => {
          state.checklistAnswers = [{ muc: "Kích thước (theo bảng tuần kiểm)", dat: true },
            { muc: "Ngoại quan — Cào xước; dính nhôm", dat: false },
            { code: "machine_condition", muc: "Điều kiện máy", dat: false }];
          await MesIpqcSession.persist();
          await openCheck(state.current.id_checkpoint);
        });
        assert.deepEqual(await visual.locator(".cl-text").allTextContents(), labels);
        assert.equal(await visual.locator(".sel-ok,.sel-bad").count(), 0);
        assert.equal(await condition.count(), 0);
        assert.equal(await page.locator("#ck-ghi-chu").inputValue(), "Ghi chú kiểm thử");
        assert.equal(await page.locator("#ck-photo-grid img").count(), 1);
        assert.equal(await page.evaluate(() => state.checkStartedAt), started);
        await page.evaluate(() => submitCheck("OK"));
        assert.equal(await page.evaluate(() => sb.calls.some(c => c.name === "duc_submit_ipqc_session")), false);
      }
      for (const [j, row] of (await visual.locator(".cl-item").all()).entries()) {
        const fail = result !== "OK" && j === 1;
        await row.getByRole("button", { name: fail ? "Không đạt" : "Đạt", exact: true }).click();
        assert.equal(await row.locator(fail ? ".sel-bad" : ".sel-ok").count(), 1);
      }
      if (i === 0 || i === 1) await page.locator("#toast").waitFor({ state: "hidden" });
      if (i === 0) {
        await page.evaluate(() => scrollTo(0, 0));
        await page.screenshot({ path: ".review/ipqc-stamping-gate-visual-only-desktop.png", fullPage: true });
      }
      if (i === 1) {
        await page.setViewportSize({ width: 390, height: 844 });
        assert.ok(await page.locator("body").evaluate(el => el.scrollWidth <= innerWidth));
        await page.evaluate(() => scrollTo(0, 0));
        await page.screenshot({ path: ".review/ipqc-stamping-gate-visual-only-mobile.png", fullPage: true });
        await page.setViewportSize({ width: 1366, height: 1000 });
      }
      if (result === "OK") await page.locator("#ipqc-casting-finish").click();
      else if (result === "NG") await page.locator('.btn-result.ng').click();
      else await page.locator("#ipqcWarningButton").click();
      await page.waitForFunction((id) => sb.tables.duc_ipqc_inspection_session.some(s => s.checkpoint_id === id && s.completed_at), id);
      await page.locator("#scr-queue.active").waitFor();
      const submission = await page.evaluate((id) => sb.calls.find(c => c.name === "duc_submit_ipqc_session" &&
        c.args.p_id_checkpoint === id)?.args, id);
      assert.equal(submission.p_ket_qua, result);
      assert.equal("p_do" in submission, false);
      assert.ok(submission.p_thoi_gian_kiem_giay >= 0);
      assert.equal(submission.p_anh_urls.length, 1);
      assert.deepEqual(submission.p_checklist.map(a => a.muc), labels.map(l => "Ngoại quan — " + l));
      assert.ok(submission.p_checklist.every(a => a.scope === "dap_cat_gate_ngoai_quan"));
      saved.push({ ...submission, id, machine });
    }
    assert.equal(await page.evaluate(() => sb.calls.filter(c => c.name === "ipqc_do_du_lieu").length), 0);
    assert.deepEqual(await page.evaluate(() => tableReads.filter(t => ["duc_ipqc_tieuchuan", "duc_dk_xac_nhan"].includes(t))), []);
    await page.getByText("DC 8", { exact: true }).click();
    await page.locator("#ck-btk [data-header]").waitFor();
    assert.equal(await page.locator('#ck-checklist [data-check-group="Kích thước"]').count(), 1);
    assert.equal(await condition.getByRole("button").count(), 2);
    await page.locator("#ck-pdf-btn").waitFor();
    assert.match(await page.locator("#ck-btk").textContent(), /bảng tuần kiểm A/);
    assert.equal(await page.locator("#ck-btk [data-header]").isDisabled(), true);
    await page.locator("#ipqc-session-start").click();
    await page.locator("#ck-btk [data-header]").fill("DC-A");
    const reading = page.locator("#ck-btk input[data-v]").first();
    await reading.fill("10");
    assert.equal(await reading.locator("xpath=ancestor::td").getAttribute("data-result"), "ok");
    for (const button of await visual.getByRole("button", { name: "Đạt", exact: true }).all()) await button.click();
    assert.equal(await page.evaluate(() => state.checklistAnswers.find(a => a.code === "machine_condition").dat), null);
    await page.evaluate(() => finishCastingCheck());
    assert.match(await page.locator("#toast").textContent(), /Xác nhận đầy đủ/);
    assert.equal(await page.evaluate(() => sb.calls.some(c => c.name === "duc_submit_ipqc_cvt")), false);

    await page.evaluate(() => {
      const reopen = { ...state.current, id_checkpoint: "LATE-DC" };
      const visual = { ...state.current, id_checkpoint: "NEXT-VISUAL", ma_may: "Cắt gate 8001" };
      sb.tables.duc_ipqc_checkpoint.push(reopen, visual);
      state.queue.push(reopen, visual);
      window.waitForMeasurements = true;
      window.pendingOpen = openCheck("LATE-DC");
    });
    await page.waitForFunction(() => !!window.releaseMeasurements);
    await page.evaluate(async (testTakeover) => {
      if (testTakeover) {
        sb.tables.duc_ipqc_inspection_session.push({
          checkpoint_id: "NEXT-VISUAL", owner_id: "u2", started_at: new Date().toISOString(), completed_at: null,
        });
      }
      await openCheck("NEXT-VISUAL");
      window.releaseMeasurements();
      await window.pendingOpen;
    }, !staging);
    assert.equal(await page.locator("#ck-btk").isVisible(), false);
    assert.equal(await page.locator("#ck-pdf-btn").isVisible(), false);
    assert.equal(await condition.count(), 0);
    assert.deepEqual(await visual.locator(".cl-text").allTextContents(), labels);
    if (!staging) {
      assert.match(await page.locator("#ipqc-session-status").textContent(), /QC02.*kiểm thay/);
      page.once("dialog", dialog => dialog.dismiss());
      await page.locator("#ipqc-session-start").click();
      assert.equal(await page.evaluate(() => sb.calls.some(c => c.args?.p_kiem_thay)), false);
      page.once("dialog", dialog => dialog.accept());
      await page.locator("#ipqc-session-start").click();
      await page.waitForFunction(() => state.checkStartedAt != null &&
        document.getElementById("ipqc-session-status").textContent.includes("Đã kiểm thay"));
      assert.equal(await page.evaluate(() => sb.calls.filter(c =>
        c.name === "duc_ipqc_session" && c.args?.p_checkpoint === "NEXT-VISUAL" && c.args.p_kiem_thay === true).length), 1);
    }

    await page.goto(new URL(staging ? "/qc-manager" : "/qc-manager.html", site).href);
    await page.evaluate((sample) => {
      const current = { ...sb.tables.duc_ipqc_checkpoint[0], id_checkpoint: sample.id, ma_may: sample.machine,
        trang_thai: "da_kiem", ket_qua: sample.p_ket_qua, checklist: sample.p_checklist, anh_bang_chung_urls: sample.p_anh_urls };
      const previous = { ...current, id_checkpoint: "OLD", checklist: [
        { muc: "Ngoại quan — Cào xước; dính nhôm", dat: true },
        { code: "machine_condition", muc: "Điều kiện máy", dat: false },
      ] };
      sb.tables.duc_ipqc_checkpoint = [current, previous].map(row => ({
        ...row, checklist_json: row.checklist, anh_bang_chung_url: row.anh_bang_chung_urls,
      }));
      document.getElementById("done-tbody").innerHTML = sb.tables.duc_ipqc_checkpoint.map(row => doneRowHtml(mapIpqcDoneRow(row, {}))).join("");
    }, saved[1]);
    await page.locator("#done-tbody [data-qc-check]").first().click();
    const detail = page.locator("dialog[open]");
    for (const label of labels) await detail.getByText("Ngoại quan — " + label, { exact: true }).waitFor();
    assert.match(await detail.getByText("Ngoại quan — Dập vênh", { exact: true }).locator("..").textContent(), /Không đạt/);
    assert.equal(await detail.locator("[data-qc-photo]").count(), 1);
    assert.equal(await detail.getByText("Điều kiện máy", { exact: true }).count(), 0);
    assert.equal(await detail.locator(".btk-grid-scroll").count(), 0);
    assert.equal(await page.locator("#done-tbody tr").first().locator("td").nth(8).textContent(), "—");
    assert.equal(await page.evaluate(() => tableReads.includes("ipqc_do_lan")), false);
    await detail.getByRole("button", { name: "Đóng", exact: true }).click();
    await page.locator("#done-tbody [data-qc-check]").last().click();
    await detail.getByText("Ngoại quan — Cào xước; dính nhôm", { exact: true }).waitFor();
    assert.equal(await detail.getByText("Điều kiện máy", { exact: true }).count(), 2);
    assert.equal(await page.locator("#done-tbody tr").last().locator("td").nth(8).textContent(), "NG");
    assert.equal(await detail.getByText("Ngoại quan — Dập vênh", { exact: true }).count(), 0);
    await page.evaluate(warning => {
      const [current, previous] = sb.tables.duc_ipqc_checkpoint;
      const common = { ...current, ket_qua: "CANH_BAO", thoi_diem_kiem_thuc_te: new Date().toISOString() };
      sessionStorage.setItem("approval-fixture", JSON.stringify([
        { ...common, id_checkpoint: warning.id, ma_may: warning.machine, checklist_json: warning.p_checklist },
        { ...common, id_checkpoint: previous.id_checkpoint, checklist_json: previous.checklist_json },
      ]));
    }, saved.find(s => s.p_ket_qua === "CANH_BAO"));
    await page.goto(new URL(staging ? "/ipqc-approval" : "/ipqc-approval.html", site).href);
    const recentWarning = page.locator('#warningInbox tr[data-checkpoint="VIS-2"] .w-fault [title]');
    const legacyWarning = page.locator('#warningInbox tr[data-checkpoint="OLD"] .w-fault [title]');
    await recentWarning.waitFor();
    assert.match(await recentWarning.getAttribute("title"), /Dập vênh/);
    assert.doesNotMatch(await recentWarning.getAttribute("title"), /Điều kiện máy/);
    assert.match(await legacyWarning.getAttribute("title"), /Điều kiện máy: NG/);
    assert.deepEqual(errors, []);
    console.log("PASS Chrome desktop and mobile: exactly 5 stamping/gate checks, no condition/CVT/reference lookups, 4 check types, OK/NG/warning, legacy drafts/history, and DC requirements");
  } finally {
    await browser.close();
  }
})().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
