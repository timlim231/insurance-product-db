// 下載各公司「預定附加費用率」揭露檔（現售商品清單）到 data/raw/<id>.pdf 或 .html
// 用法：node scripts/fetch.mjs [companyId ...]
import { chromium } from "playwright";
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";

const cfg = JSON.parse(readFileSync("config/companies.json", "utf8"));
const only = process.argv.slice(2);
const group = process.env.RUNNER_GROUP || "cloud";   // cloud：GitHub 雲端；tw：NAS（台灣）
const companies = cfg.companies.filter(c => only.length ? only.includes(c.id) : (c.runner || "cloud") === group);
mkdirSync("data/raw", { recursive: true });

const TARGET = /預定附加費用?率/;
const HUB = /資訊公開|公開資訊|商品資訊|保險商品|商品相關|各項保險商品|公開揭露/;
const SKIP = /軍人|盡職治理|政府資訊|觀測站|問卷|公司治理|財務/;
const HUB_HREF = /public-?info|publicinfo|info-declaration|disclosure|opendata|information_publish|infopublic/i;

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
  if (c.clicks) {
    try {
      await page.goto(c.home, { waitUntil: "domcontentloaded", timeout: 45000 });
      await page.waitForLoadState("networkidle", { timeout: 15000 }).catch(() => {});
      await page.waitForTimeout(2000);
      for (const t of c.clicks) {
        await page.evaluate(t => { const el = [...document.querySelectorAll("*")].filter(e => e.children.length === 0 && e.textContent.trim() === t).pop(); (el?.closest("button,[role=button],a,li") || el)?.click(); }, t);
        await page.waitForTimeout(2000);
      }
      const hits = [...new Set((await links(page)).filter(l => TARGET.test(l.text)).map(l => l.href))];
      trace.push({ url: c.home, clicks: c.clicks, hits: hits.length });
      if (hits.length) return hits.slice(0, 4);
    } catch (e) { trace.push({ url: c.home, err: String(e).slice(0, 120) }); }
  }
  const host = new URL(c.home).hostname.split(".").slice(-3).join(".");
  const seen = new Set();
  let frontier = [c.home];
  for (let depth = 0; depth < 4 && frontier.length; depth++) {
    const next = [];
    for (const url of frontier.slice(0, 30)) {
      if (seen.has(url)) continue;
      seen.add(url);
      let resp = null;
      try { resp = await page.goto(url, { waitUntil: "domcontentloaded", timeout: 45000 }); await page.waitForLoadState("networkidle", { timeout: 15000 }).catch(() => {});
        await page.waitForFunction(() => document.querySelectorAll("a[href]").length > 30, null, { timeout: 15000 }).catch(() => {}); }
      catch (e) { trace.push({ url, err: String(e).slice(0, 120) }); continue; }
      const ls = await links(page);
      trace.push({ url, status: resp?.status(), title: (await page.title()).slice(0, 40), links: ls.length,
        hubs: ls.filter(l => HUB.test(l.text)).slice(0, 5).map(l => l.text.slice(0, 20)) });
      const hits = [...new Set(ls.filter(l => TARGET.test(l.text)).map(l => l.href))];
      if (hits.length) return hits.slice(0, 4);
      for (const l of ls) if ((HUB.test(l.text) || HUB_HREF.test(l.href)) && !SKIP.test(l.text) && l.href.includes(host) && !seen.has(l.href) && !/\.pdf/i.test(l.href)) next.push(l.href);
    }
    frontier = [...new Set(next)];
  }
  return null;
}

for (const c of companies) {
  const page = await ctx.newPage();
  try {
    const urls = c.pdfUrl ? [c.pdfUrl] : ((await discover(page, c)) || (c.fallbackPdf ? [c.fallbackPdf] : null));
    if (!urls) { report[c.id] = { ok: false, reason: "找不到預定附加費用率連結", trace }; continue; }
    const files = [];
    for (const [i, url] of urls.entries()) {
      const res = await ctx.request.get(encodeURI(decodeURI(url)), { timeout: 90000 });
      const body = await res.body();
      const type = res.headers()["content-type"] || "";
      const base = `data/raw/${c.id}-${i}`;
      if (type.includes("pdf") || body.subarray(0, 4).toString() === "%PDF") {
        writeFileSync(base + ".pdf", body); files.push(base + ".pdf");
      } else {
        await open(page, url);
        const nested = [...new Set((await links(page)).filter(l => /\.pdf/i.test(l.href) && TARGET.test(l.text + decodeURI(l.href))).map(l => l.href))].slice(0, 4);
        if (nested.length) {
          for (const [j, n] of nested.entries()) { const r2 = await ctx.request.get(n, { timeout: 90000 }); writeFileSync(`${base}-${j}.pdf`, await r2.body()); files.push(`${base}-${j}.pdf`); }
        } else {
          writeFileSync(base + ".txt", await page.locator("body").innerText()); files.push(base + ".txt");
        }
      }
    }
    const url = urls.join(" ; "), file = files.join(" ; "), res = { status: () => 200 };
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
