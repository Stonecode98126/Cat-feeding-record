# 花花 Pet Care（Astro）

花花的餵食紀錄頁。前端是 Astro 靜態網站，後端是 Google Apps Script + Google Sheets。
同一份程式可以同時發佈到 GitHub Pages 與 Cloudflare Pages，不需要改任何設定。

## 本機開發

需要 Node.js 22.23.4 以上（版本寫在 `.nvmrc`）。

```bash
npm install
npm run dev      # http://localhost:4321/
npm run build    # 輸出到 dist/
npm run preview  # 預覽 dist/
```

## 發佈到 GitHub Pages

1. 把專案推到 GitHub 的 `main` 分支。
2. 到 repo 的 Settings → Pages，Source 選 **GitHub Actions**。
3. 之後每次推送到 `main`，`.github/workflows/deploy.yml` 會自動建置並發佈。
   網址是 `https://<帳號>.github.io/<repo 名稱>/`。

## 發佈到 Cloudflare Pages

在 Cloudflare 建立 Pages 專案並連結同一個 GitHub repo：

- Framework preset：Astro
- Build command：`npm run build`
- Build output directory：`dist`

Node 版本會讀 `.nvmrc`。如果建置時出現 Node 版本過舊的錯誤，
在專案的環境變數加上 `NODE_VERSION` = `22.23.5`。

## 後端（Apps Script）

`backend/Code.gs` 是線上使用的版本。前端呼叫的網址在 `src/pages/index.astro` 的 `SCRIPT_URL`；
只有重新建立部署、網址改變時才需要改。

試算表的 I 欄「間隔(小時)」是每一筆與上一餐（依餵食時間排序）相差幾小時，由程式自動計算：

- 每記錄一餐，整欄 I 會重算一次，所以補登較早的時間也會算對。
- 在試算表裡手動修改 A～E 欄時，`onEdit` 會自動重算。
- 刪除整列後，用試算表上方選單「花花 → 重新計算間隔（I 欄）」手動重算。
- 第一次換上這份程式後，在 Apps Script 編輯器選 `rebuildIntervals` 按「執行」一次，補齊舊資料。

網頁上的「兩餐間隔」曲線圖使用後端回傳的 `intervals`（一次下載最近 15 天），再用拉桿選擇顯示 7～15 天。後端還沒更新時，網頁會先用最近五筆自己算。

今日統計用的是 Apps Script 專案的時區，請在 Apps Script 的「專案設定」確認為 `Asia/Taipei`。

## 花花的照片

把照片放到 `public/v3.jpeg`。沒有照片時頁面仍可使用，只是照片的位置會是空的。

## 檔案說明

- `src/pages/index.astro`：首頁（表單、與 Apps Script 的讀寫、Three.js 場景、兩餐間隔曲線圖）。
- `public/service-worker.js`：同源資源的離線快取。
- `public/.nojekyll`：讓 GitHub Pages 不經 Jekyll 處理。
- `.github/workflows/deploy.yml`：GitHub Pages 自動部署。
- `backend/Code.gs`：Apps Script 後端。

## 為什麼兩邊都能用

GitHub Pages 的網址有子路徑（`/<repo 名稱>/`），Cloudflare Pages 沒有。
首頁的 `<script>` 與 `<style>` 都加了 `is:inline`，Astro 會原樣輸出而不打包成 `/_astro/` 下的檔案，
圖片與 service worker 也用相對路徑，所以不需要設定 `base`。
之後如果把樣式或腳本拆成 Astro 元件並讓 Astro 打包，就要在 `astro.config.mjs` 依部署位置設定 `base`。
