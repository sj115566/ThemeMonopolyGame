/**
 * 純演算法（零 AI）2D 底圖 → 3D 島嶼高度場分析。
 *
 * 不依賴 three.js / DOM，只吃 RGBA 像素陣列 (Uint8ClampedArray / Uint8Array)，
 * 方便在 Node 單元測試中直接驗證。所有運算都在建島時執行一次（每幀零成本）。
 *
 * 流程：
 *  1. 多圈內縮外框採樣 (預設 4% / 8% / 12%) 找出「主導海水色」群組 → 自動避開裝飾花邊
 *  2. 邊界洪水填充 (BFS Border Flood-Fill)：只把與外框連通、且顏色平滑相近者標為海
 *     (支援漸層海；島內藍色河流、湖泊不會被挖破洞)
 *  3. 3×3 多數決去細線 + 連通分量過濾 (保留最大陸塊 + 含遊戲格子的塊 + 夠大的內海離島)
 *  4. 滿版插畫偵測：海域過少或外框色彩太雜 → 軟邊圓角浮雕島 (Soft-Edge Relief)
 *  5. 2 次 box smoothing → 連續陸地權重 0..1、smoothstep 海岸坡
 *  6. Chamfer 距離場以該圖 maxDist 正規化 + Sobel 邊緣強度 + 色相特徵 → 高度場
 */

export const ISLAND_GRID = 96;
export const DEFAULT_WATER_THRESHOLD = 46;
export const WATER_THRESHOLD_MIN = 15;
export const WATER_THRESHOLD_MAX = 90;
export const FULL_BLEED_WATER_FRACTION = 0.12;
export const FULL_BLEED_BORDER_SHARE = 0.62;
export const ISLAND_CROP_MODES = ['auto', 'cutout', 'full_relief'];

/** 海面高度 (藏在 y=0 海面下形成輪廓) */
export const SEA_FLOOR_Y = -0.46;

export function clampWaterThreshold(v) {
    const n = Number(v);
    if (!Number.isFinite(n)) return DEFAULT_WATER_THRESHOLD;
    return Math.max(WATER_THRESHOLD_MIN, Math.min(WATER_THRESHOLD_MAX, Math.round(n)));
}

export function normalizeCropMode(mode) {
    return ISLAND_CROP_MODES.includes(mode) ? mode : 'auto';
}

/** 接受 '#rrggbb' / '#rgb' / [r,g,b] / {r,g,b}，回傳 [r,g,b] (0..255 整數) 或 null */
export function normalizeRgb(c) {
    if (c == null) return null;
    let r, g, b;
    if (typeof c === 'string') {
        const m = c.trim().match(/^#?([0-9a-f]{3}|[0-9a-f]{6})$/i);
        if (!m) return null;
        let hex = m[1];
        if (hex.length === 3) hex = hex.split('').map(ch => ch + ch).join('');
        r = parseInt(hex.slice(0, 2), 16);
        g = parseInt(hex.slice(2, 4), 16);
        b = parseInt(hex.slice(4, 6), 16);
    } else if (Array.isArray(c) && c.length >= 3) {
        [r, g, b] = c;
    } else if (typeof c === 'object') {
        ({ r, g, b } = c);
    } else {
        return null;
    }
    const out = [r, g, b].map(Number);
    if (out.some(v => !Number.isFinite(v))) return null;
    return out.map(v => Math.max(0, Math.min(255, Math.round(v))));
}

export function rgbToHex(rgb) {
    const c = normalizeRgb(rgb);
    if (!c) return null;
    return '#' + c.map(v => v.toString(16).padStart(2, '0')).join('');
}

export function smoothstep(e0, e1, x) {
    const t = Math.max(0, Math.min(1, (x - e0) / (e1 - e0)));
    return t * t * (3 - 2 * t);
}

const dist3 = (r1, g1, b1, r2, g2, b2) => {
    const dr = r1 - r2, dg = g1 - g2, db = b1 - b2;
    return Math.sqrt(dr * dr + dg * dg + db * db);
};

/** 取得內縮 insetPx 的一圈 (寬 2 格) 外框像素索引 */
export function ringIndices(w, h, insetPx, thickness = 2) {
    const out = [];
    const x0 = insetPx, y0 = insetPx, x1 = w - 1 - insetPx, y1 = h - 1 - insetPx;
    if (x1 - x0 < 4 || y1 - y0 < 4) return out;
    for (let y = y0; y <= y1; y++) {
        for (let x = x0; x <= x1; x++) {
            const dEdge = Math.min(x - x0, y - y0, x1 - x, y1 - y);
            if (dEdge < thickness) out.push(y * w + x);
        }
    }
    return out;
}

/**
 * 在一圈外框像素中找主導顏色群 (mode-seeking)：
 * 以均勻挑出的候選色為中心，計算圈內落在 threshold 內的像素比例，取比例最高者並以成員平均精修。
 */
export function dominantRingColor(pixels, indices, threshold = DEFAULT_WATER_THRESHOLD) {
    const opaque = indices.filter(i => pixels[i * 4 + 3] > 20);
    if (opaque.length === 0) return { color: null, share: 0, count: 0, total: indices.length };
    const tries = Math.min(24, opaque.length);
    let best = null;
    let bestCount = -1;
    for (let k = 0; k < tries; k++) {
        const ci = opaque[Math.floor((k + 0.5) * opaque.length / tries)] * 4;
        const cr = pixels[ci], cg = pixels[ci + 1], cb = pixels[ci + 2];
        let cnt = 0;
        for (const i of opaque) {
            const p = i * 4;
            if (dist3(pixels[p], pixels[p + 1], pixels[p + 2], cr, cg, cb) < threshold) cnt++;
        }
        if (cnt > bestCount) { bestCount = cnt; best = [cr, cg, cb]; }
    }
    // 以成員平均精修中心
    let sr = 0, sg = 0, sb = 0, n = 0;
    for (const i of opaque) {
        const p = i * 4;
        if (dist3(pixels[p], pixels[p + 1], pixels[p + 2], best[0], best[1], best[2]) < threshold) {
            sr += pixels[p]; sg += pixels[p + 1]; sb += pixels[p + 2]; n++;
        }
    }
    const color = n ? [sr / n, sg / n, sb / n] : best;
    return { color, share: bestCount / opaque.length, count: bestCount, total: opaque.length };
}

const isAquaticColor = (c) => Boolean(c) && c[2] >= c[0] * 1.04 && c[2] + c[1] > c[0] * 1.6;

/**
 * 在多個內縮比例中挑選「最像海」的外框圈：主導色比例最高者勝；
 * 比例相近 (>= 90%) 時優先藍綠水色，其次優先內縮較少者。
 */
export function findBorderWaterSeed(pixels, w, h, { insets = [0.04, 0.08, 0.12], threshold = DEFAULT_WATER_THRESHOLD } = {}) {
    const candidates = insets.map((f) => {
        const insetPx = Math.max(0, Math.round(Math.min(w, h) * f));
        const idx = ringIndices(w, h, insetPx);
        const dom = dominantRingColor(pixels, idx, threshold);
        return { insetFrac: f, insetPx, ...dom, aquatic: isAquaticColor(dom.color) };
    }).filter(c => c.color);
    if (candidates.length === 0) return null;
    const topShare = Math.max(...candidates.map(c => c.share));
    const near = candidates.filter(c => c.share >= topShare * 0.9);
    near.sort((a, b) => (Number(b.aquatic) - Number(a.aquatic)) || (a.insetPx - b.insetPx));
    const pick = near[0];
    return {
        color: pick.color.map(v => Math.round(v)),
        share: pick.share,
        insetPx: pick.insetPx,
        insetFrac: pick.insetFrac,
        aquatic: pick.aquatic,
    };
}

/**
 * 邊界洪水填充：從內縮外框圈上與 seedColor 相近的像素出發做 4 向 BFS。
 * 相鄰像素加入條件 (任一成立)：
 *  - 透明 (alpha < 40)
 *  - 與參考海色差 < threshold
 *  - 與目前像素色差 < localThreshold 且與參考海色差 < threshold * gradientSpan (平滑漸層海)
 * 回傳 Uint8Array (1 = 與外圍連通的海水)。外框圈以外 (裝飾花邊) 一律視為海。
 */
export function borderFloodFill(pixels, w, h, {
    seedColor,
    threshold = DEFAULT_WATER_THRESHOLD,
    insetPx = 0,
    localThreshold = null,
    gradientSpan = 2.1,
    seedAnywhere = false,
} = {}) {
    const n = w * h;
    const water = new Uint8Array(n);
    const ref = normalizeRgb(seedColor);
    if (!ref) return water;
    const [rr, rg, rb] = ref;
    const localT = localThreshold ?? Math.max(10, threshold * 0.42);
    const spanT = threshold * gradientSpan;
    // 種子 (≤ n) + 擴散 (≤ n)：2n 足以容納所有入列
    const queue = new Int32Array(n * 2);
    let head = 0, tail = 0;

    const refDist = (i) => {
        const p = i * 4;
        return dist3(pixels[p], pixels[p + 1], pixels[p + 2], rr, rg, rb);
    };
    const push = (i) => { water[i] = 1; queue[tail++] = i; };

    // 外框花邊帶：直接視為海 (不參與擴散起點判斷，以免花邊顏色把海水「染」進陸地)
    if (insetPx > 0) {
        for (let y = 0; y < h; y++) {
            for (let x = 0; x < w; x++) {
                if (x < insetPx || y < insetPx || x >= w - insetPx || y >= h - insetPx) water[y * w + x] = 1;
            }
        }
    }

    const seeds = seedAnywhere
        ? Array.from({ length: n }, (_, i) => i)
        : ringIndices(w, h, insetPx);
    for (const i of seeds) {
        if (pixels[i * 4 + 3] < 40 || refDist(i) < threshold) { water[i] = 1; queue[tail++] = i; }
    }
    while (head < tail) {
        const i = queue[head++];
        const x = i % w;
        const y = (i - x) / w;
        const p = i * 4;
        const cr = pixels[p], cg = pixels[p + 1], cb = pixels[p + 2];
        for (let k = 0; k < 4; k++) {
            let j;
            if (k === 0) { if (x === 0) continue; j = i - 1; }
            else if (k === 1) { if (x === w - 1) continue; j = i + 1; }
            else if (k === 2) { if (y === 0) continue; j = i - w; }
            else { if (y === h - 1) continue; j = i + w; }
            if (water[j]) continue;
            const q = j * 4;
            if (pixels[q + 3] < 40) { push(j); continue; }
            const dRef = dist3(pixels[q], pixels[q + 1], pixels[q + 2], rr, rg, rb);
            if (dRef < threshold) { push(j); continue; }
            const dLocal = dist3(pixels[q], pixels[q + 1], pixels[q + 2], cr, cg, cb);
            if (dLocal < localT && dRef < spanT) push(j);
        }
    }
    return water;
}

/** 3×3 多數決濾波 (去掉 1 格寬的細線、雜點) */
export function majorityFilter(mask, w, h) {
    const out = new Uint8Array(w * h);
    for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
            let sum = 0, cnt = 0;
            for (let dy = -1; dy <= 1; dy++) {
                const ny = y + dy;
                if (ny < 0 || ny >= h) continue;
                for (let dx = -1; dx <= 1; dx++) {
                    const nx = x + dx;
                    if (nx < 0 || nx >= w) continue;
                    sum += mask[ny * w + nx];
                    cnt++;
                }
            }
            out[y * w + x] = sum * 2 > cnt ? 1 : 0;
        }
    }
    return out;
}

/** 4 連通分量標記：回傳 labels (-1 = 背景) 與每個分量的 size / touchesBorder */
export function labelComponents(mask, w, h, borderPx = 1) {
    const n = w * h;
    const labels = new Int32Array(n).fill(-1);
    const comps = [];
    const stack = new Int32Array(n);
    for (let s = 0; s < n; s++) {
        if (!mask[s] || labels[s] !== -1) continue;
        const id = comps.length;
        let size = 0, touches = false, top = 0;
        stack[top++] = s;
        labels[s] = id;
        while (top > 0) {
            const i = stack[--top];
            size++;
            const x = i % w, y = (i - x) / w;
            if (x < borderPx || y < borderPx || x >= w - borderPx || y >= h - borderPx) touches = true;
            if (x > 0 && mask[i - 1] && labels[i - 1] === -1) { labels[i - 1] = id; stack[top++] = i - 1; }
            if (x < w - 1 && mask[i + 1] && labels[i + 1] === -1) { labels[i + 1] = id; stack[top++] = i + 1; }
            if (y > 0 && mask[i - w] && labels[i - w] === -1) { labels[i - w] = id; stack[top++] = i - w; }
            if (y < h - 1 && mask[i + w] && labels[i + w] === -1) { labels[i + w] = id; stack[top++] = i + w; }
        }
        comps.push({ id, size, touchesBorder: touches });
    }
    return { labels, comps };
}

/**
 * 連通分量過濾：保留最大陸塊、含遊戲格子座標的塊、以及「不貼外框且夠大」的離島；
 * 其餘 (角落雲朵、浮水印、海面亮紋) 一律清成海。
 */
export function filterLandComponents(land, w, h, { tileCells = [], borderPx = 1, minIslandFrac = 0.006, minIslandOfLargest = 0.06 } = {}) {
    const { labels, comps } = labelComponents(land, w, h, borderPx);
    const out = new Uint8Array(w * h);
    if (comps.length === 0) return { land: out, kept: 0, removed: 0 };
    const largest = comps.reduce((a, b) => (b.size > a.size ? b : a));
    const keep = new Set([largest.id]);
    for (const t of tileCells) {
        const l = labels[t];
        if (l >= 0) keep.add(l);
    }
    const minSize = Math.max(w * h * minIslandFrac, largest.size * minIslandOfLargest);
    for (const c of comps) {
        if (!c.touchesBorder && c.size >= minSize) keep.add(c.id);
    }
    for (let i = 0; i < w * h; i++) {
        if (labels[i] >= 0 && keep.has(labels[i])) out[i] = 1;
    }
    return { land: out, kept: keep.size, removed: comps.length - keep.size };
}

/** 滿版插畫判定：海域太少，或外框沒有一個佔多數的主導色 */
export function detectFullBleed({ waterFraction, borderShare }) {
    if (!(waterFraction >= FULL_BLEED_WATER_FRACTION)) return { fullBleed: true, reason: 'low-water' };
    if (!(borderShare >= FULL_BLEED_BORDER_SHARE)) return { fullBleed: true, reason: 'noisy-border' };
    return { fullBleed: false, reason: 'island' };
}

/** passes 次 3×3 box blur，回傳 0..1 連續權重 */
export function smoothMask(mask, w, h, passes = 2) {
    let cur = Float32Array.from(mask);
    let nxt = new Float32Array(w * h);
    for (let p = 0; p < passes; p++) {
        for (let y = 0; y < h; y++) {
            for (let x = 0; x < w; x++) {
                let sum = 0, cnt = 0;
                for (let dy = -1; dy <= 1; dy++) {
                    const ny = Math.max(0, Math.min(h - 1, y + dy));
                    for (let dx = -1; dx <= 1; dx++) {
                        const nx = Math.max(0, Math.min(w - 1, x + dx));
                        sum += cur[ny * w + nx];
                        cnt++;
                    }
                }
                nxt[y * w + x] = sum / cnt;
            }
        }
        [cur, nxt] = [nxt, cur];
    }
    return cur;
}

/** 兩次掃描 Chamfer 距離轉換 (陸地格到最近海岸的距離，單位：格) */
export function chamferDistance(land, w, h) {
    const d = new Float32Array(w * h);
    const INF = 1e6;
    for (let i = 0; i < w * h; i++) {
        const x = i % w, y = (i - x) / w;
        const onEdge = x === 0 || y === 0 || x === w - 1 || y === h - 1;
        d[i] = land[i] ? (onEdge ? 0.5 : INF) : 0;
    }
    for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
            const i = y * w + x;
            if (!land[i]) continue;
            let v = d[i];
            if (x > 0) v = Math.min(v, d[i - 1] + 1);
            if (y > 0) v = Math.min(v, d[i - w] + 1);
            if (x > 0 && y > 0) v = Math.min(v, d[i - w - 1] + 1.414);
            if (x < w - 1 && y > 0) v = Math.min(v, d[i - w + 1] + 1.414);
            d[i] = v;
        }
    }
    let maxDist = 0;
    for (let y = h - 1; y >= 0; y--) {
        for (let x = w - 1; x >= 0; x--) {
            const i = y * w + x;
            if (!land[i]) continue;
            let v = d[i];
            if (x < w - 1) v = Math.min(v, d[i + 1] + 1);
            if (y < h - 1) v = Math.min(v, d[i + w] + 1);
            if (x < w - 1 && y < h - 1) v = Math.min(v, d[i + w + 1] + 1.414);
            if (x > 0 && y < h - 1) v = Math.min(v, d[i + w - 1] + 1.414);
            d[i] = v;
            if (v > maxDist) maxDist = v;
        }
    }
    return { dist: d, maxDist };
}

/**
 * 軟邊圓角矩形遮罩 (滿版插畫浮雕島)：回傳每格陸地權重 0..1 與「離圓角邊的距離 (格)」。
 */
export function roundedRectField(w, h, { insetFrac = 0.035, radiusFrac = 0.16, featherFrac = 0.05 } = {}) {
    const weight = new Float32Array(w * h);
    const dist = new Float32Array(w * h);
    const m = Math.min(w, h);
    const inset = m * insetFrac;
    const rad = m * radiusFrac;
    const feather = Math.max(1, m * featherFrac);
    const hx = (w - 1) / 2 - inset, hy = (h - 1) / 2 - inset;
    let maxDist = 0;
    for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
            // 圓角矩形 SDF (負 = 內部)
            const px = Math.abs(x - (w - 1) / 2) - (hx - rad);
            const py = Math.abs(y - (h - 1) / 2) - (hy - rad);
            const outside = Math.hypot(Math.max(px, 0), Math.max(py, 0));
            const sdf = outside + Math.min(Math.max(px, py), 0) - rad;
            const i = y * w + x;
            weight[i] = 1 - smoothstep(-feather, feather * 0.6, sdf);
            dist[i] = Math.max(0, -sdf);
            if (dist[i] > maxDist) maxDist = dist[i];
        }
    }
    return { weight, dist, maxDist };
}

/** 亮度 Sobel 梯度強度，正規化到 0..1 (以 95 百分位數為 1) 並做 1 次平滑 */
export function sobelEdges(pixels, w, h) {
    const luma = new Float32Array(w * h);
    for (let i = 0; i < w * h; i++) {
        const p = i * 4;
        luma[i] = (0.299 * pixels[p] + 0.587 * pixels[p + 1] + 0.114 * pixels[p + 2]) / 255;
    }
    const mag = new Float32Array(w * h);
    const L = (x, y) => luma[Math.max(0, Math.min(h - 1, y)) * w + Math.max(0, Math.min(w - 1, x))];
    for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
            const gx = -L(x - 1, y - 1) - 2 * L(x - 1, y) - L(x - 1, y + 1) + L(x + 1, y - 1) + 2 * L(x + 1, y) + L(x + 1, y + 1);
            const gy = -L(x - 1, y - 1) - 2 * L(x, y - 1) - L(x + 1, y - 1) + L(x - 1, y + 1) + 2 * L(x, y + 1) + L(x + 1, y + 1);
            mag[y * w + x] = Math.hypot(gx, gy);
        }
    }
    const sorted = Float32Array.from(mag).sort();
    const p95 = sorted[Math.floor(sorted.length * 0.95)] || 1;
    const norm = p95 > 1e-4 ? p95 : 1;
    for (let i = 0; i < mag.length; i++) mag[i] = Math.min(1, mag[i] / norm);
    return smoothMask(mag, w, h, 1);
}

/** 依色相 / 飽和度給予微量高度修正：棕岩灰石略抬高、陸地上的水藍色 (河川湖泊) 略下凹 */
export function hueHeightBias(r, g, b) {
    const max = Math.max(r, g, b), min = Math.min(r, g, b);
    const l = (max + min) / 510;
    const s = max === min ? 0 : (max - min) / (255 - Math.abs(max + min - 255));
    if (b > r * 1.15 && b >= g * 0.98 && s > 0.18) return -1; // 河川 / 湖泊
    let hue = 0;
    if (max !== min) {
        if (max === r) hue = ((g - b) / (max - min)) % 6;
        else if (max === g) hue = (b - r) / (max - min) + 2;
        else hue = (r - g) / (max - min) + 4;
        hue *= 60;
        if (hue < 0) hue += 360;
    }
    if (s < 0.16 && l > 0.22 && l < 0.7) return 0.8; // 灰岩
    if (hue >= 18 && hue <= 48 && s > 0.18 && l < 0.58) return 1; // 棕色山岩
    return 0;
}

/** 將格子座標 ({left:'38%', top:'60%'}) 轉成網格索引 */
export function coordsToCells(coords, w, h) {
    return (coords || []).map((c) => {
        const cx = Math.max(0, Math.min(w - 1, Math.round(((parseFloat(c.left) || 50) / 100) * (w - 1))));
        const cy = Math.max(0, Math.min(h - 1, Math.round(((parseFloat(c.top) || 50) / 100) * (h - 1))));
        return cy * w + cx;
    });
}

/**
 * 主入口：由 RGBA 像素算出完整島嶼高度場。
 * @returns {{
 *   mode: 'cutout'|'full_relief', reason: string, gridW: number, gridH: number,
 *   land: Uint8Array, weight: Float32Array, distCells: Float32Array, distNorm: Float32Array,
 *   maxDist: number, height: Float32Array, edge: Float32Array, waterFraction: number,
 *   borderShare: number, seedColor: number[]|null, aquatic: boolean, removedComponents: number
 * }}
 */
export function computeIslandField(pixels, w, h, {
    coords = [],
    waterThreshold = DEFAULT_WATER_THRESHOLD,
    waterSampleColor = null,
    islandCropMode = 'auto',
    elevationScale = 1.0,
} = {}) {
    const n = w * h;
    const thresh = clampWaterThreshold(waterThreshold);
    const cropMode = normalizeCropMode(islandCropMode);
    const sample = normalizeRgb(waterSampleColor);
    const tileCells = coordsToCells(coords, w, h);

    const ringSeed = findBorderWaterSeed(pixels, w, h, { threshold: thresh });
    const seedColor = sample || (ringSeed ? ringSeed.color : null);
    const insetPx = ringSeed ? ringSeed.insetPx : Math.round(Math.min(w, h) * 0.04);
    const borderShare = sample ? 1 : (ringSeed ? ringSeed.share : 0);
    const aquatic = sample ? true : Boolean(ringSeed?.aquatic);

    let water = seedColor
        ? borderFloodFill(pixels, w, h, { seedColor, threshold: thresh, insetPx })
        : new Uint8Array(n);
    // 吸取色但外框完全沒有連通海 (海被整圈陸地包住)：改由全圖相近色起擴散
    if (sample) {
        let inner = 0;
        for (let i = 0; i < n; i++) {
            const x = i % w, y = (i - x) / w;
            if (water[i] && x >= insetPx && y >= insetPx && x < w - insetPx && y < h - insetPx) inner++;
        }
        if (inner < n * 0.02) water = borderFloodFill(pixels, w, h, { seedColor: sample, threshold: thresh, insetPx, seedAnywhere: true });
    }

    let innerTotal = 0, innerWater = 0;
    for (let y = insetPx; y < h - insetPx; y++) {
        for (let x = insetPx; x < w - insetPx; x++) {
            innerTotal++;
            if (water[y * w + x]) innerWater++;
        }
    }
    const waterFraction = innerTotal ? innerWater / innerTotal : 0;

    let mode, reason;
    if (cropMode === 'cutout') { mode = 'cutout'; reason = 'manual-cutout'; }
    else if (cropMode === 'full_relief') { mode = 'full_relief'; reason = 'manual-full-relief'; }
    else {
        const det = detectFullBleed({ waterFraction, borderShare });
        mode = det.fullBleed ? 'full_relief' : 'cutout';
        reason = det.reason;
    }

    let land, weight, distCells, maxDist, removedComponents = 0;
    if (mode === 'cutout') {
        let raw = new Uint8Array(n);
        for (let i = 0; i < n; i++) raw[i] = water[i] ? 0 : 1;
        raw = majorityFilter(raw, w, h);
        // 遊戲格子周圍強制保陸 (半徑約 3 格)，避免棋子落海
        for (const t of tileCells) {
            const cx = t % w, cy = (t - cx) / w;
            for (let dy = -3; dy <= 3; dy++) {
                for (let dx = -3; dx <= 3; dx++) {
                    if (dx * dx + dy * dy > 10) continue;
                    const nx = cx + dx, ny = cy + dy;
                    if (nx >= 0 && nx < w && ny >= 0 && ny < h) raw[ny * w + nx] = 1;
                }
            }
        }
        const filtered = filterLandComponents(raw, w, h, { tileCells, borderPx: Math.max(1, insetPx) });
        land = filtered.land;
        removedComponents = filtered.removed;
        weight = smoothMask(land, w, h, 2);
        const cd = chamferDistance(land, w, h);
        distCells = cd.dist;
        maxDist = cd.maxDist;
    } else {
        const rr = roundedRectField(w, h);
        weight = rr.weight;
        land = new Uint8Array(n);
        for (let i = 0; i < n; i++) land[i] = weight[i] >= 0.5 ? 1 : 0;
        distCells = rr.dist;
        maxDist = rr.maxDist;
    }

    const edge = sobelEdges(pixels, w, h);
    const normBase = Math.max(4, maxDist);
    const distNorm = new Float32Array(n);
    const height = new Float32Array(n);
    const elev = Number.isFinite(Number(elevationScale)) ? Number(elevationScale) : 1.0;
    // 正規化後最高點 dn=1；增益對齊舊版最大山高 (~1.4)，避免整片雪頂
    const peakGain = mode === 'full_relief' ? 0.85 : 1.25;
    for (let i = 0; i < n; i++) {
        const dn = Math.min(1, distCells[i] / normBase);
        distNorm[i] = dn;
        const p = i * 4;
        const r = pixels[p], g = pixels[p + 1], b = pixels[p + 2];
        const luma = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
        const coast = 0.12 + smoothstep(0, 0.22, dn) * 0.34;
        const peak = Math.pow(dn, 1.3) * peakGain * elev;
        const detail = (1 - luma) * 0.18 * elev;
        const ridge = edge[i] * 0.26 * elev * smoothstep(0.05, 0.3, dn);
        const hue = hueHeightBias(r, g, b) * 0.12 * elev;
        const landH = Math.max(0.06, coast + peak + detail + ridge + hue);
        // 2 次 smoothing 後海岸約橫跨 5 格；用寬 smoothstep 讓海面→沙灘→內陸連續爬升
        const s = smoothstep(0.04, 0.96, weight[i]);
        height[i] = SEA_FLOOR_Y + s * (landH - SEA_FLOOR_Y);
    }

    return {
        mode, reason, gridW: w, gridH: h,
        land, weight, distCells, distNorm, maxDist, height, edge,
        waterFraction, borderShare, seedColor, aquatic, removedComponents,
        waterThreshold: thresh, cropMode,
    };
}

/** 雙線性取樣 (u,v ∈ 0..1) */
export function sampleField(field, w, h, u, v) {
    const fx = Math.max(0, Math.min(w - 1, u * (w - 1)));
    const fy = Math.max(0, Math.min(h - 1, v * (h - 1)));
    const x0 = Math.floor(fx), y0 = Math.floor(fy);
    const x1 = Math.min(w - 1, x0 + 1), y1 = Math.min(h - 1, y0 + 1);
    const tx = fx - x0, ty = fy - y0;
    const a = field[y0 * w + x0], b = field[y0 * w + x1];
    const c = field[y1 * w + x0], d = field[y1 * w + x1];
    return (a * (1 - tx) + b * tx) * (1 - ty) + (c * (1 - tx) + d * tx) * ty;
}

/**
 * 靜態 Lambert 方向光 + 半球環境光頂點色烘焙 (與 GLB 合批 bakedLighting 公式一致)。
 * MeshBasicMaterial 會把 map × vertexColor 相乘，因此 ultra-low 也保有山坡明暗。
 * @param {ArrayLike<number>} normals xyz 交錯
 * @param {ArrayLike<number>|null} baseColors rgb 交錯 (null = 白色，給貼圖用)
 * @param {{sunDir:{x,y,z}, sunColor:{r,g,b}, sunIntensity:number, hemiSky:{r,g,b}, hemiGround:{r,g,b}, hemiIntensity:number}} light
 */
export function bakeLambertVertexColors(normals, baseColors, light, out = null) {
    const count = Math.floor(normals.length / 3);
    const colors = out || new Float32Array(count * 3);
    const invPi = 1 / Math.PI;
    const { sunDir, sunColor, sunIntensity, hemiSky, hemiGround, hemiIntensity } = light;
    const sl = Math.hypot(sunDir.x, sunDir.y, sunDir.z) || 1;
    const sx = sunDir.x / sl, sy = sunDir.y / sl, sz = sunDir.z / sl;
    for (let i = 0; i < count; i++) {
        const nx = normals[i * 3], ny = normals[i * 3 + 1], nz = normals[i * 3 + 2];
        const hw = 0.5 * ny + 0.5;
        const ndl = Math.max(0, nx * sx + ny * sy + nz * sz);
        const lr = ((hemiGround.r * (1 - hw) + hemiSky.r * hw) * hemiIntensity + sunColor.r * sunIntensity * ndl) * invPi;
        const lg = ((hemiGround.g * (1 - hw) + hemiSky.g * hw) * hemiIntensity + sunColor.g * sunIntensity * ndl) * invPi;
        const lb = ((hemiGround.b * (1 - hw) + hemiSky.b * hw) * hemiIntensity + sunColor.b * sunIntensity * ndl) * invPi;
        const br = baseColors ? baseColors[i * 3] : 1;
        const bg = baseColors ? baseColors[i * 3 + 1] : 1;
        const bb = baseColors ? baseColors[i * 3 + 2] : 1;
        colors[i * 3] = Math.min(1, br * lr);
        colors[i * 3 + 1] = Math.min(1, bg * lg);
        colors[i * 3 + 2] = Math.min(1, bb * lb);
    }
    return colors;
}

/**
 * 舊雲端主題相容：未設定 scene3d 時預設改為依底圖浮雕島 (auto_relief)；
 * 明確指定 diorama25d / biome / glb 者維持原樣。
 */
export function normalizeScene3dConfig(scene3d, { hasGlb = false } = {}) {
    if (!scene3d || typeof scene3d !== 'object') {
        return { mode: hasGlb ? 'glb' : 'auto3d', biome: 'auto_relief' };
    }
    if (scene3d.biome) return scene3d;
    if (scene3d.mode === 'diorama25d') return { ...scene3d, biome: 'diorama25d' };
    if (scene3d.mode) return scene3d; // auto3d / biome / glb：沿用原本行為
    return { ...scene3d, mode: hasGlb ? 'glb' : 'auto3d', biome: 'auto_relief' };
}
