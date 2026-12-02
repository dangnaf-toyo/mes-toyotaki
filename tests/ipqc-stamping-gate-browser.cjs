const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { chromium } = require(process.env.MES_PLAYWRIGHT_PATH || "playwright");

const fixture = fs.readFileSync("tests/qc-session-ui.cjs", "utf8");
const backend = fixture.slice(fixture.indexOf("const job="), fixture.indexOf("function page("));
const labels = ["Dập lẹm", "Dập vênh", "Dập nứt", "Dập lõm", "Dập không hết vết"];
const jobs = [
  ["Dập Ghế", null, "doi_khuon", "OK"],
  ["Dập KFM", null, "dinh_ky", "NG"],
  ["Cắt gate 8001", null, "sau_su_co", "CANH_BAO"],
  ["Cắt gate 8002", null, "sau_thay_doi", "OK"],
  ["PRESS-03", "Máy dập", "dinh_ky", "OK"],
  ["GATE-03", "Cắt gate", "dinh_ky", "OK"],
  ["DC 8", "Đúc nhôm", "dinh_ky", null],
];

(async () => {
  const browser = await chromium.launch({ channel: "chrome", headless: true });
  try {
    fs.mkdirSync(".review", { recursive: true });
    const context = await browser.newContext({ viewport: { width: 1366, height: 1000 } });
    await context.addInitScript({ content: backend + `
      window.sb = database({ role: 'qc_manager' });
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
      if (url.hostname !== "mes.test" || ["/shared/supabase-client.js", "/shared/navbar.js"].includes(url.pathname))
        return route.fulfill({ body: "", contentType: "application/javascript" });
      const file = path.resolve("." + decodeURIComponent(url.pathname));
      if (!file.startsWith(process.cwd() + path.sep) || !fs.existsSync(file)) return route.fulfill({ status: 404 });
      return route.fulfill({ path: file });
    });
    const page = await context.newPage();
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await page.goto("https://mes.test/ipqc.html");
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
      assert.equal(await visual.getByRole("button", { name: "Đạt", exact: true }).first().isDisabled(), true);
      assert.equal(await condition.getByRole("button").count(), 2);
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
            { muc: "Điều kiện máy", dat: true }];
          await MesIpqcSession.persist();
          await openCheck(state.current.id_checkpoint);
        });
        assert.deepEqual(await visual.locator(".cl-text").allTextContents(), labels);
        assert.equal(await visual.locator(".sel-ok,.sel-bad").count(), 0);
        assert.equal(await condition.locator(".sel-ok").count(), 1);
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
      await condition.getByRole("button", { name: "Đạt", exact: true }).click();
      if (i === 1 || i === 2) await page.locator("#toast.show").waitFor({ state: "hidden" });
      if (i === 1) await page.locator("#scr-check").screenshot({ path: ".review/ipqc-stamping-gate-desktop.png" });
      if (i === 2) {
        await page.setViewportSize({ width: 390, height: 844 });
        assert.ok(await page.locator("body").evaluate(el => el.scrollWidth <= innerWidth));
        await page.locator("#scr-check").screenshot({ path: ".review/ipqc-stamping-gate-mobile.png" });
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
      assert.deepEqual(submission.p_checklist.map(a => a.muc), [...labels.map(l => "Ngoại quan — " + l), "Điều kiện máy"]);
      saved.push({ ...submission, id, machine });
    }
    assert.equal(await page.evaluate(() => sb.calls.filter(c => c.name === "ipqc_do_du_lieu").length), 0);
    await page.getByText("DC 8", { exact: true }).click();
    await page.locator("#ck-btk [data-header]").waitFor();
    assert.equal(await page.locator('#ck-checklist [data-check-group="Kích thước"]').count(), 1);
    assert.match(await page.locator("#ck-btk").textContent(), /bảng tuần kiểm A/);
    assert.equal(await page.locator("#ck-btk [data-header]").isDisabled(), true);
    await page.locator("#ipqc-session-start").click();
    await page.locator("#ck-btk [data-header]").fill("DC-A");
    const reading = page.locator("#ck-btk input[data-v]").first();
    await reading.fill("10");
    assert.equal(await reading.locator("xpath=ancestor::td").getAttribute("data-result"), "ok");

    await page.evaluate(() => {
      const reopen = { ...state.current, id_checkpoint: "LATE-DC" };
      const visual = { ...state.current, id_checkpoint: "NEXT-VISUAL", ma_may: "Cắt gate 8001" };
      sb.tables.duc_ipqc_checkpoint.push(reopen, visual);
      state.queue.push(reopen, visual);
      window.waitForMeasurements = true;
      window.pendingOpen = openCheck("LATE-DC");
    });
    await page.waitForFunction(() => !!window.releaseMeasurements);
    await page.evaluate(async () => {
      await openCheck("NEXT-VISUAL");
      window.releaseMeasurements();
      await window.pendingOpen;
    });
    assert.equal(await page.locator("#ck-btk").isVisible(), false);
    assert.deepEqual(await visual.locator(".cl-text").allTextContents(), labels);

    await page.goto("https://mes.test/qc-manager.html");
    await page.evaluate((sample) => {
      const current = { ...sb.tables.duc_ipqc_checkpoint[0], id_checkpoint: sample.id, ma_may: sample.machine,
        trang_thai: "da_kiem", ket_qua: sample.p_ket_qua, checklist: sample.p_checklist, anh_bang_chung_urls: sample.p_anh_urls };
      const previous = { ...current, id_checkpoint: "OLD", checklist: [{ muc: "Ngoại quan — Cào xước; dính nhôm", dat: true }] };
      sb.tables.duc_ipqc_checkpoint = [current, previous];
      document.getElementById("done-tbody").innerHTML = [current, previous].map(doneRowHtml).join("");
    }, saved[1]);
    await page.locator("#done-tbody [data-qc-check]").first().click();
    const detail = page.locator("dialog[open]");
    for (const label of labels) await detail.getByText("Ngoại quan — " + label, { exact: true }).waitFor();
    assert.match(await detail.getByText("Ngoại quan — Dập vênh", { exact: true }).locator("..").textContent(), /Không đạt/);
    assert.equal(await detail.locator("[data-qc-photo]").count(), 1);
    assert.equal(await detail.locator(".btk-grid-scroll").count(), 0);
    await detail.getByRole("button", { name: "Đóng", exact: true }).click();
    await page.locator("#done-tbody [data-qc-check]").last().click();
    await detail.getByText("Ngoại quan — Cào xước; dính nhôm", { exact: true }).waitFor();
    assert.equal(await detail.getByText("Ngoại quan — Dập vênh", { exact: true }).count(), 0);
    assert.deepEqual(errors, []);
    console.log("PASS stamping/gate Chrome desktop and mobile: machine catalog and code fallback, 4 check types, OK/NG/warning, old drafts, DC A/CVT and saved QC Manager checklist");
  } finally {
    await browser.close();
  }
})().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
