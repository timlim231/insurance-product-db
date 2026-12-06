// 把 data/docs/*.json 裡的 DM／條款／投保須知 PDF 備份到 NAS 資料夾。
// 用法：node scripts/backup_docs.mjs /docs
// 已下載過且網址沒變的檔案會略過；網址變了（官網改版）就下載新版，舊版保留並加上日期。
import { readFileSync, writeFileSync, existsSync, mkdirSync, readdirSync, renameSync, statSync } from "node:fs";
import { join } from "node:path";

const ROOT = process.argv[2] || "/docs";
const LABEL = { dm: "DM", terms: "條款", notice: "投保須知", brochure: "商品說明書" };
const safe = s => s.replace(/[\\/:*?"<>|]/g, "_").replace(/\s+/g, "").slice(0, 80);
const today = new Date().toISOString().slice(0, 10);

const companies = JSON.parse(readFileSync("config/companies.json", "utf8")).companies;
const nameOf = Object.fromEntries(companies.map(c => [c.id, c.short]));
const manifestPath = join(ROOT, "manifest.json");
const manifest = existsSync(manifestPath) ? JSON.parse(readFileSync(manifestPath, "utf8")) : {};
let got = 0, skipped = 0, failed = 0;
const t0 = Date.now();

for (const f of readdirSync("data/docs").filter(f => f.endsWith(".json"))) {
  const co = f.replace(".json", "");
  const { products } = JSON.parse(readFileSync(join("data/docs", f), "utf8"));
  for (const p of products) {
    const dir = join(ROOT, nameOf[co] || co, safe(p.name + (p.code ? `_${p.code}` : "")));
    for (const [key, label] of Object.entries(LABEL)) {
      const url = p[key];
      if (!url) continue;
      const file = join(dir, `${label}.pdf`);
      if (manifest[file] === url && existsSync(file)) { skipped++; continue; }
      if (Date.now() - t0 > 75 * 60 * 1000) break;          // 單次最多跑 75 分鐘，其餘下次繼續
      try {
        const r = await fetch(url, { headers: { "User-Agent": "Mozilla/5.0" } });
        if (!r.ok) throw new Error("HTTP " + r.status);
        const buf = Buffer.from(await r.arrayBuffer());
        mkdirSync(dir, { recursive: true });
        if (existsSync(file) && statSync(file).size !== buf.length) renameSync(file, file.replace(/\.pdf$/, `_${today}前版.pdf`));
        writeFileSync(file, buf);
        manifest[file] = url;
        got++;
        await new Promise(r => setTimeout(r, 300));             // 放慢速度，避免造成官網負擔
      } catch (e) {
        failed++;
        console.log("失敗", p.name, label, String(e).slice(0, 80));
      }
    }
  }
}
mkdirSync(ROOT, { recursive: true });
writeFileSync(manifestPath, JSON.stringify(manifest, null, 1));
console.log(`備份完成：新下載 ${got}，略過 ${skipped}，失敗 ${failed}`);
