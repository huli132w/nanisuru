---
trigger: model_decision
description: "當任務涉及 Capacitor Android 專案設定、Firebase google-services.json、Android Keystore 簽章、GitHub Actions（自動打包 APK 發佈至 Releases、Supabase 保活排程），或 Cloudflare Pages 部署 PWA 時適用。"
---

# 雙軌打包與 GitHub CI/CD 規範

## 1. Android APK（Capacitor + GitHub Actions）
- Workflow 檔案置於 `.github/workflows/android-release.yml`，觸發條件為推送語意化版本 Tag（如 `v*.*.*`）。
- 禁止將簽章檔與 Firebase 設定檔提交進 Repo，一律由 GitHub Secrets 還原：
  - `ANDROID_KEYSTORE_BASE64`（Base64 編碼的 `.jks`）
  - `ANDROID_KEYSTORE_PASSWORD`、`ANDROID_KEY_ALIAS`、`ANDROID_KEY_PASSWORD`
  - `GOOGLE_SERVICES_JSON_BASE64`（還原至 `android/app/google-services.json`）
  - `VITE_SUPABASE_URL`、`VITE_SUPABASE_PUBLISHABLE_KEY`、`VITE_VAPID_PUBLIC_KEY`、`VITE_GITHUB_REPO`
- 每次編譯須將 Tag 版本號同步寫入 Android `versionName` 並遞增 `versionCode`，產出已簽章 Release APK 自動上傳至對應 GitHub Release 資產頁。

## 2. iOS PWA（Cloudflare Pages）
- 連結 GitHub `main` 分支自動建置（`npm run build`，輸出目錄 `dist`）。
- 必配置 SPA Fallback（如 `public/_redirects` 設 `/* /index.html 200`），確保邀請連結 `/invite/:code` 直接開啟時不會出現 404。
- PWA `manifest.json` 必設定 `display: "standalone"` 與完整 iOS `apple-touch-icon`，確保加入主畫面後全螢幕運作且支援 Web Push。

## 3. Supabase 保活排程（GitHub Actions，請勿誤刪）
- Workflow 檔案置於 `.github/workflows/supabase-keepalive.yml`，用於避免 Supabase 免費專案因閒置遭自動暫停。
- 觸發條件：每 3 天執行一次（`cron: '0 3 */3 * *'`）並支援手動觸發（`workflow_dispatch`）。
- 執行方式：透過 `curl --fail-with-body` 以 `POST` 呼叫唯讀 RPC `public.keep_alive_ping()`（定義於 `supabase/migrations/0003_keep_alive.sql`，不查詢任何業務資料表），必要 GitHub Secrets 為 `VITE_SUPABASE_URL` 與 `VITE_SUPABASE_PUBLISHABLE_KEY`。
