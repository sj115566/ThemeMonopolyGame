# 安全修正說明與待決策事項 (fix/cloud-crash-xss-worker)

> 本分支**未部署**任何東西（gh-pages / Cloudflare Worker / Firebase 規則皆未變動）。

## 1. Cloudflare Worker 部署所需設定

| 名稱 | 類型 | 必填 | 說明 |
|---|---|---|---|
| `GEMINI_API_KEY` | secret | 是（用 AI 文字/看圖功能時） | `npx wrangler secret put GEMINI_API_KEY` |
| `ELEVENLABS_API_KEY` | secret | 否 | 未設定時音效/音樂請求回 503 |
| `WORKER_API_KEY` | secret | **是** | 自訂長隨機字串（例如 `openssl rand -hex 32`）。未設定時 Worker 一律回 503（fail-closed） |
| `ALLOWED_ORIGINS` | var | **是** | 逗號分隔，不含結尾斜線，例如 `https://<正式網域>,http://localhost:5173`。未設定時瀏覽器跨域請求一律 403 |

前端（教師工具）：在「⚙️ AI 設定」新增的「Worker 存取金鑰 (x-api-key)」欄位填入與 `WORKER_API_KEY` 相同的值；會存在瀏覽器 LocalStorage (`AI_PROXY_KEY`) 並以 `x-api-key` header 送出。

行為變更：
- `Access-Control-Allow-Origin: *` 已移除，只回傳白名單中的 Origin，並帶 `Vary: Origin`。
- OPTIONS preflight 回 204（白名單內）/ 403（白名單外）。
- 金鑰比對使用 SHA-256 後常數時間比對。
- Gemini 金鑰改由 `x-goog-api-key` header 傳遞（不再放 URL query）。
- 上游錯誤回 502，不回傳內部錯誤訊息。

**部署順序建議**：先設定 secrets 與 `ALLOWED_ORIGINS` → 部署 Worker → 通知教師在工具內填入 Worker 存取金鑰。部署後舊版前端（沒帶 x-api-key）會收到 401。

限制：`WORKER_API_KEY` 是「教師共用的存取碼」，存於教師瀏覽器，任何拿到它的人仍可呼叫 Worker。它擋的是「任何人都能用你的額度」的公開代理問題，不等同於個人身分驗證。若要更強，請見下方方案 A（以 Firebase ID Token 驗證）。

## 2. 教師 Google 登入 + RTDB 動態白名單（已實作，尚未上線）

`ZBP` 硬編碼代碼已完全移除。教師工具改為 **Google 登入**（`signInWithPopup`，`prompt: select_account`），學生端 `index.html` 不變（匿名登入）。

### 角色與流程
| 角色 | 判定 | 可做的事 |
|---|---|---|
| 訪客 | 未登入 | 瀏覽 / 編輯本機草稿，不能發佈 |
| 未開通 | Google 已登入、不在白名單 | 在登入列填「稱呼／學校」送出申請 → 寫入 `/teacher_requests/{uid}`（只能寫自己的；可重新送出） |
| 審核中 | 已有申請 | 看到已送出狀態，可修改後重送 |
| 教師 | `/teachers/{uid} === true` | 發佈 / 編輯 / 刪除主題；上傳檔案到 `themes/{uid}/...` |
| 最高管理者 | `uid === ADMIN_UID` | 以上全部 + 頁面內「待審核申請 (N)」核准 / 拒絕、「已開通教師」停權 |

所有權限判斷的**真正防線是 Firebase Rules**；前端角色只決定 UI 顯示。

### 上線前要做的事（只需替換一個值）
1. **查自己的 UID**：先用新版教師工具以 Google 登入一次（此時尚未套用新規則也可以），再到 Firebase Console → **Authentication → Users**，找到自己的 Email，複製「使用者 UID」欄。
2. **備份舊規則**：Console → Realtime Database → 規則，整段複製存檔；Storage → 規則，同樣存檔；Realtime Database → 資料 → ⋮ → 匯出 JSON。
3. **確認 Auth 設定**：Authentication → Sign-in method 啟用 **Google**，並**保持「匿名」啟用**（學生端需要）；Settings → Authorized domains 需包含 `zbp.monopolygames.cloud-ip.cc`（及 `sj115566.github.io`、`localhost` 若會用到）。
4. **貼規則**：把 `database.rules.json` 內容貼到 RTDB 規則編輯器，用「全部取代」把 `REPLACE_WITH_ADMIN_UID` 換成步驟 1 的 UID（共 11 處）→ 發佈。`storage.rules` 不含 UID，直接貼上發佈。
5. **前端管理面板**：在 GitHub repo → Settings → Secrets 新增 `ADMIN_UID`（同一個 UID），`deploy.yml` 會以 `VITE_ADMIN_UID` 注入 build；未設定時前端只是看不到審核面板，不影響安全性。
6. **冒煙測試**：管理者登入 → 用另一個 Google 帳號送申請 → 管理者核准 → 該教師發佈測試主題、上傳一張圖 → 無痕視窗以學生身分遊玩並看排行榜 → 管理者停權 → 確認該教師無法再發佈。失敗時把步驟 2 的備份貼回即可（Console 不受規則限制，不會把自己鎖在外面）。

### 主題擁有權與資料一致性
- `available_themes/{themeId}` 新增 `ownerUid`。**管理者**可寫任何主題（含沒有 `ownerUid` 的舊主題）；**一般教師**只能建立新主題（`ownerUid` 必須是自己）或修改 / 刪除自己擁有的主題，`themes/` 與 `questions/` 依同一個 `ownerUid` 判定。舊主題（無 `ownerUid`）只有管理者能修改，管理者重新發佈後即寫入擁有者。
- 發佈與刪除都改為單次 `db.ref().update({...})` multi-path 寫入，三個節點全部成功或全部失敗，不再留下殘檔。
- 主題 ID 限 `^[A-Za-z0-9_-]{1,64}$`（前端與規則同時檢查）。既有不符格式的舊主題仍可讀取與刪除，但無法再以相同 ID 重新發佈，需改用新 ID。

- 寫入：Google 登入 + `email_verified` + 路徑必須是 `themes/{自己的 uid}/**`。
- 類型 / 大小：圖片 `image/png|jpeg|gif|webp` ≤ **2MB**；音訊 `audio/mpeg`（AI 生成音效 / 背景音樂）≤ **10MB**。**不放行 GLB / 其他類型**（教師工具目前沒有上傳 3D 模型，3D 模型以網址填入）。
- Storage 只開放 `get`（下載單一檔案），不開放 `list`，避免列舉整個 bucket。
- **⚠️ 已知風險（M2，架構限制）**：
  1. Storage 規則讀不到 RTDB 的 `/teachers` 白名單，因此**任何已驗證的 Google 帳號（含未開通、已停權的教師）都能上傳到自己的 `themes/{uid}/` 資料夾**，數量不限（單檔受大小限制）。
  2. `contentType` 由用戶端宣告，規則無法檢查實際位元組，可把任意內容標成 `image/png` 上傳（因完整比對 MIME，無法上傳 `text/html`/`svg`，XSS 風險低，但仍可能被用來免費託管檔案或灌爆用量）。
  3. 上傳的檔案不會影響主題庫或他人檔案（RTDB 規則限教師、路徑限本人）。
- **未來進階解法**（擇一或組合）：
  - **Custom claims**：管理者核准時由 Cloud Function / Admin SDK 為教師設定 `teacher: true` claim，停權時移除；`storage.rules` 改檢查 `request.auth.token.teacher == true`（教師需重新登入或強制刷新 token 才生效）。
  - **Cloud Function 觸發器**：監聽 `/teachers/{uid}` 變更自動同步 claim；監聽 Storage `onFinalize` 檢查檔案魔數（magic bytes）與每人配額，不合規即刪除。
  - **Firebase App Check**（reCAPTCHA Enterprise）：限制只有正式網站能呼叫 Storage / RTDB，擋掉腳本直接濫用。
  - **預算與用量警示**：在 Google Cloud Billing 設定預算警示，並在 Console 監控 Storage 用量；必要時設定 Storage 生命週期規則清除過舊檔案。
- 已知取捨（原說明）：Storage 規則讀不到 RTDB 白名單，因此「未開通但已驗證的 Google 帳號」理論上可以上傳到**自己的**資料夾（教師工具 UI 會先擋）；不影響主題庫與其他人的檔案。若要完全封閉，需改用 custom claims（Admin SDK）或 Firestore 白名單。
- 舊主題素材（`themes/{themeId}/...`）仍公開可讀；新上傳一律在 `themes/{uid}/{themeId}/...`。
- 注意：預設的 `loading_bear.gif`（4.7MB）超過 2MB，若教師以網址形式重新上傳大型 GIF 會被拒，工具會顯示清楚的大小提示。

## 3. XSS 修正原則
- 玩家/雲端/AI 資料一律以 `textContent`、`createElement`、屬性 API（`img.src`、`input.value`）寫入；無法避免 innerHTML 模板時使用 `src/security.js` 的 `escapeHtml()`。
- 不再以 inline `onclick="fn('${資料}')"` 拼接資料，改用 `addEventListener`。
- 教師工具匯出 `theme.js` / `theme_list.js` 時，字串常值改用 `jsString()`（JSON.stringify），避免名稱含引號時產生可執行的注入程式碼。
- 本地 `public/modules/theme_list.js` 的 `description` 屬 repo 內可信內容，仍允許 `<b><i>` 排版；雲端主題描述一律純文字。

## 4. 本機驗證方式
```sh
npm test            # escapeHtml / jsString 與 Worker CORS/鑑權/preflight（mock fetch，不連任何外部 API）
# Firebase 規則：以 Emulator（demo- 專案，不連正式環境）+ @firebase/rules-unit-testing 驗證
npx vite build
```
