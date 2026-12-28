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

## 2. 硬編碼管理代碼 `ZBP` 與缺失的 Firebase 規則（未更動，待主人決策）

現況風險：
- `tool_theme_creator.html` 以前端 `prompt()` 比對 `'ZBP'` 決定可否發佈/刪除，任何人看原始碼即可得知。
- 更根本的是 repo 內沒有 Firebase Security Rules；若正式專案的規則是開放寫入，任何人可直接用 Firebase SDK（不經 UI）改寫/刪除 `themes`、`questions`、`available_themes`、竄改排行榜、上傳任意檔案到 Storage。**`ZBP` 本身不是安全邊界。**
- 排行榜 XSS 已在前端修正，但規則不限制寫入時，惡意資料仍可被寫入（只是不再被執行）。

### 方案比較

| 方案 | 做法 | 優點 | 缺點 / 成本 |
|---|---|---|---|
| **A. Firebase Auth（Google 或 Email）+ Security Rules**（建議） | 教師端改用 Google 登入；在 `/admins/{uid}=true`（RTDB）與 custom claim `admin`（Storage）登記教師；套用本分支的 DRAFT 規則。學生端維持匿名登入。 | 真正的伺服器端權限控管；可逐一新增/撤銷教師；排行榜寫入被限制在自己的 uid 並驗證欄位 | 需修改教師工具登入流程；需用 Console/Admin SDK 管理教師名單；Storage claim 需一次性 Admin SDK 腳本 |
| **B. 教師寫入改經 Cloudflare Worker** | Worker 持有服務帳號，驗證教師密碼/金鑰後代為寫入 Firebase；Rules 對前端全面禁止寫 `themes/questions/available_themes` | 前端無寫入權；可順便與 AI 代理共用鑑權 | 需在 Worker 實作 Firebase Admin（REST + 服務帳號 JWT），開發量最大；Storage 上傳也要改走 Worker；密碼仍是共用的 |
| **C. 暫行方案** | (1) 先套用「最小規則」：學生只能寫 `theme_data/$id/players/$uid`（auth.uid === $uid）並驗證欄位；(2) 主題寫入暫時限制為某幾個固定 uid（需教師先固定一個非匿名帳號）或暫時只允許從 Console 操作；(3) `ZBP` 改為不出現在原始碼的值毫無意義（前端比對無法保密），不建議只換密碼 | 可快速擋住排行榜竄改與匿名大量刪除 | 不是完整解；若教師仍用匿名登入，(2) 無法成立 |

### 草稿檔（DRAFT，切勿直接部署）
- `database.rules.json`：學生匿名可讀主題/題目，只能寫自己的 `players/{uid}`（欄位型別/長度驗證）；主題相關寫入需「非匿名登入 + `/admins/{uid} === true`」。
- `storage.rules`：`themes/**` 公開可讀；寫入需非匿名 + custom claim `admin == true`，限制檔案大小與類型。

**為何必須搭配 Auth 調整**：目前教師工具也是 `signInAnonymously()`。若直接部署草稿規則，教師的發佈、刪除、上傳全部會被拒絕（功能中斷）。必須先讓教師以非匿名帳號登入並登記 admin，才能上線。repo 沒有 `firebase.json`，因此 `firebase deploy` 不會意外帶上這兩個檔案。

## 3. XSS 修正原則
- 玩家/雲端/AI 資料一律以 `textContent`、`createElement`、屬性 API（`img.src`、`input.value`）寫入；無法避免 innerHTML 模板時使用 `src/security.js` 的 `escapeHtml()`。
- 不再以 inline `onclick="fn('${資料}')"` 拼接資料，改用 `addEventListener`。
- 教師工具匯出 `theme.js` / `theme_list.js` 時，字串常值改用 `jsString()`（JSON.stringify），避免名稱含引號時產生可執行的注入程式碼。
- 本地 `public/modules/theme_list.js` 的 `description` 屬 repo 內可信內容，仍允許 `<b><i>` 排版；雲端主題描述一律純文字。

## 4. 本機驗證方式
```sh
npm test            # escapeHtml / jsString 與 Worker CORS/鑑權/preflight（mock fetch，不連任何外部 API）
npx vite build
```
