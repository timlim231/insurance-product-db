// 南山人壽：從官網各商品分類頁讀取商品資料（一句話介紹、投保年齡、保障項目、DM／條款／投保須知連結）
// 做法：用瀏覽器正常開啟分類頁、點選各分頁，讀取頁面本身載入的商品資料。
// 輸出 data/docs/nanshan.json
import { chromium } from "playwright";
import { writeFileSync, mkdirSync } from "node:fs";

const BASE = "https://www.nanshanlife.com.tw/nanshanlife/";
const CATS = [
  "products-health", "products-long-term-care", "products-life-caring", "products-savings-refund",
  "products-accident", "products-travel", "products-investment", "products-selling-bank",
  "products-selling-online", "features-basic", "features-simple-insurance", "features-elderly-product",
];

const browser = await chromium.launch();
const ctx = await browser.newContext({ locale: "zh-TW", viewport: { width: 1280, height: 900 } });
const page = await ctx.newPage();
const found = new Map();
let responses = 0;

page.on("response", async (res) => {
  if (!res.url().includes("/portal-api/ProductSearch/")) return;
  try {
    const j = await res.json();
    responses++;
    for (const d of j.datas || []) {
      const p = d.product_info || {};
      const files = {};
      for (const f of d.file_list || []) files[f.category] = f.file_url;
      const key = p.system_id || p.title;
      found.set(key, {
        name: (p.title || "").trim(),
        code: (p.system_id || "").trim(),
        summary: (p.product_description || "").trim(),
        age: (p.age || "").trim(),
        payMethod: (p.payment_method || "").trim(),
        payPeriod: (p.payment_period || "").trim(),
        currency: (p.currency || "").trim(),
        kind: (p.main_list || []).join("、"),
        cover: p.assure_list || [],
        url: p.detail_url?.url ? BASE.replace(/\/$/, "") + p.detail_url.url : "",
        dm: files.DM || "", terms: files.PROVISION || "", notice: files.NOTICE || "",
      });
    }
  } catch {}
});

for (const cat of CATS) {
  try {
    await page.goto(BASE + cat, { waitUntil: "domcontentloaded", timeout: 45000 });
    await page.waitForLoadState("networkidle", { timeout: 15000 }).catch(() => {});
    await page.waitForTimeout(1500);
    const tabs = await page.$$eval("li.note-nav__item", els => els.map(e => e.innerText.trim()));
    for (let i = 1; i < tabs.length; i++) {
      await page.evaluate(i => document.querySelectorAll("li.note-nav__item")[i]?.click(), i);
      await page.waitForLoadState("networkidle", { timeout: 10000 }).catch(() => {});
      await page.waitForTimeout(1200);
    }
    console.log(cat, "tabs", tabs.length, "products so far", found.size);
  } catch (e) {
    console.log(cat, "error", String(e).slice(0, 150));
  }
}
await browser.close();
mkdirSync("data/docs", { recursive: true });
const out = [...found.values()].sort((a, b) => a.name.localeCompare(b.name, "zh-Hant"));
writeFileSync("data/docs/nanshan.json", JSON.stringify({ updated: new Date().toISOString().slice(0, 10), products: out }, null, 1) + "\n");
console.log("nanshan docs:", out.length, "products from", responses, "responses");
