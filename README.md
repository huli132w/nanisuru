# Nanisuru

給朋友與同學之間使用的群組揪團與活動協調工具，支援即時聊天、活動投票／成團排程，以及跨平台即時推播通知。

* **網頁版 / iOS PWA 網址**：https://nanisuru.yu95454545.workers.dev
* **Android 最新安裝檔下載**：https://github.com/huli132w/nanisuru/releases/latest

---

## 安裝與使用方式

### Android（推薦安裝 APK，支援原生系統推播）

1. 用手機瀏覽器開啟 [最新版本發佈頁（Releases）](https://github.com/huli132w/nanisuru/releases/latest)。
2. 展開頁面上方的 **Assets**，點擊下載副檔名為 `.apk` 的安裝檔。
3. 點開下載好的 `.apk` 進行安裝；若系統跳出「不明來源應用程式」提示，請在設定中允許瀏覽器安裝未知應用程式。
4. 開啟 **Nanisuru**，使用 Google 帳號登入後，前往 **個人設定** 點擊 **「開啟此裝置推播通知」** 並允許系統權限即可。

> **日後更新方式**：
> * **App 內直接更新**（需安裝含內建更新功能的版本）：開啟 App 偵測到新版會自動彈出詢問視窗，或隨時前往 **個人設定 → 檢查更新** 直接下載並覆蓋安裝（首次使用 App 內更新時，依提示允許 Nanisuru 安裝應用程式即可）。
> * **手動更新**：也可直接下載最新版 `.apk` 覆蓋安裝，**不需要先移除舊版**，登入狀態與資料都會保留。

---

### iPhone / iOS（安裝 PWA 主畫面應用程式）

> 注意：iOS 系統僅支援透過 **Safari** 加入主畫面後的 PWA 接收推播通知（需 iOS 16.4 以上版本）。

1. 使用 **Safari** 瀏覽器開啟網址：https://nanisuru.yu95454545.workers.dev
2. 點擊底部工具列中間的 **「分享」** 圖示（方框加上向上箭頭）。
3. 往下滑並點選 **「加入主畫面」** → 點擊右上角 **「新增」**。
4. 回到手機桌面，點擊剛建立的 **Nanisuru** 圖示開啟 App。
5. 登入 Google 帳號後，前往 **個人設定** 點擊 **「開啟此裝置推播通知」** 並允許權限即可。

> **日後更新方式**：網頁版與 iOS PWA 會自動同步最新版本，重新開啟 App 即可取得更新，不需手動重新安裝。

---

### 電腦版

直接使用 Chrome、Edge 或 Safari 開啟 https://nanisuru.yu95454545.workers.dev 即可登入使用，同樣支援瀏覽器桌面推播。

---

## 更新紀錄（Changelog）

最新發佈版本、完整更新內容與各版 APK 檔案皆會即時同步於 [GitHub Releases](https://github.com/huli132w/nanisuru/releases)。

### v1.0.0（2026-12-13）
* 正式發佈 Nanisuru 跨平台版本（Cloudflare 網頁／iOS PWA 與 Android 原生簽章 APK）。
* 支援 Google OAuth 登入（含 Android 原生外部瀏覽器跳轉與 Deep Link 回呼）。
* 支援雙軌開團（時段投票熱力圖／即時名額 +1）、好友名單與邀請連結加入、成員管理及活動內即時聊天室。
* 整合雙通道推播通知（Android FCM 與 Web Push），支援聊天訊息、建團邀請與成團通知，並提供個別活動靜音設定。
* 啟用背景定時排程，自動處理活動時間提醒與投票截止狀態更新。