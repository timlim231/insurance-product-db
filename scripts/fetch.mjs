// 下載各公司「預定附加費用率」揭露檔（現售商品清單）到 data/raw/<id>.pdf 或 .html
// 用法：node scripts/fetch.mjs [companyId ...]
import { chromium } from "playwright";
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";

const cfg = JSON.parse(readFileSync("config/companies.json", "utf8"));
const only = process.argv.slice(2);
const companies = cfg.companies.filter(c => !only.length || only.includes(c.id));
mkdirSync("data/raw", { recursive: true });

const TARGET = /預定附加費用率|附加費用率/;
const HUB = /資訊公開|公開資訊|商品資訊|業務概況|保險商品|商品相關|商品一覽/;

const browser = await chromium.launch();
const ctx = await browser.newContext({
  locale: "zh-TW",
  userAgent: "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126 Safari/537.36",
});
const report = {};

async function links(page) {
  return page.evaluate(() =>
    [...document.querySelectorAll("a[href]")].map(a => ({
      text: (a.innerText || a.textContent || a.getAttribute("title") || a.getAttribute("aria-label") || "").replace(/\s+/g, " ").trim(),
      href: a.href,
    })).filter(l => l.href.startsWith("http")));
}

async function open(page, url) {
  await page.goto(url, { waitUntil: "domcontentloaded", timeout: 45000 });
  await page.waitForLoadState("networkidle", { timeout: 15000 }).catch(() => {});
}

// 在 home 及其「資訊公開」類子頁（最多兩層）找目標連結
let trace = [];
async function discover(page, c) {
  trace = [];
  const host = new URL(c.home).hostname.split(".").slice(-3).join(".");
  const seen = new Set();
  let frontier = [c.home];
  for (let depth = 0; depth < 3 && frontier.length; depth++) {
    const next = [];
    for (const url of frontier.slice(0, 25)) {
      if (seen.has(url)) continue;
      seen.add(url);
      let resp = null;
      try { resp = await page.goto(url, { waitUntil: "domcontentloaded", timeout: 45000 }); await page.waitForLoadState("networkidle", { timeout: 15000 }).catch(() => {}); }
      catch (e) { trace.push({ url, err: String(e).slice(0, 120) }); continue; }
      const ls = await links(page);
      trace.push({ url, status: resp?.status(), title: (await page.title()).slice(0, 40), links: ls.length,
        hubs: ls.filter(l => HUB.test(l.text)).slice(0, 5).map(l => l.text.slice(0, 20)) });
      const hit = ls.find(l => TARGET.test(l.text));
      if (hit) return hit.href;
      for (const l of ls) if (HUB.test(l.text) && l.href.includes(host) && !seen.has(l.href)) next.push(l.href);
    }
    frontier = [...new Set(next)];
  }
  return null;
}

for (const c of companies) {
  const page = await ctx.newPage();
  try {
    const url = c.pdfUrl || (await discover(page, c));
    if (!url) { report[c.id] = { ok: false, reason: "找不到預定附加費用率連結", trace }; continue; }
    const res = await ctx.request.get(encodeURI(decodeURI(url)), { timeout: 90000 });
    const type = res.headers()["content-type"] || "";
    const body = await res.body();
    let file;
    if (type.includes("pdf") || body.subarray(0, 4).toString() === "%PDF") {
      file = `data/raw/${c.id}.pdf`;
      writeFileSync(file, body);
    } else {
      // HTML 揭露頁：用瀏覽器渲染後存純文字
      await open(page, url);
      const nested = (await links(page)).find(l => /\.pdf/i.test(l.href) && TARGET.test(l.text + l.href));
      if (nested) {
        const r2 = await ctx.request.get(nested.href, { timeout: 90000 });
        file = `data/raw/${c.id}.pdf`;
        writeFileSync(file, await r2.body());
      } else {
        file = `data/raw/${c.id}.txt`;
        writeFileSync(file, await page.locator("body").innerText());
      }
    }
    report[c.id] = { ok: true, url, file, status: res.status() };
  } catch (e) {
    report[c.id] = { ok: false, reason: String(e).slice(0, 300) };
  } finally {
    await page.close();
  }
  console.log(c.id, JSON.stringify(report[c.id]));
}
await browser.close();
writeFileSync("data/fetch-report.json", JSON.stringify(report, null, 2) + "\n");
