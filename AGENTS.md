# 專案總綱：學生揪團 App（熟人私密圈）

## 1. 溝通與開發原則
- 一律使用「台灣繁體中文」回覆、撰寫說明與介面文案；程式碼識別字與註解使用英文。
- 禁止腦補未定義的資料表欄位或私自更改技術棧；若需求出現歧義，先列出缺口向使用者確認再動工。
- 修改程式碼後，必須執行對應的型別檢查（`tsc --noEmit`）或建置驗證，確認無錯誤再回報完成。
- 嚴禁將任何金鑰、`.jks` 簽章檔、`google-services.json` 或私密憑證寫死於程式碼或提交至 Git。

## 2. 鎖定技術棧（禁止自行更換）
- **前端**：React + Vite + TypeScript + Tailwind CSS
- **跨平台交付**：雙軌交付 — Android 透過 Capacitor + GitHub Actions 自動編譯簽章 `.apk` 發佈至 GitHub Releases；iOS 透過 Cloudflare Pages 部署為 PWA。
- **後端與資料庫**：Supabase（PostgreSQL、Google OAuth 登入、Realtime 即時通訊、`pg_cron` 排程、Edge Functions）。
- **推播系統**：由 Supabase Edge Functions **自管雙通道**（Android 走 Firebase FCM v1 API；iOS PWA 走 Web Push VAPID），不使用第三方推播閘道。

## 3. 核心產品規格與不變規則（Domain Invariants）
- **社交邊界（熟人私密圈）**：採「好友名單 ＋ 邀請連結」混合，無公開探索牆；未受邀者不可存取活動詳情與聊天紀錄。
- **雙軌開團模式**：
  1. **投票模式（`poll`）**：主揪設日期範圍、備註、選填條件（必須人數、期望人數、截止時間、預計活動時長／自訂）。成員可登記多筆自由起訖區間，系統轉為 30 分鐘格熱力圖（深淺色＋人數＋點擊看名單）。
  2. **即時模式（`instant`）**：鎖定單一時段與地點，名額上限可選填，成員一鍵「+1」報名，額滿自動鎖團。
- **投票拍板邏輯**：
  - 截止前只要主揪同意，皆可手動拍板定案。
  - 若有截止時間且設有門檻與固定預計時長：到期優先取「達期望人數且連續達該時長之最高票」自動成團；其次取「達必須人數之最高票」；未達標或「未設門檻／活動時長設為自訂」者，一律不自動成團，改推播提醒主揪手動拍板。
- **首頁大公布欄**：以卡片牆呈現受邀與參與中活動，每張卡片必顯示「活動名稱、地點、時段（或投票狀態）、發起人」。
- **聊天與通知**：每個活動內建即時聊天室；支援全域個人通知偏好設定（`notification_prefs`）＋ 單一活動獨立靜音（`is_muted`）；主揪建團時可勾選行前提醒時間。
- **未來擴充預留（勿移除）**：保留 `user_default_availabilities`（個人常用空檔）與 `profiles.discord_user_id`、`events.discord_thread_id`、`bot-gateway` 介面，供未來擴充個人預設時段與 Discord 機器人。

## 4. 單一真相來源與架構防呆
- 資料庫 Schema 變更後，必須重新產生 `src/types/database.types.ts`；禁止手動編輯該自動生成檔。
- 涉及防超賣搶位、邀請碼加入、熱力圖統計與拍板成團，一律透過 PostgreSQL RPC 執行，禁止前端直接對敏感欄位下 `UPDATE`。