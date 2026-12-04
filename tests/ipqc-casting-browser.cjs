const path = require("node:path"),
  fs = require("node:fs"),
  assert = require("node:assert/strict");
const { chromium } = require(process.env.MES_PLAYWRIGHT_PATH || "playwright");
(async () => {
  const dashboardHtml = fs.readFileSync('bieu-do-chat-luong.html', 'utf8');
  assert.ok(dashboardHtml.indexOf('shared/ipqc-casting-history.js') < dashboardHtml.indexOf('shared/ipqc-btk-qc.js'));
  const browser = await chromium.launch({ channel: "chrome", headless: true });
  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
    const errors = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await page.setContent(
      '<meta name="viewport" content="width=device-width,initial-scale=1"><style>body{font:15px Inter,system-ui,sans-serif;color:#0f172a}</style>' +
      '<div id="editor"></div><div id="entry"></div><div id="charts"></div>',
    );
    await page.addStyleTag({ path: path.resolve("shared/ipqc-casting.css") });
    for (const script of [
      "ipqc-spc.js",
      "ipqc-gc-math.js",
      "ipqc-gc-standard.js",
      "ipqc-casting-history.js",
      "ipqc-btk-do.js",
      "ipqc-btk-qc.js",
    ])
      await page.addScriptTag({ path: path.resolve("shared", script) });
    await page.evaluate(() => {
      const btk = { id: 1, ma_sp: "PART", phien_ban: "B", cong_doan: "duc", so_mau: 3, dang_dung: true, trang_thai: "da_duyet" };
      const muc = Array.from({ length: 30 }, (_, i) => ({
        muc_no: i + 1,
        hang_muc: "Đường kính " + (i + 1),
        kieu: "so",
        danh_nghia: 115.7,
        dung_sai_tren: 0.4,
        dung_sai_duoi: 0.4,
      }));
      muc[1].no_hien_thi = "1-1";
      muc[1].dung_cu = "Cân trọng lượng";
      muc[1].don_vi = "g";
      muc[1].dung_sai_duoi = 0.2;
      const drafts = [];
      const draftItems = [];
      window.IS_PROD = false;
      window.hoiGhiChuDuyet = async () => "";
      const kq = ["2-1", "2-2", "69", "70"].map((ma_cvt, i) => ({
        muc_no: 2,
        mau: i + 1,
        ma_cvt,
        gia_tri: i === 2 ? 116.15 : 115.85,
        dat: i !== 2,
      }));
      const lan = [
        {
          id_checkpoint: "NEW",
          id_btk: 1,
          ma_may: "M1",
          nguoi: "QC01",
          thoi_diem: new Date().toISOString(),
          tieu_chuan: btk,
          muc_tieu_chuan: muc,
          so_muc_da_kiem: 1,
          so_muc_chua_kiem: 29,
          kq,
        },
        {
          id_checkpoint: "LEGACY",
          id_btk: 1,
          ma_may: "M2",
          nguoi: "QC02",
          thoi_diem: new Date().toISOString(),
          tieu_chuan: btk,
          muc_tieu_chuan: muc,
          kq: [{ muc_no: 2, mau: 1, gia_tri: 115.9, dat: true }],
        },
        {
          id_checkpoint: "OLD-REVISION",
          id_btk: 99,
          ma_may: "M1",
          nguoi: "QC03",
          thoi_diem: new Date().toISOString(),
          tieu_chuan: { phien_ban: "A" },
          muc_tieu_chuan: [{ muc_no: 2, hang_muc: "Old diameter" }],
          kq: [{ muc_no: 2, mau: 1, gia_tri: 999, dat: true }],
        },
      ];
      window.dataset = { btk, muc, lan, gioi_han: [] };
      window.sbTaiHet = async (make) => {
        const data = [];
        for (let offset = 0; ; offset += 1000) {
          const r = await make().range(offset, offset + 999);
          if (r.error) return r;
          data.push(...r.data);
          if (r.data.length < 1000) return { data, error: null };
        }
      };
      const gcBtk = { ...btk, id: 2, cong_doan: "gia_cong", so_mau: 2 };
      window.gcDataset = {
        btk: gcBtk,
        muc: [{ ...muc[1], no_hien_thi: null }],
        gioi_han: [],
        lan: [
          {
            ...lan[0],
            id_btk: 2,
            kq: [
              { muc_no: 2, mau: 1, gia_tri: 115.85, dat: true },
              { muc_no: 2, mau: 2, gia_tri: 116.15, dat: false },
            ],
          },
        ],
      };
      window.MesAuth = {
        getSession: async () => ({ user: { id: "u1" } }),
        getCurrentUserIdentity: async () => "QC01",
        getMyRow: async () => ({ role: "admin" }),
      };
      window.sb = {
        async rpc(name, args) {
          if (name === "ipqc_duc_luu_bang_tuan_kiem") {
            const p = args.p_data;
            drafts[0] = { ...btk, ...p, id: 3, dang_dung: false, trang_thai: args.p_luu_nhap ? "ban_nhap" : "cho_kiem_tra" };
            draftItems.splice(0, draftItems.length, ...p.muc.map((m, i) => ({
              ...m, id_btk: 3, muc_no: +m.muc_no > 0 ? +m.muc_no : 100 + i, thu_tu_hien_thi: i + 1,
            })));
            return { data: { ok: true, id: 3, phien_ban: p.phien_ban } };
          }
          if (name === "ipqc_tc_duyet") {
            drafts[0].trang_thai = args.p_hanh_dong === "kiem_tra" ? "cho_phe_duyet" : "da_duyet";
            if (drafts[0].trang_thai === "da_duyet") drafts[0].dang_dung = true;
            return { data: { ok: true } };
          }
          return { data: args.p_cong_doan === "gia_cong" ? gcDataset : dataset, error: null };
        },
        from(table) {
          let rows =
            table === "ipqc_btk"
              ? [btk, gcBtk, { ...btk, id: 99, phien_ban: "A", dang_dung: false }, ...drafts]
              : table === "ipqc_do_lan"
                ? lan.map((l) => ({ ...l, ma_sp: "PART" }))
                : table === "ipqc_btk_muc"
                  ? [
                      ...muc.map((m) => ({ ...m, id_btk: 1 })),
                      ...lan[2].muc_tieu_chuan.map((m) => ({ ...m, id_btk: 99 })),
                      ...draftItems,
                    ]
                  : table === "ipqc_do_kq"
                    ? window.largeResults ||
                      lan.flatMap((l) => l.kq.map((k) => ({ ...k, id_checkpoint: l.id_checkpoint })))
                    : table === "master_products" ? [{ ma_sp: "PART" }]
                      : table === "user_roles" ? [{ user_id: "u1", role: "admin" }] : [];
          let single = false;
          const q = {
            select() {
              return q;
            },
            eq(k, v) {
              rows = rows.filter((r) => r[k] === v);
              return q;
            },
            order() {
              return q;
            },
            or() {
              rows = rows.filter((r) => r.dang_dung || r.trang_thai !== "da_duyet");
              return q;
            },
            in(k, values) {
              rows = rows.filter((r) => values.includes(r[k]));
              return q;
            },
            limit(n) {
              rows = rows.slice(0, n);
              return q;
            },
            range(from, to) {
              rows = rows.slice(from, to + 1);
              return q;
            },
            maybeSingle() {
              single = true;
              return q;
            },
            then(fn) {
              return Promise.resolve({ data: single ? rows[0] || null : rows, error: null }).then(fn);
            },
          };
          return q;
        },
      };
    });
    await page.evaluate(async () => {
      window.ctl = await IpqcBtkDo.mount(document.querySelector("#entry"), { ma_sp: "PART", ma_may: "M1" });
      ctl.setEnabled(true);
      await IpqcBtkQc.mountChart(document.querySelector("#charts"));
    });
    await page.locator("[data-l=no]").selectOption("2");
    assert.match(await page.locator('[data-l=no] option:checked').textContent(), /^1-1\./);
    await page.locator("[data-l=cvt]").waitFor();
    assert.equal(await page.locator("[data-l=cvt]").inputValue(), "2-1");
    const history = page.locator("#charts [data-casting-history]");
    assert.match(await history.textContent(), /OK: 5 · NG: 1 · Tỷ lệ NG: 16.7%/);
    assert.equal(await history.locator("details").count(), 3);
    await history.locator("[data-inspection=NEW] summary").click();
    assert.equal(await history.locator("[data-inspection=NEW] tbody tr").count(), 30);
    assert.match(await history.locator("[data-inspection=NEW]").textContent(), /69.*116.15.*NG/);
    assert.match(await history.locator("[data-inspection=NEW] [data-item='2']").textContent(), /^1-1Đường kính 2/);
    assert.match(await history.locator("[data-inspection=OLD-REVISION] [data-item='2']").textContent(), /^2Old diameter/);
    assert.match(await history.textContent(), /Chưa có mã CVT/);
    assert.match(await history.textContent(), /999/);
    const overview = page.locator('#charts [data-tq] > .tbl');
    assert.match(await overview.locator('tr').first().textContent(), /Số lần đo.*X̄.*Cpk.*Ngoài TC.*OK.*NG.*Tỷ lệ NG/);
    const overviewRow = overview.locator('[data-chonno="2"]');
    assert.deepEqual((await overviewRow.locator("td").allTextContents()).slice(2, 10), ["2", "115.92", "—", "1", "5", "4", "1", "20.0%"]);
    assert.match(await overviewRow.textContent(), /Có điểm NG.*Chưa đủ dữ liệu/);
    await page.locator("[data-l=cvt]").selectOption("69");
    await page.waitForFunction(() => document.querySelector("[data-trai] svg")?.textContent.includes("116.15"));
    assert.ok(!(await page.locator("[data-trai] svg").first().textContent()).includes("999.00"));
    await page.locator("[data-l=may]").selectOption("M2");
    assert.equal(await history.locator("details").count(), 1);
    assert.match(await history.textContent(), /NG: 0/);
    await page.locator("[data-l=cvt]").selectOption("");
    await page.waitForFunction(() => document.querySelector("[data-trai] svg")?.textContent.includes("115.90"));
    await page.locator("[data-l=cd]").selectOption("gia_cong");
    await page.waitForFunction(() => document.querySelector("[data-trai] svg")?.textContent.includes("116.15"));
    assert.equal(await page.locator("[data-l=cvt]").count(), 0);
    assert.equal(await page.locator("#charts [data-casting-history]").count(), 0);
    assert.match(await page.locator("[data-trai]").textContent(), /2 mẫu\/lần/);
    assert.equal(await page.locator('#entry [data-it="2"] td').first().textContent(), "1-1");
    assert.match(await page.locator('#entry [data-it="2"]').textContent(), /115.7 g.*\+0.4 \/ −0.2.*Cân trọng lượng/);
    await page.evaluate(async () => {
      const editor = await IpqcBtkQc.mountEditor(document.querySelector("#editor"), { congDoan: "duc" });
      await editor.mo("PART");
    });
    const editor = page.locator("#editor");
    await editor.locator("[data-sua]").click();
    const no = editor.getByRole("textbox", { name: "NO", exact: true });
    await editor.locator('[data-f="noi_dung_sua_doi"]').fill("Điều chỉnh NO");
    await editor.locator('[data-c=dung_cu]').first().selectOption('Cân trọng lượng');
    await no.nth(2).fill("1-2");
    await editor.locator('[data-sao-chep="2"]').click();
    await editor.locator("[data-dan-moi]").click();
    assert.equal(await no.last().inputValue(), "1-2");
    await editor.locator("[data-luu-nhap]").click();
    await editor.getByText("Trùng NO 1-2 trong phiên bản.").waitFor();
    await no.last().fill("2-1");
    await editor.locator("[data-them]").click();
    await no.last().fill("70");
    await editor.locator('[data-xoa="31"]').click();
    await editor.locator('[data-xoa="3"]').click();
    assert.equal(await no.last().inputValue(), "2-1");
    await editor.locator("[data-luu-nhap]").click();
    await editor.getByText("Đã lưu bản nháp C").waitFor();
    await editor.locator("[data-sua]").click();
    assert.deepEqual(await no.evaluateAll((inputs) => [inputs[0], inputs[1], inputs[2], inputs.at(-1)].map(i => i.value)),
      ["1", "1-1", "1-2", "2-1"]);
    await editor.locator("[data-luu]").click();
    await editor.locator('[data-duyet="kiem_tra"]').click();
    await editor.locator('[data-duyet="phe_duyet"]').click();
    await editor.getByText(/Đã phê duyệt — IPQC áp dụng/).waitFor();
    assert.equal(await editor.locator('[data-c=dung_cu]').first().inputValue(), 'Cân trọng lượng');
    // Direct grid entry, navigation, Excel paste and restoring both draft shapes.
    await page.locator("#editor, #charts").evaluateAll((panels) => panels.forEach((panel) => { panel.hidden = true; }));
    const entry = page.locator("#entry");
    const measurement = (row, i) => entry.locator(`[data-v="${row}:${i}"]`);
    for (const count of [3, 10, 20, 30]) {
      await page.evaluate(async (count) => {
        const all = dataset.muc;
        dataset.muc = all.slice(0, count);
        ctl = await IpqcBtkDo.mount(document.querySelector("#entry"), { ma_sp: "PART", ma_may: "M1" });
        dataset.muc = all;
        ctl.setEnabled(true);
      }, count);
      assert.equal(await entry.locator("table > tbody > tr[data-it]").count(), count);
    }
    const grid = entry.getByRole("region", { name: "Bảng nhập kích thước" });
    const headerCodes = entry.locator("[data-header]");
    const gridMetrics = () => grid.evaluate((el) => {
      const table = el.querySelector("table");
      const parent = el.closest(".btkdo");
      const measured = el.querySelector("[data-v]");
      return {
        available: parent.clientWidth,
        left: el.getBoundingClientRect().left - parent.getBoundingClientRect().left,
        width: table.offsetWidth,
        columns: Array.from(table.tHead.rows[0].cells, (cell) => cell.offsetWidth),
        headerInput: el.querySelector("[data-header]").offsetWidth,
        input: measured.offsetWidth,
        inputHeight: measured.offsetHeight,
        statusGap: measured.nextElementSibling.getBoundingClientRect().left - measured.getBoundingClientRect().right,
        overflow: el.scrollWidth > el.clientWidth,
        pageOverflow: document.documentElement.scrollWidth > document.documentElement.clientWidth,
      };
    });
    const fixedWidths = [38, 144, 92, 92, 104];
    let cvtColumns = 1;
    for (const count of [1, 2, 4, 6, 8]) {
      while (cvtColumns < count) {
        await entry.locator("[data-add]").click();
        cvtColumns++;
      }
      const box = await gridMetrics();
      assert.equal(box.left, 0);
      assert.deepEqual(box.columns, fixedWidths.concat(Array(count).fill(124)));
      assert.equal(box.width, 470 + count * 124);
      assert.equal(box.overflow, box.width > box.available - 2);
      assert.equal(box.pageOverflow, false);
      assert.equal(box.headerInput, 113);
      assert.equal(box.input, 84);
      assert.equal(box.inputHeight, 26);
      assert.equal(box.statusGap, 4);
    }
    await entry.locator('[data-header="7"]').fill("CVT-08");
    await measurement(1, 7).fill("115.75");
    await measurement(1, 7).press("Enter");
    assert.equal(await page.locator(":focus").getAttribute("data-v"), "2:7");
    assert.equal(await page.evaluate(() => ctl.duLieu().kq[0].ma_cvt), "CVT-08");
    assert.equal(await grid.evaluate((el) => el.scrollLeft > 0), true);
    const desktopSticky = await grid.evaluate((el) => {
      const initialScroll = el.scrollLeft;
      el.scrollLeft = 0;
      const cells = Array.from(el.querySelector("tbody tr").cells).slice(0, 5);
      const before = cells.map((cell) => cell.getBoundingClientRect().left);
      el.scrollLeft = initialScroll;
      return cells.every((cell, i) => cell.getBoundingClientRect().left === before[i]);
    });
    assert.equal(desktopSticky, true);
    fs.mkdirSync(".review", { recursive: true });
    await entry.screenshot({ path: ".review/ipqc-casting-compact-eight-cvt.png" });
    while (cvtColumns > 1) {
      cvtColumns--;
      await entry.locator(`[data-delete="${cvtColumns}"]`).click();
    }
    assert.deepEqual((await gridMetrics()).columns, fixedWidths.concat(124));
    assert.equal(await headerCodes.count(), 1);
    assert.equal(await headerCodes.first().getAttribute("placeholder"), "Nhập mã CVT");
    assert.equal(await entry.locator("tbody input:not([data-v])").count(), 0);
    assert.equal(await entry.locator("[data-overrides]").count(), 0);
    assert.equal(await measurement(1, 0).inputValue(), "");
    await entry.locator('[data-header="0"]').fill("2-1");
    await entry.locator("[data-add]").click();
    await entry.locator('[data-header="1"]').fill("70");
    await measurement(1, 0).press("Tab");
    assert.equal(await page.locator(":focus").getAttribute("data-v"), "1:1");
    await measurement(1, 1).press("Shift+Tab");
    assert.equal(await page.locator(":focus").getAttribute("data-v"), "1:0");
    await measurement(1, 0).press("Enter");
    assert.equal(await page.locator(":focus").getAttribute("data-v"), "2:0");
    const paste = (target, text) => target.evaluate((node, value) => {
      const data = new DataTransfer();
      data.setData("text/plain", value);
      node.dispatchEvent(new ClipboardEvent("paste", { bubbles: true, cancelable: true, clipboardData: data }));
    }, text);
    await paste(measurement(1, 0), "115,85\t116.15\r\n115.4\t115.5");
    assert.equal(await measurement(1, 0).inputValue(), "115,85");
    assert.equal(await measurement(1, 1).locator("xpath=../..").getAttribute("data-result"), "ng");
    assert.equal(await measurement(2, 1).locator("xpath=../..").getAttribute("data-result"), "ok");
    assert.notEqual(await measurement(1, 1).locator("xpath=../..").evaluate((el) => getComputedStyle(el).backgroundColor),
      await measurement(2, 1).locator("xpath=../..").evaluate((el) => getComputedStyle(el).backgroundColor));
    await paste(measurement(1, 0), "0\tbad");
    assert.match(await entry.locator("[data-feedback]").textContent(), /không hợp lệ/);
    assert.equal(await measurement(1, 0).inputValue(), "115,85");
    await paste(measurement(1, 1), "0\t1");
    assert.match(await entry.locator("[data-feedback]").textContent(), /vượt quá/);
    await entry.locator('[data-header="1"]').fill("ĐL-70");
    assert.deepEqual(await page.evaluate(() => ctl.duLieu().kq.map((k) => k.ma_cvt)), ["2-1", "ĐL-70", "2-1", "ĐL-70"]);
    await measurement(1, 1).fill("");
    assert.equal(await measurement(1, 1).locator("xpath=../..").getAttribute("data-result"), "");
    assert.deepEqual(await page.evaluate(() => ctl.duLieu().kq.map((k) => k.ma_cvt)), ["2-1", "2-1", "ĐL-70"]);
    assert.deepEqual(await page.evaluate(() => {
      const { measured, unchecked, cvt, ok, ng } = ctl.trangThai();
      return [measured, unchecked, cvt, ok, ng];
    }), [2, 28, 3, 2, 1]);
    await page.evaluate(() => {
      window.savedGrid = ctl.draft();
      ctl.restore({ id_btk: 1, items: {
        2: { chon: true, rows: [{ cvt: "legacy", value: "115.84" }] },
        4: { chon: false, rows: [{ cvt: "ignored", value: "1" }] },
      } });
    });
    assert.equal(await measurement(2, 0).inputValue(), "115.84");
    assert.equal(await measurement(4, 0).inputValue(), "");
    assert.equal(await page.evaluate(() => ctl.duLieu().kq[0].ma_cvt), "legacy");
    await page.evaluate(() => ctl.restore({
      id_btk: 1,
      columns: [{ code: "OLD-1", overrides: true }, { code: "OLD-2" }],
      items: {
        1: { rows: [{ value: "115.85" }, { value: "115.75" }] },
        2: { rows: [{ cvt: "Vị trí 2-1", value: "115.4" }] },
        3: { rows: [{ cvt: "Vị trí 3", value: "115.7" }] },
        4: { rows: [{ cvt: "Vị trí 2-1", value: "115.8" }] },
      },
    }));
    assert.deepEqual(await headerCodes.evaluateAll((inputs) => inputs.map((input) => input.value)),
      ["OLD-1", "Vị trí 2-1", "Vị trí 3", "OLD-2"]);
    const draftResults = await page.evaluate(() => ctl.duLieu().kq.map(({ muc_no, ma_cvt, gia_tri }) => [muc_no, ma_cvt, gia_tri]));
    assert.deepEqual(draftResults, [[1, "OLD-1", 115.85], [1, "OLD-2", 115.75], [2, "Vị trí 2-1", 115.4],
      [3, "Vị trí 3", 115.7], [4, "Vị trí 2-1", 115.8]]);
    assert.equal(await entry.locator('[data-it="2"] [data-result="ng"]').count(), 1);
    await page.evaluate(() => ctl.restore(ctl.draft()));
    assert.deepEqual(await page.evaluate(() => ctl.duLieu().kq.map(({ muc_no, ma_cvt, gia_tri }) => [muc_no, ma_cvt, gia_tri])), draftResults);
    await page.evaluate(() => ctl.restore(savedGrid));
    assert.equal(await measurement(2, 1).inputValue(), "115.5");
    await grid.evaluate((el) => { el.scrollLeft = 0; });
    await entry.screenshot({ path: ".review/ipqc-casting-compact-after-desktop.png" });
    await page.setViewportSize({ width: 390, height: 844 });
    assert.equal(
      await page.evaluate(() => {
        const el = document.querySelector("#entry");
        return el.scrollWidth <= el.clientWidth;
      }),
      true,
    );
    const fixed = await grid.evaluate((el) => {
      const selected = el.querySelector("tbody tr td");
      const header = el.querySelector("thead th");
      const left = selected.getBoundingClientRect().left;
      const top = header.getBoundingClientRect().top;
      el.scrollLeft = 9999;
      el.scrollTop = 200;
      const pinned = [Math.abs(selected.getBoundingClientRect().left - left), Math.abs(header.getBoundingClientRect().top - top)];
      el.scrollTop = 0;
      return pinned;
    });
    assert.deepEqual(fixed, [0, 0]);
    const mobile = await gridMetrics();
    assert.deepEqual(mobile.columns, [38, 104, 92, 92, 104, 124, 124]);
    assert.equal(mobile.inputHeight, 28);
    assert.equal(mobile.overflow, true);
    assert.equal(mobile.pageOverflow, false);
    await entry.screenshot({ path: ".review/ipqc-casting-compact-after-mobile.png" });
    await entry.locator('[data-delete="1"]').click();
    assert.equal(await page.evaluate(() => ctl.trangThai().du), true);
    await page.evaluate(async () => {
      const node = document.createElement("div");
      node.id = "single";
      document.body.append(node);
      await IpqcCastingHistory.load(node, "OLD-REVISION");
    });
    assert.match(await page.locator("#single").textContent(), /Old diameter.*999.*OK/);
    await page.evaluate(async () => {
      window.largeResults = Array.from({ length: 1002 }, (_, i) => ({
        id_checkpoint: "NEW",
        muc_no: 2,
        mau: i + 1,
        ma_cvt: "P-" + i,
        gia_tri: 115.7,
        dat: true,
      }));
      await IpqcCastingHistory.load(document.querySelector("#single"), "NEW");
    });
    assert.equal(await page.locator("#single tbody tr").count(), 30);
    assert.equal(await page.locator("#single .btk-cvt-head").count(), 1002);
    await page.evaluate(async () => {
      const el = document.createElement("div");
      el.id = "signed-entry";
      document.body.append(el);
      const original = dataset.muc;
      dataset.muc = [
        { muc_no: 1, hang_muc: "EJECTOR PIN", danh_nghia: 0.3, dung_sai_tren: 0, dung_sai_duoi: 0.3 },
        { muc_no: 2, hang_muc: "Lotmark", danh_nghia: 0, dung_sai_tren: 0, dung_sai_duoi: 0.3 },
        { muc_no: 3, hang_muc: "Logo ZN", danh_nghia: 0.1, lsl: -0.1, usl: 0.2 },
        { muc_no: 4, hang_muc: "EXEDY", danh_nghia: 5, dung_sai_tren: 0.2, dung_sai_duoi: 0.2 },
        { muc_no: 5, hang_muc: "Độ lệch mặt chuẩn", danh_nghia: -0.3, dung_sai_tren: 0.1, dung_sai_duoi: 0.1 },
      ].map((item) => ({ kieu: "so", ...item }));
      window.signedCtl = await IpqcBtkDo.mount(el, { ma_sp: "PART", ma_may: "M1" });
      dataset.muc = original;
      signedCtl.setEnabled(true);
    });
    const signed = page.locator("#signed-entry");
    const read = (row, col = 0) => signed.locator(`[data-v="${row}:${col}"]`);
    const direction = (row, col = 0) => signed.locator(`[data-sign="${row}:${col}"]`);
    const result = (row, col = 0) => read(row, col).locator("xpath=../..").getAttribute("data-result");
    await read(1).fill("+0.2");
    assert.equal(await result(1), "ok");
    await read(1).fill("-0.2");
    assert.equal(await result(1), "ng");
    for (const val of ["0", "0.3"]) {
      await read(1).fill(val);
      assert.equal(await result(1), "ok");
    }
    await read(1).fill("0.3000000001");
    assert.equal(await result(1), "ng");
    await read(1).fill("-0.00000000001");
    assert.equal(await result(1), "ng");
    assert.equal(await page.evaluate(() => signedCtl.duLieu().kq[0].gia_tri), "-0.00000000001");
    await read(1).fill("");
    await read(2).focus();
    await read(2).press("ArrowUp");
    assert.equal(await page.locator(":focus").getAttribute("data-sign"), "2:0");
    await direction(2).selectOption("-");
    assert.equal(await read(2).inputValue(), "-");
    assert.equal(await result(2), "");
    await page.keyboard.type("0.2");
    assert.equal(await read(2).inputValue(), "-0.2");
    assert.equal(await result(2), "ok");
    await direction(2).selectOption("+");
    assert.equal(await read(2).inputValue(), "+0.2");
    assert.equal(await result(2), "ng");
    await paste(read(2), "−0,3\n-0.1");
    assert.equal(await result(2), "ok");
    assert.equal(await result(3), "ok");
    assert.equal(await direction(3).inputValue(), "-");
    await read(3).fill("+0.2");
    assert.equal(await result(3), "ok");
    assert.equal(await direction(4).count(), 0);
    await read(4).fill("5.2");
    assert.equal(await result(4), "ok");
    await read(5).fill("-0.2");
    assert.equal(await result(5), "ok");
    await read(5).fill("-0.4");
    assert.equal(await result(5), "ok");
    await signed.locator("[data-add]").click();
    await read(2, 1).fill("-0.2");
    assert.deepEqual(await page.evaluate(() => signedCtl.duLieu().kq.slice(0, 2)), [
      { muc_no: 2, mau: 1, ma_cvt: "CVT 1", gia_tri: -0.3 },
      { muc_no: 2, mau: 2, ma_cvt: "CVT 2", gia_tri: -0.2 },
    ]);
    await read(1).fill("-0.2");
    assert.equal(await result(1), "ng");
    await signed.screenshot({ path: ".review/ipqc-casting-signed-cvt.png" });
    page.once("dialog", (dialog) => dialog.accept());
    await signed.locator('[data-delete="0"]').click();
    await page.evaluate(() => signedCtl.restore(signedCtl.draft()));
    assert.equal(await signed.locator("[data-header]").inputValue(), "");
    assert.deepEqual(await page.evaluate(() => signedCtl.duLieu().kq), [
      { muc_no: 2, mau: 2, ma_cvt: "CVT 2", gia_tri: -0.2 },
    ]);
    await signed.locator("[data-header]").fill("PIN-07");
    assert.equal(await page.evaluate(() => signedCtl.duLieu().kq[0].ma_cvt), "PIN-07");
    await page.evaluate(async () => {
      const el = document.createElement("div");
      el.id = "spc-casting";
      document.body.append(el);
      const values = [
        [9.9,10.1,10.0,9.9,10.1,10.0,9.9,10.1],
        [10.45,10.8,10.6,10.9,10.5,10.8,10.6,10.9],
        [10,10.01,9.99,10,10.01,9.99,10,10.3],
        [11.2],
        [10],
      ];
      dataset.muc = values.map((_, i) => ({
        muc_no: i+1, hang_muc: "Test SPC " + (i+1), kieu:"so", danh_nghia:10, dung_sai_tren:1, dung_sai_duoi:1
      }));
      dataset.gioi_han = [{muc_no:3,cl:10,ucl:10.1,lcl:9.9,n_lan:30}];
      dataset.lan = values[0].map((_, i) => ({
        id_checkpoint:"SPC"+i,id_btk:1,ma_may:"M1",thoi_diem:new Date(Date.now()-i*86400000).toISOString(),
        kq:values.flatMap((row,j)=>row[i]==null?[]:[{
          muc_no:j+1, mau:1, ma_cvt:j===2?null:"PIN-A", gia_tri:row[i], dat:row[i]<=11
        }])
      }));
      await IpqcBtkQc.mountChart(el);
    });
    const trends = page.locator("#spc-casting [data-tq] > .tbl");
    for (const [no, label] of [[1,"Ổn định"],[2,"Cpk thấp"],[3,"SPC bất thường"],[4,"Có điểm NG"],[5,"Chưa đủ dữ liệu"]]) {
      assert.match(await trends.locator(`[data-chonno="${no}"]`).textContent(), new RegExp(label));
    }
    assert.match(await page.locator("#single").textContent(), /P-1001/);
    assert.deepEqual(errors, []);
    console.log(
      "PASS Chrome: compact 1/2/4/6/8 CVT, default and custom CVT, signed limits and sign selection, keyboard, paste, mobile sticky headers, drafts and history.",
    );
  } finally {
    await browser.close();
  }
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
