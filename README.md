# 壽險商品查詢

每天自動到各壽險公司官網「資訊公開」下載「預定附加費用率」揭露檔（現售商品全清單），比對前一天：
- 多出來的商品 → 標「新」（30 天內顯示在「新商品」分頁）
- 消失的商品 → 標「停售」

App：`docs/index.html`（GitHub Pages 發佈，手機可加到主畫面）。
排程：`.github/workflows/update.yml`，每天台灣時間 06:17；也可在 Actions 頁手動執行。
公司清單：`config/companies.json`。
