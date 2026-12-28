// 純演算法 (零 AI) 海陸分割 / 高度場 / ultra-low 頂點色烘焙單元測試 (不需要 WebGL / 瀏覽器)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
    normalizeRgb,
    rgbToHex,
    clampWaterThreshold,
    findBorderWaterSeed,
    borderFloodFill,
    majorityFilter,
    filterLandComponents,
    detectFullBleed,
    smoothMask,
    chamferDistance,
    roundedRectField,
    sobelEdges,
    computeIslandField,
    sampleField,
    bakeLambertVertexColors,
    normalizeScene3dConfig,
    SEA_FLOOR_Y,
} from '../src/island_mask.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const W = 48;
const H = 48;
/** 依 (x, y) → [r,g,b] 產生 RGBA 測試圖 */
function makeImage(fn, w = W, h = H) {
    const px = new Uint8ClampedArray(w * h * 4);
    for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
            const [r, g, b, a = 255] = fn(x, y);
            const i = (y * w + x) * 4;
            px[i] = r; px[i + 1] = g; px[i + 2] = b; px[i + 3] = a;
        }
    }
    return px;
}
const SEA = [70, 150, 210];
const SAND = [235, 210, 150];
const GRASS = [90, 170, 80];
const LAKE = [60, 140, 215];
const FRAME = [150, 200, 140];
const inCircle = (x, y, cx, cy, r) => (x - cx) ** 2 + (y - cy) ** 2 <= r * r;
const frac = (mask) => mask.reduce((a, b) => a + b, 0) / mask.length;

test('normalizeRgb / rgbToHex: waterSampleColor 接受 hex、陣列、物件並夾到 0..255', () => {
    assert.deepEqual(normalizeRgb('#3ec6bc'), [0x3e, 0xc6, 0xbc]);
    assert.deepEqual(normalizeRgb('#abc'), [0xaa, 0xbb, 0xcc]);
    assert.deepEqual(normalizeRgb([12.4, 300, -5]), [12, 255, 0]);
    assert.deepEqual(normalizeRgb({ r: 1, g: 2, b: 3 }), [1, 2, 3]);
    assert.equal(normalizeRgb('blue'), null);
    assert.equal(normalizeRgb(null), null);
    assert.equal(normalizeRgb([1, 2]), null);
    assert.equal(normalizeRgb(['x', 2, 3]), null);
    assert.equal(rgbToHex([62, 198, 188]), '#3ec6bc');
});

test('clampWaterThreshold: 去背靈敏度限制在 15～90，非數字回預設 46', () => {
    assert.equal(clampWaterThreshold(5), 15);
    assert.equal(clampWaterThreshold(200), 90);
    assert.equal(clampWaterThreshold('60'), 60);
    assert.equal(clampWaterThreshold(undefined), 46);
    assert.equal(clampWaterThreshold('abc'), 46);
});

test('BFS 邊界洪水填充：島內藍色湖泊不會被挖破洞 (舊全域色差會把湖判成海)', () => {
    const px = makeImage((x, y) => {
        if (inCircle(x, y, 24, 24, 4)) return LAKE;
        if (inCircle(x, y, 24, 24, 14)) return GRASS;
        return SEA;
    });
    const water = borderFloodFill(px, W, H, { seedColor: SEA, threshold: 46 });
    assert.equal(water[24 * W + 24], 0, '湖心與外海不連通 → 仍是陸地');
    assert.equal(water[0], 1);
    assert.equal(water[24 * W + 2], 1);
    assert.equal(water[24 * W + 18], 0, '草地');
});

test('BFS 邊界洪水填充：支援漸層海 (相鄰平滑、整體色差大於門檻)', () => {
    // 左→右由深藍漸層到淺青 (兩端色差 ~110，遠大於門檻 46)
    const px = makeImage((x, y) => {
        if (inCircle(x, y, 24, 24, 9)) return SAND;
        const t = x / (W - 1);
        return [Math.round(30 + t * 70), Math.round(90 + t * 80), Math.round(170 + t * 50)];
    });
    const seed = findBorderWaterSeed(px, W, H, { threshold: 46 });
    const water = borderFloodFill(px, W, H, { seedColor: seed.color, threshold: 46, insetPx: seed.insetPx });
    assert.equal(water[2 * W + 2], 1, '最深藍角落');
    assert.equal(water[2 * W + (W - 3)], 1, '最淺青角落也連通成海');
    assert.equal(water[24 * W + 24], 0, '沙島不被漸層吃掉');
});

test('外框內縮採樣：避開裝飾花邊 (taiwaneconomic 型)，海陸不會顛倒', () => {
    const px = makeImage((x, y) => {
        if (x < 3 || y < 3 || x >= W - 3 || y >= H - 3) return FRAME; // 綠色花邊
        if (inCircle(x, y, 24, 24, 10)) return SAND;
        return SEA;
    });
    const seed = findBorderWaterSeed(px, W, H, { threshold: 46 });
    assert.ok(seed.aquatic, '應挑到內側藍海，而不是外圈綠花邊');
    assert.ok(Math.hypot(seed.color[0] - SEA[0], seed.color[1] - SEA[1], seed.color[2] - SEA[2]) < 10);

    const field = computeIslandField(px, W, H, { coords: [{ left: '50%', top: '50%' }] });
    assert.equal(field.mode, 'cutout');
    assert.equal(field.land[24 * W + 24], 1, '島中心是陸地');
    assert.equal(field.land[1 * W + 1], 0, '花邊不是陸地');
    assert.equal(field.land[6 * W + 24], 0, '海是海');
});

test('連通分量過濾：清除角落雲朵與浮水印，保留最大陸塊與含格子的小島', () => {
    const CLOUD = [245, 245, 240];
    const px = makeImage((x, y) => {
        if (inCircle(x, y, 0, 0, 7)) return CLOUD; // 角落雲朵 (貼外框)
        if (inCircle(x, y, 44, 44, 2)) return CLOUD; // 右下浮水印
        if (inCircle(x, y, 22, 22, 10)) return GRASS; // 主島
        if (inCircle(x, y, 40, 12, 2)) return SAND; // 有格子的小島
        if (inCircle(x, y, 10, 38, 2)) return SAND; // 無格子小雜點
        return SEA;
    });
    const field = computeIslandField(px, W, H, {
        coords: [{ left: `${(22 / 47) * 100}%`, top: `${(22 / 47) * 100}%` }, { left: `${(40 / 47) * 100}%`, top: `${(12 / 47) * 100}%` }],
    });
    assert.equal(field.mode, 'cutout');
    assert.equal(field.land[22 * W + 22], 1, '主島保留');
    assert.equal(field.land[12 * W + 40], 1, '有格子的小島保留');
    assert.equal(field.land[3 * W + 3], 0, '角落雲朵移除');
    assert.equal(field.land[44 * W + 44], 0, '浮水印移除');
    assert.equal(field.land[38 * W + 10], 0, '無格子小雜點移除');
    assert.ok(field.removedComponents >= 2);
});

test('filterLandComponents / majorityFilter: 細線雜訊被多數決消除', () => {
    const mask = new Uint8Array(W * H);
    for (let x = 5; x < 40; x++) mask[20 * W + x] = 1; // 1 格寬細線
    const cleaned = majorityFilter(mask, W, H);
    assert.equal(frac(cleaned), 0);
    const blob = new Uint8Array(W * H);
    for (let y = 10; y < 20; y++) for (let x = 10; x < 20; x++) blob[y * W + x] = 1;
    const { land, kept } = filterLandComponents(blob, W, H);
    assert.equal(kept, 1);
    assert.equal(frac(land), frac(blob));
});

test('滿版插畫偵測：外框四色雜亂 (light 型) → full_relief；手動模式可覆寫', () => {
    const quad = makeImage((x, y) => {
        if (x < W / 2 && y < H / 2) return [20, 40, 120];
        if (x >= W / 2 && y < H / 2) return [240, 200, 60];
        if (x < W / 2) return [80, 30, 120];
        return [30, 110, 50];
    });
    const auto = computeIslandField(quad, W, H, {});
    assert.equal(auto.mode, 'full_relief');
    assert.ok(['noisy-border', 'low-water'].includes(auto.reason));
    // 圓角軟邊：中心為陸、四角沉入海面
    assert.ok(auto.weight[24 * W + 24] > 0.99);
    assert.ok(auto.weight[0] < 0.05);
    assert.ok(auto.height[0] <= SEA_FLOOR_Y + 1e-6);

    const forced = computeIslandField(quad, W, H, { islandCropMode: 'cutout' });
    assert.equal(forced.mode, 'cutout');
    assert.equal(forced.reason, 'manual-cutout');

    const island = makeImage((x, y) => (inCircle(x, y, 24, 24, 10) ? SAND : SEA));
    assert.equal(computeIslandField(island, W, H, {}).mode, 'cutout');
    assert.equal(computeIslandField(island, W, H, { islandCropMode: 'full_relief' }).mode, 'full_relief');

    assert.deepEqual(detectFullBleed({ waterFraction: 0.05, borderShare: 1 }), { fullBleed: true, reason: 'low-water' });
    assert.deepEqual(detectFullBleed({ waterFraction: 0.5, borderShare: 0.3 }), { fullBleed: true, reason: 'noisy-border' });
    assert.deepEqual(detectFullBleed({ waterFraction: 0.5, borderShare: 0.9 }), { fullBleed: false, reason: 'island' });
});

test('平滑權重：2 次 smoothing 得到 0..1 連續值，海岸有中間過渡 (無鋸齒斷崖)', () => {
    const mask = new Uint8Array(W * H);
    for (let y = 0; y < H; y++) for (let x = 24; x < W; x++) mask[y * W + x] = 1;
    const w = smoothMask(mask, W, H, 2);
    assert.equal(w[10 * W + 5], 0);
    assert.equal(w[10 * W + 40], 1);
    const edgeVals = [w[10 * W + 22], w[10 * W + 23], w[10 * W + 24], w[10 * W + 25]];
    assert.ok(edgeVals.every(v => v > 0 && v < 1), `海岸應有中間權重: ${edgeVals}`);
    for (let i = 1; i < edgeVals.length; i++) assert.ok(edgeVals[i] > edgeVals[i - 1], '單調遞增');

    // 高度場沿海岸剖面也必須單調、每格落差遠小於舊版 0.6 的硬斷崖
    const island = makeImage((x, y) => (inCircle(x, y, 24, 24, 14) ? GRASS : SEA));
    const f = computeIslandField(island, W, H, {});
    let maxStep = 0;
    for (let x = 4; x < 24; x++) maxStep = Math.max(maxStep, Math.abs(f.height[24 * W + x + 1] - f.height[24 * W + x]));
    assert.ok(maxStep < 0.45, `海岸每格最大落差 ${maxStep.toFixed(3)}`);
    assert.ok(Math.abs(sampleField(f.height, W, H, 0.5, 0.5) - f.height[Math.round(23.5) * W + 24]) < 0.3);
});

test('距離場以 maxDist 正規化：細長島與寬島的山頂高度一致 (不再細長偏矮、寬島偏高)', () => {
    const thin = makeImage((x, y) => (x >= 6 && x < 42 && y >= 20 && y < 28 ? GRASS : SEA));
    const wide = makeImage((x, y) => (x >= 6 && x < 42 && y >= 6 && y < 42 ? GRASS : SEA));
    const ft = computeIslandField(thin, W, H, {});
    const fw = computeIslandField(wide, W, H, {});
    const maxNorm = (f) => f.distNorm.reduce((a, b) => Math.max(a, b), 0);
    assert.ok(Math.abs(maxNorm(ft) - 1) < 1e-6);
    assert.ok(Math.abs(maxNorm(fw) - 1) < 1e-6);
    const { maxDist } = chamferDistance(ft.land, W, H);
    assert.ok(maxDist < fw.maxDist, '原始距離寬島較大，但正規化後一致');
    const peakT = ft.height.reduce((a, b) => Math.max(a, b), -1);
    const peakW = fw.height.reduce((a, b) => Math.max(a, b), -1);
    assert.ok(Math.abs(peakT - peakW) < 0.35, `peak thin=${peakT.toFixed(2)} wide=${peakW.toFixed(2)}`);
});

test('Sobel 邊緣強度：筆觸線條處較強，平塗處為 0，且影響高度微調', () => {
    const px = makeImage((x, y) => {
        if (!inCircle(x, y, 24, 24, 16)) return SEA;
        return (x % 6 < 1) ? [40, 60, 40] : GRASS; // 島上畫了直線筆觸
    });
    const e = sobelEdges(px, W, H);
    assert.ok(e.every(v => v >= 0 && v <= 1));
    const flat = makeImage(() => GRASS);
    assert.ok(sobelEdges(flat, W, H).every(v => v === 0));
    assert.ok(e[24 * W + 24] > 0.2, '筆觸處有邊緣強度');
});

test('waterSampleColor：外框整圈都是陸地色時，吸取的海水色仍能正確分出海陸', () => {
    // 外圈 6 格是綠色厚邊 (非海)，裡面才是海與沙島
    const px = makeImage((x, y) => {
        if (x < 6 || y < 6 || x >= W - 6 || y >= H - 6) return GRASS;
        if (inCircle(x, y, 24, 24, 8)) return SAND;
        return SEA;
    });
    const withSample = computeIslandField(px, W, H, { waterSampleColor: '#4696d2' });
    assert.equal(withSample.mode, 'cutout');
    assert.deepEqual(withSample.seedColor, [0x46, 0x96, 0xd2]);
    assert.equal(withSample.land[24 * W + 24], 1, '沙島是陸地');
    assert.equal(withSample.land[24 * W + 10], 0, '吸取色對應的海被判為海');
    const viaArray = computeIslandField(px, W, H, { waterSampleColor: [70, 150, 210] });
    assert.deepEqual(Array.from(viaArray.land), Array.from(withSample.land));
});

test('roundedRectField：四角圓角軟邊、中心權重 1', () => {
    const { weight, dist, maxDist } = roundedRectField(W, H);
    assert.ok(weight[24 * W + 24] > 0.99);
    assert.ok(weight[0] < 0.01, '角落沉海');
    assert.ok(weight[24 * W + 0] < weight[24 * W + 4], '邊緣漸進');
    assert.ok(maxDist > 10);
    assert.ok(dist[24 * W + 24] > maxDist * 0.95, '中心離邊最遠');
});

test('ultra-low 頂點色烘焙：Lambert 方向光 + 半球光，向陽坡亮、背光坡暗、貼圖用白底', () => {
    const light = {
        sunDir: { x: 1, y: 1, z: 0 },
        sunColor: { r: 1, g: 1, b: 1 },
        sunIntensity: 2.4,
        hemiSky: { r: 0.8, g: 0.9, b: 1 },
        hemiGround: { r: 0.4, g: 0.35, b: 0.3 },
        hemiIntensity: 1.6,
    };
    const s = Math.SQRT1_2;
    const normals = new Float32Array([
        0, 1, 0,     // 平地
        s, s, 0,     // 向陽坡
        -s, s, 0,    // 背光坡
    ]);
    const white = bakeLambertVertexColors(normals, null, light);
    const lum = (i) => white[i * 3] * 0.299 + white[i * 3 + 1] * 0.587 + white[i * 3 + 2] * 0.114;
    assert.ok(lum(1) > lum(0), '向陽坡比平地亮');
    assert.ok(lum(0) > lum(2), '平地比背光坡亮');
    assert.ok(lum(1) - lum(2) > 0.25, '明暗對比足以呈現立體感');
    assert.ok(white.every(v => v >= 0 && v <= 1));

    // 與 bakeAndMergeStaticGroup 相同公式：平地 = (sky*hemi + sun*int*ndl)/π
    const ndl = s; // (0,1,0)·normalize(1,1,0)
    const expectR = Math.min(1, (0.8 * 1.6 + 1 * 2.4 * ndl) / Math.PI);
    assert.ok(Math.abs(white[0] - expectR) < 1e-6);

    const base = new Float32Array([0.5, 0.5, 0.5, 0.5, 0.5, 0.5, 0.5, 0.5, 0.5]);
    const tinted = bakeLambertVertexColors(normals, base, light);
    assert.ok(white[6] < 1, '背光坡未飽和');
    assert.ok(Math.abs(tinted[6] - white[6] * 0.5) < 1e-6, '底色 × 光照');
});

test('normalizeScene3dConfig：未設定 scene3d 的舊雲端主題預設 auto_relief，明確 diorama25d 維持', () => {
    assert.deepEqual(normalizeScene3dConfig(undefined), { mode: 'auto3d', biome: 'auto_relief' });
    assert.deepEqual(normalizeScene3dConfig(null, { hasGlb: true }), { mode: 'glb', biome: 'auto_relief' });
    assert.deepEqual(normalizeScene3dConfig({ allow2D: true }), { allow2D: true, mode: 'auto3d', biome: 'auto_relief' });
    assert.deepEqual(normalizeScene3dConfig({ mode: 'diorama25d', biome: 'diorama25d' }), { mode: 'diorama25d', biome: 'diorama25d' });
    assert.equal(normalizeScene3dConfig({ mode: 'diorama25d' }).biome, 'diorama25d');
    assert.equal(normalizeScene3dConfig({ mode: 'biome', biome: 'snow' }).biome, 'snow');
    assert.equal(normalizeScene3dConfig({ mode: 'auto3d', biome: 'auto_lowpoly' }).biome, 'auto_lowpoly');
});

test('整合檢查：主地形 ultra-low 烘焙、CORS 屬性、教師工具三個零 AI 控制項皆已接線', () => {
    const b3d = fs.readFileSync(path.join(root, 'src/board3d.js'), 'utf8');
    const autoFn = b3d.slice(b3d.indexOf('async _buildAutoImageIsland('), b3d.indexOf('_placeBlueprintLandmarks(landmarks'));
    assert.ok((autoFn.match(/_bakeTerrainLighting\(/g) || []).length >= 3, 'auto_lowpoly / auto_relief 皆烘焙');
    const biomeFn = b3d.slice(b3d.indexOf('async _buildProceduralBiomeIsland('), b3d.indexOf('_createBiomeProp(biomeKey, seed)'));
    assert.ok(biomeFn.includes('_bakeTerrainLighting('), 'biome 主地形也烘焙');
    assert.ok(!/bp\?\.surfaceStyle \|\| \(resolvedScene/.test(b3d), '舊 bp.surfaceStyle 不再蓋掉下拉選單');

    const index = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
    assert.match(index, /<img id="map-bg"[^>]*crossorigin="anonymous"/);
    assert.ok(!index.includes("{ mode: 'diorama25d', biome: 'diorama25d' }"), '舊雲端主題預設不再是 diorama25d');

    const creator = fs.readFileSync(path.join(root, 'tool_theme_creator.html'), 'utf8');
    assert.match(creator, /<img id="map-preview" crossorigin="anonymous"/);
    assert.match(creator, /id="island-water-threshold" min="15" max="90" step="1" value="46"/);
    assert.match(creator, /id="btn-pick-water"/);
    assert.match(creator, /id="btn-clear-water"/);
    assert.match(creator, /<option value="auto">[\s\S]*<option value="cutout">[\s\S]*<option value="full_relief">/);
    assert.match(creator, /id="island-cors-warning"/);
    // 新增 UI 程式碼不得使用原生 alert / confirm / prompt
    const tuning = creator.slice(creator.indexOf('// --- 零 AI 純演算法島嶼輪廓微調'), creator.indexOf('function addManualLandmark()'));
    assert.ok(tuning.length > 1000);
    assert.ok(!/\b(window\.)?(alert|confirm|prompt)\(/.test(tuning));
});
