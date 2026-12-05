---
trigger: glob
globs: "supabase/functions/**"
---

# Edge Functions、雙通道推播與排程規範（Deno）

## 1. `send-push` 雙通道推播器
- 接收事件類型（如 `new_invite`, `chat_message`, `voting_deadline`, `event_confirmed`, `event_reminder`）、`event_id`、目標使用者清單與訊息內容。
- 發送前必同時過濾：
  1. `profiles.notification_prefs` 中對應事件類型是否開啟。
  2. `event_participants.is_muted` 是否為 `FALSE`（單一活動靜音）。
- 依 `device_tokens.channel` 分流發送：
  - `'fcm'`：使用 Firebase Service Account 簽發 OAuth Token 呼叫 FCM HTTP v1 API。
  - `'web_push'`：使用 VAPID 公私鑰發送標準 Web Push（相容 iOS 16.4+ Safari PWA）。
- 若 FCM 回傳 `UNREGISTERED` 或 Web Push 回傳 HTTP `404`/`410`，自動從 `device_tokens` 刪除該失效裝置紀錄。

## 2. `cron-event-scheduler` 排程器（由 `pg_cron` 每 5 分鐘呼叫）
- **到期投票掃描**：找出 `mode = 'poll'`、`status = 'voting'` 且 `voting_deadline <= now()` 的活動：
  - 若 `min_participants` 與 `target_participants` 皆為 NULL，或 `expected_duration_minutes` 為 NULL（自訂時長）：不自動成團，僅推播通知主揪手動拍板（並標記避免重複通知）。
  - 否則依 30 分鐘熱力圖找連續達 `expected_duration_minutes` 之最高票區間，優先滿足 `target_participants`，次之滿足 `min_participants`；達標即自動成團、寫入 `system` 訊息並推播全員；皆未達標則通知主揪。
- **行前提醒掃描**：針對 `status = 'confirmed'` 活動，比對 `final_start_at` 與 `reminder_offsets_minutes`，凡未記錄於 `sent_reminder_offsets` 且已進入提醒時間窗者，發送推播並立刻更新 `sent_reminder_offsets` 防重複發送。

## 3. `bot-gateway`（未來 Discord 機器人預留）
- 建立驗證骨架，以獨立環境變數 `BOT_API_KEY` 驗證請求，暫不實作 Discord 指令邏輯。