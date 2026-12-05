---
trigger: glob
globs: "supabase/migrations/**, **/*.sql"
---

# 資料庫與 RLS 開發規範（PostgreSQL / Supabase）

## 1. 核心 8 張資料表契約（不可任意增刪或改名欄位）
1. `profiles`: `id` (UUID PK), `display_name`, `avatar_url`, `friend_code` (UNIQUE), `discord_user_id` (NULL), `notification_prefs` (JSONB), `created_at`
2. `device_tokens`: `id` (UUID PK), `user_id` (FK), `channel` (`'fcm' | 'web_push'`), `endpoint_or_token` (UNIQUE), `subscription_payload` (JSONB NULL), `updated_at`
3. `friendships`: `user_a_id`, `user_b_id`, `requester_id`, `status` (`'pending' | 'accepted'`), `created_at`；複合主鍵 `(user_a_id, user_b_id)` 並加約束 `user_a_id < user_b_id` 防重複。
4. `events`: `id`, `host_id`, `mode` (`'poll' | 'instant'`), `status` (`'voting' | 'confirmed' | 'cancelled' | 'ended'`), `title`, `location`, `notes`, `tags` (TEXT[]), `invite_code` (UNIQUE), `date_range_start` (DATE NULL), `date_range_end` (DATE NULL), `min_participants` (INT NULL), `target_participants` (INT NULL), `max_participants` (INT NULL), `expected_duration_minutes` (INT NULL), `voting_deadline` (TIMESTAMPTZ NULL), `final_start_at` (TIMESTAMPTZ NULL), `final_end_at` (TIMESTAMPTZ NULL), `reminder_offsets_minutes` (INT[] DEFAULT '{}'), `sent_reminder_offsets` (INT[] DEFAULT '{}'), `discord_thread_id` (TEXT NULL)
5. `event_participants`: `event_id`, `user_id`, `role` (`'host' | 'member'`), `rsvp_status` (`'invited' | 'joined' | 'declined'`), `is_muted` (BOOLEAN DEFAULT FALSE), `joined_at`；複合主鍵 `(event_id, user_id)`。
6. `event_availabilities`: `id`, `event_id`, `user_id`, `start_at` (TIMESTAMPTZ), `end_at` (TIMESTAMPTZ)；約束 `end_at > start_at`。
7. `user_default_availabilities`（預留表）: `id`, `user_id`, `day_of_week` (SMALLINT NULL), `specific_date` (DATE NULL), `start_time` (TIME), `end_time` (TIME)。
8. `event_messages`: `id`, `event_id`, `sender_id` (NULL), `msg_type` (`'text' | 'system'`), `content`, `created_at`。

## 2. 必備安全與併發規範
- 所有時間一律以 UTC (`TIMESTAMPTZ`) 儲存。
- `events`、`event_participants`、`event_availabilities`、`event_messages` 必啟用 RLS，僅允許存在於該活動 `event_participants` 中的成員讀寫。
- 必須實作以下 6 支 RPC（視權限需求使用 `SECURITY DEFINER` 並驗證 `auth.uid()`）：
  - `preview_event_by_code(code)`: 僅回傳標題、地點、模式、主揪暱稱與目前人數，不得洩漏名單或訊息。
  - `join_event_by_code(code)`: 驗證邀請碼後將呼叫者寫入 `event_participants` 並寫入一則系統訊息。
  - `join_instant_event(event_id)`: 必先對該筆 `events` 執行 `SELECT ... FOR UPDATE` 鎖定，檢查 `max_participants`（若非 NULL）防超賣後再報名。
  - `replace_my_availabilities(event_id, slots JSONB)`: 單一交易內清空該使用者於該活動的舊區間並批次寫入新區間。
  - `finalize_poll_event(event_id, start_at, end_at)`: 限主揪呼叫，更新狀態為 `'confirmed'` 並寫入系統訊息。
  - `get_event_heatmap(event_id)`: 將所有成員區間切為 30 分鐘格，回傳每格時間起訖、人數與 `user_ids[]`。