/**
 * ThemeMonopoly AI Proxy (Cloudflare Worker)
 *
 * 需設定的環境變數 / Secrets（切勿寫死在程式碼或 wrangler.toml）：
 *   GEMINI_API_KEY      (secret)  Google Gemini 金鑰
 *   ELEVENLABS_API_KEY  (secret)  ElevenLabs 金鑰（選填，未設定則音效/音樂功能回 503）
 *   WORKER_API_KEY      (secret)  呼叫本 Worker 所需的存取金鑰；前端以 `x-api-key` header 傳送。
 *                                 未設定時一律回 503（fail-closed），避免成為公開代理。
 *   ALLOWED_ORIGINS     (var)     允許的前端來源，逗號分隔，例如：
 *                                 "https://your-domain.example,http://localhost:5173,http://127.0.0.1:5173"
 *                                 未設定時不回傳任何 Access-Control-Allow-Origin（瀏覽器跨域呼叫會被擋下）。
 */

const ALLOWED_METHODS = 'POST, OPTIONS';
const ALLOWED_HEADERS = 'Content-Type, x-api-key';
const MAX_BODY_BYTES = 8 * 1024 * 1024; // 圖片辨識會帶 base64，保留 8MB 上限

export function parseAllowedOrigins(raw) {
    return String(raw || '')
        .split(',')
        .map(s => s.trim().replace(/\/+$/, ''))
        .filter(Boolean);
}

export function resolveCorsOrigin(requestOrigin, allowedList) {
    if (!requestOrigin) return null;
    const origin = requestOrigin.replace(/\/+$/, '');
    return allowedList.includes(origin) ? origin : null;
}

export function buildCorsHeaders(allowedOrigin) {
    const headers = {
        'Vary': 'Origin',
        'Access-Control-Allow-Methods': ALLOWED_METHODS,
        'Access-Control-Allow-Headers': ALLOWED_HEADERS,
        'Access-Control-Max-Age': '600',
    };
    if (allowedOrigin) headers['Access-Control-Allow-Origin'] = allowedOrigin;
    return headers;
}

/** 常數時間字串比對（先以 SHA-256 正規化長度，避免長度與逐字元時間差洩漏） */
export async function timingSafeEqual(a, b) {
    const enc = new TextEncoder();
    const [ha, hb] = await Promise.all([
        crypto.subtle.digest('SHA-256', enc.encode(String(a))),
        crypto.subtle.digest('SHA-256', enc.encode(String(b))),
    ]);
    const va = new Uint8Array(ha), vb = new Uint8Array(hb);
    let diff = 0;
    for (let i = 0; i < va.length; i++) diff |= va[i] ^ vb[i];
    return diff === 0;
}

function json(obj, status, cors) {
    return new Response(JSON.stringify(obj), {
        status,
        headers: { ...cors, 'Content-Type': 'application/json' },
    });
}

async function proxyElevenLabs(endpoint, apiKey, payload, cors) {
    const response = await fetch(endpoint, {
        method: 'POST',
        headers: { 'xi-api-key': apiKey, 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
    });
    if (!response.ok) {
        const errText = await response.text();
        return new Response(errText, { status: response.status, headers: { ...cors, 'Content-Type': 'application/json' } });
    }
    const audioBuffer = await response.arrayBuffer();
    return new Response(audioBuffer, { status: response.status, headers: { ...cors, 'Content-Type': 'audio/mpeg' } });
}

export default {
    async fetch(request, env, ctx) {
        const allowedList = parseAllowedOrigins(env.ALLOWED_ORIGINS);
        const requestOrigin = request.headers.get('Origin');
        const corsOrigin = resolveCorsOrigin(requestOrigin, allowedList);
        const cors = buildCorsHeaders(corsOrigin);

        // 瀏覽器帶了 Origin 但不在白名單 → 直接拒絕（含 preflight）
        if (requestOrigin && !corsOrigin) {
            return json({ error: 'Origin not allowed' }, 403, cors);
        }

        // CORS preflight（不需金鑰；瀏覽器 preflight 不會帶自訂 header）
        if (request.method === 'OPTIONS') {
            return new Response(null, { status: 204, headers: cors });
        }

        if (request.method !== 'POST') {
            return json({ error: 'Method Not Allowed' }, 405, { ...cors, 'Allow': ALLOWED_METHODS });
        }

        // --- 鑑權（fail-closed） ---
        if (!env.WORKER_API_KEY) {
            return json({ error: 'Proxy not configured (WORKER_API_KEY missing)' }, 503, cors);
        }
        const providedKey = request.headers.get('x-api-key') || '';
        if (!providedKey || !(await timingSafeEqual(providedKey, env.WORKER_API_KEY))) {
            return json({ error: 'Unauthorized' }, 401, cors);
        }

        const contentLength = Number(request.headers.get('Content-Length') || 0);
        if (contentLength > MAX_BODY_BYTES) {
            return json({ error: 'Payload too large' }, 413, cors);
        }

        let body;
        try {
            body = await request.json();
        } catch {
            return json({ error: 'Invalid JSON body' }, 400, cors);
        }
        const { type, payload } = body || {};

        try {
            if (type === 'gemini') {
                if (!env.GEMINI_API_KEY) return json({ error: 'GEMINI_API_KEY not configured' }, 503, cors);
                const geminiUrl = 'https://generativelanguage.googleapis.com/v1/models/gemini-2.0-flash:generateContent';
                const response = await fetch(geminiUrl, {
                    method: 'POST',
                    // 以 header 傳遞金鑰，避免金鑰出現在 URL / 日誌中
                    headers: { 'Content-Type': 'application/json', 'x-goog-api-key': env.GEMINI_API_KEY },
                    body: JSON.stringify(payload),
                });
                const data = await response.json();
                return json(data, response.status, cors);
            }

            if (type === 'elevenlabs-sfx' || type === 'elevenlabs-music') {
                if (!env.ELEVENLABS_API_KEY) return json({ error: 'ELEVENLABS_API_KEY not configured' }, 503, cors);
                const endpoint = type === 'elevenlabs-sfx'
                    ? 'https://api.elevenlabs.io/v1/sound-generation'
                    : 'https://api.elevenlabs.io/v1/music';
                return await proxyElevenLabs(endpoint, env.ELEVENLABS_API_KEY, payload, cors);
            }

            return json({ error: 'Invalid proxy type' }, 400, cors);
        } catch (err) {
            // 不回傳內部錯誤細節
            console.error('Proxy error:', err);
            return json({ error: 'Upstream request failed' }, 502, cors);
        }
    },
};
