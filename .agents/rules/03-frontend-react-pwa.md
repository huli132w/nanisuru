---
trigger: glob
globs: "src/**/*.ts, src/**/*.tsx, src/**/*.css"
---

# 前端 React、大公布欄與 PWA 規範

## 1. 效能與型別規範
- 所有 Supabase 查詢必綁定 `src/types/database.types.ts` 型別。
- 採 Mobile-First 響應式版面；優先使用樂觀更新與骨架屏，避免整頁阻塞式 Loading。
- 所有時間從後端讀取 UTC 後，統一於前端轉換為使用者本地時區顯示；送出時轉回 ISO UTC 字串。

## 2. 核心介面要求
- **首頁大公布欄**：採卡片牆（手機雙欄瀑布流／清楚圖釘或狀態標籤），自動呈現所有受邀與參與中活動，每張卡片必含：活動名稱、地點、已定時段（或投票中狀態）、發起人名稱與頭像；頂部提供狀態篩選與快速開團入口。
- **建立活動頁（雙軌切換）**：
  - 共同欄位：標題、地點、備註（多行文字，詳情頁需支援自動辨識網址點擊）、標籤、邀請好友與產生連結。
  - 投票模式：日期範圍、截止時間（選填）、必須／期望人數（選填）、預計活動時長（提供 1h / 2h / 3h 預設選項、「自訂」於同欄展開輸入框並換算分鐘正整數存入 `expected_duration_minutes`，以及「未定（由主揪手動決定，存 `NULL`）」）、行前提醒勾選。
  - 即時模式：單一起訖時段、名額上限（選填）、行前提醒勾選。
- **活動詳情與熱力圖**：
  - 熱力圖直接呼叫 `get_event_heatmap` RPC 渲染 30 分鐘色階格，格內標示人數，點擊單格顯示該時段有空名單。
  - 成員登記空檔採「多筆起訖區間列表」介面（可自由新增／刪除多組區間），提交時呼叫 `replace_my_availabilities` RPC。
- **即時聊天室與靜音**：訂閱 `event_messages` Realtime；頁首提供「靜音此活動」開關（更新 `event_participants.is_muted`）。
- **個人設定頁**：提供頭像展示、自訂暱稱編輯（更新 `profiles.display_name` 並同步更新 `AuthContext` 狀態，讓首頁與聊天室即時顯示新暱稱）、Google 登出、好友代碼複製、各項通知類型獨立開關（更新 `profiles.notification_prefs`）；預留「個人預設空檔」與「綁定 Discord」灰階／即將推出入口。

## 3. 雙平台推播與版本檢查分流
- 使用 `Capacitor.isNativePlatform()` 判斷執行環境：
  - **Android 原生 APK**：註冊 `@capacitor/push-notifications` 取得 FCM Token 寫入 `device_tokens` (`channel: 'fcm'`)；啟動時非同步查詢 GitHub Releases API 比對版號，有新版於首頁顯示輕量更新條。
  - **Web / iOS PWA**：僅於使用者主動點擊「開啟通知」時請求瀏覽器權限並訂閱 Service Worker Web Push，將訂閱 JSON 寫入 `device_tokens` (`channel: 'web_push'`)。

- 本機開發伺服器固定使用 Port 1205（`vite.config.ts` 須設定 `server: { port: 1205, strictPort: true }`）。