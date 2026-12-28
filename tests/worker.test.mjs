// Cloudflare Worker 單元測試：以 mock fetch 取代上游 API，絕不連線 Gemini / ElevenLabs。
import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import worker, { timingSafeEqual, parseAllowedOrigins, resolveCorsOrigin } from '../worker/src/index.js';

const ORIGIN = 'https://game.example';
const ENV = {
    ALLOWED_ORIGINS: `${ORIGIN}/, http://localhost:5173`,
    WORKER_API_KEY: 'test-key-not-real',
    GEMINI_API_KEY: 'fake-gemini',
    ELEVENLABS_API_KEY: 'fake-eleven',
};

let realFetch, upstreamCalls;
beforeEach(() => {
    realFetch = globalThis.fetch;
    upstreamCalls = [];
    globalThis.fetch = async (url, init) => {
        upstreamCalls.push({ url: String(url), init });
        if (String(url).includes('generativelanguage')) {
            return new Response(JSON.stringify({ candidates: [{ ok: true }] }), { status: 200, headers: { 'Content-Type': 'application/json' } });
        }
        return new Response(new Uint8Array([1, 2, 3]), { status: 200 });
    };
});
afterEach(() => { globalThis.fetch = realFetch; });

const post = (headers = {}, body = { type: 'gemini', payload: { contents: [] } }) =>
    new Request('https://worker.example/', { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body) });

test('helpers', async () => {
    assert.deepEqual(parseAllowedOrigins(' https://a.com/ ,http://b:1 ,, '), ['https://a.com', 'http://b:1']);
    assert.equal(resolveCorsOrigin('https://a.com', ['https://a.com']), 'https://a.com');
    assert.equal(resolveCorsOrigin('https://evil.com', ['https://a.com']), null);
    assert.equal(await timingSafeEqual('abc', 'abc'), true);
    assert.equal(await timingSafeEqual('abc', 'abd'), false);
    assert.equal(await timingSafeEqual('abc', 'abcd'), false);
});

test('preflight：白名單 Origin 回 204 + 正確 CORS + Vary', async () => {
    const res = await worker.fetch(new Request('https://worker.example/', { method: 'OPTIONS', headers: { Origin: ORIGIN, 'Access-Control-Request-Method': 'POST', 'Access-Control-Request-Headers': 'content-type,x-api-key' } }), ENV);
    assert.equal(res.status, 204);
    assert.equal(res.headers.get('Access-Control-Allow-Origin'), ORIGIN);
    assert.equal(res.headers.get('Vary'), 'Origin');
    assert.match(res.headers.get('Access-Control-Allow-Headers'), /x-api-key/);
    assert.notEqual(res.headers.get('Access-Control-Allow-Origin'), '*');
});

test('preflight / POST：非白名單 Origin 回 403 且無 ACAO', async () => {
    const pre = await worker.fetch(new Request('https://worker.example/', { method: 'OPTIONS', headers: { Origin: 'https://evil.example' } }), ENV);
    assert.equal(pre.status, 403);
    assert.equal(pre.headers.get('Access-Control-Allow-Origin'), null);
    const res = await worker.fetch(post({ Origin: 'https://evil.example', 'x-api-key': ENV.WORKER_API_KEY }), ENV);
    assert.equal(res.status, 403);
    assert.equal(upstreamCalls.length, 0);
});

test('未設定 ALLOWED_ORIGINS 時瀏覽器請求一律拒絕', async () => {
    const res = await worker.fetch(post({ Origin: ORIGIN, 'x-api-key': ENV.WORKER_API_KEY }), { ...ENV, ALLOWED_ORIGINS: '' });
    assert.equal(res.status, 403);
});

test('未設定 WORKER_API_KEY → 503 (fail-closed)', async () => {
    const res = await worker.fetch(post({ Origin: ORIGIN, 'x-api-key': 'anything' }), { ...ENV, WORKER_API_KEY: '' });
    assert.equal(res.status, 503);
    assert.equal(upstreamCalls.length, 0);
});

test('缺少 / 錯誤金鑰 → 401，且不呼叫上游', async () => {
    for (const h of [{}, { 'x-api-key': 'wrong' }, { 'x-api-key': ENV.WORKER_API_KEY + 'x' }]) {
        const res = await worker.fetch(post({ Origin: ORIGIN, ...h }), ENV);
        assert.equal(res.status, 401);
        assert.equal(res.headers.get('Access-Control-Allow-Origin'), ORIGIN);
    }
    assert.equal(upstreamCalls.length, 0);
});

test('正確金鑰 → 代理 Gemini (mock)，金鑰以 header 傳遞而非 URL', async () => {
    const res = await worker.fetch(post({ Origin: ORIGIN, 'x-api-key': ENV.WORKER_API_KEY }), ENV);
    assert.equal(res.status, 200);
    assert.equal(res.headers.get('Access-Control-Allow-Origin'), ORIGIN);
    assert.deepEqual(await res.json(), { candidates: [{ ok: true }] });
    assert.equal(upstreamCalls.length, 1);
    assert.ok(!upstreamCalls[0].url.includes('key='));
    assert.equal(upstreamCalls[0].init.headers['x-goog-api-key'], 'fake-gemini');
});

test('ElevenLabs sfx/music 代理 (mock) 回 audio/mpeg', async () => {
    for (const type of ['elevenlabs-sfx', 'elevenlabs-music']) {
        const res = await worker.fetch(post({ Origin: ORIGIN, 'x-api-key': ENV.WORKER_API_KEY }, { type, payload: {} }), ENV);
        assert.equal(res.status, 200);
        assert.equal(res.headers.get('Content-Type'), 'audio/mpeg');
    }
    assert.equal(upstreamCalls[0].init.headers['xi-api-key'], 'fake-eleven');
});

test('無 Origin (伺服器端呼叫) 仍需金鑰', async () => {
    assert.equal((await worker.fetch(post({}), ENV)).status, 401);
    assert.equal((await worker.fetch(post({ 'x-api-key': ENV.WORKER_API_KEY }), ENV)).status, 200);
});

test('GET → 405、錯誤 JSON → 400、未知 type → 400', async () => {
    assert.equal((await worker.fetch(new Request('https://worker.example/', { headers: { Origin: ORIGIN } }), ENV)).status, 405);
    const bad = new Request('https://worker.example/', { method: 'POST', headers: { Origin: ORIGIN, 'x-api-key': ENV.WORKER_API_KEY }, body: '{not json' });
    assert.equal((await worker.fetch(bad, ENV)).status, 400);
    assert.equal((await worker.fetch(post({ Origin: ORIGIN, 'x-api-key': ENV.WORKER_API_KEY }, { type: 'nope' }), ENV)).status, 400);
});

test('上游拋錯 → 502 且不洩漏內部訊息', async () => {
    globalThis.fetch = async () => { throw new Error('secret internal detail'); };
    const res = await worker.fetch(post({ Origin: ORIGIN, 'x-api-key': ENV.WORKER_API_KEY }), ENV);
    assert.equal(res.status, 502);
    assert.ok(!(await res.text()).includes('secret internal detail'));
});
