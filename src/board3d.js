import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import {
    ISLAND_GRID,
    DEFAULT_WATER_THRESHOLD,
    computeIslandField,
    sampleField,
    smoothstep,
    normalizeRgb,
    bakeLambertVertexColors,
    normalizeScene3dConfig,
} from './island_mask.js';

export { normalizeScene3dConfig };

const DEFAULT_CAM_POS = new THREE.Vector3(0, 16.5, 16.5);
const DEFAULT_CAM_TARGET = new THREE.Vector3(0, 0.5, 0);
const _tmpVec3 = new THREE.Vector3();
const _tmpMat4 = new THREE.Matrix4();
const _tmpQuat = new THREE.Quaternion();
const _tmpScale = new THREE.Vector3();
const _tmpPos = new THREE.Vector3();
const _tmpCol = new THREE.Color();
const _zeroScale = new THREE.Vector3(0, 0, 0);
const _unitScale = new THREE.Vector3(1, 1, 1);

export const QUALITY_ORDER = ['ultra-low', 'low', 'medium', 'high'];

export const QUALITY_PRESETS = {
    'ultra-low': {
        label: '極致省電（舊機）',
        maxPixelRatio: 0.75,
        antialias: false,
        shadows: false,
        shadowMapSize: 0,
        toneMapping: 'none',
        materialMode: 'basic', // 預烘焙靜態光照進頂點色，渲染零光照著色器
        fogEnabled: false,
        oceanMode: 'flat',
        oceanSegments: 1,
        skyMode: 'color',
        particlesScale: 0,
        floatingAnim: false,
        rimLight: false,
        tileSegments: 8,
        tileRingMode: 'flat',
        pawnSegments: 10,
        circuitSegs: 6,
        circuitRadial: 4,
        terrainScale: 0.35,
        labelCellW: 160,
        labelCellH: 44,
        labelFontPx: 18,
        idleFps: 0,
        backfaceCull: true,
    },
    low: {
        label: '流暢低畫質',
        maxPixelRatio: 1.0,
        antialias: false,
        shadows: false,
        shadowMapSize: 0,
        toneMapping: 'none',
        materialMode: 'lambert',
        fogEnabled: true,
        oceanMode: 'wave-lambert',
        oceanSegments: 12,
        skyMode: 'dome',
        particlesScale: 0.35,
        floatingAnim: true,
        rimLight: false,
        tileSegments: 10,
        tileRingMode: 'flat',
        pawnSegments: 12,
        circuitSegs: 8,
        circuitRadial: 4,
        terrainScale: 0.55,
        labelCellW: 192,
        labelCellH: 52,
        labelFontPx: 22,
        idleFps: 12,
        backfaceCull: true,
    },
    medium: {
        label: '均衡中畫質',
        maxPixelRatio: 1.25,
        antialias: false,
        shadows: true,
        shadowMapSize: 512,
        toneMapping: 'none',
        materialMode: 'lambert',
        fogEnabled: true,
        oceanMode: 'wave-lambert-flat',
        oceanSegments: 22,
        skyMode: 'dome',
        particlesScale: 0.65,
        floatingAnim: true,
        rimLight: false,
        tileSegments: 12,
        tileRingMode: 'torus',
        pawnSegments: 14,
        circuitSegs: 10,
        circuitRadial: 5,
        terrainScale: 0.75,
        labelCellW: 224,
        labelCellH: 60,
        labelFontPx: 26,
        idleFps: 24,
        backfaceCull: true,
    },
    high: {
        label: '精緻高畫質',
        maxPixelRatio: 1.5,
        antialias: true,
        shadows: true,
        shadowMapSize: 1024,
        toneMapping: 'aces',
        materialMode: 'standard',
        fogEnabled: true,
        oceanMode: 'wave-standard',
        oceanSegments: 32,
        skyMode: 'dome',
        particlesScale: 1.0,
        floatingAnim: true,
        rimLight: true,
        tileSegments: 14,
        tileRingMode: 'torus',
        pawnSegments: 18,
        circuitSegs: 12,
        circuitRadial: 6,
        terrainScale: 1.0,
        labelCellW: 256,
        labelCellH: 68,
        labelFontPx: 30,
        idleFps: 30,
        backfaceCull: false,
    },
};

const ULTRA_LOW_GPU_RE = /adreno\s*(?:\(tm\)\s*)?[234]\d{2}\b|mali-(?:[234]\d{2}|t[678]\d{2})|powervr\s*(?:sgx|ge81|ge8300)|tegra\s*[234]\b|vivante|videocore|gc\d{3,4}/i;
const SOFTWARE_GPU_RE = /swiftshader|llvmpipe|software\s*rasterizer|microsoft\s*basic\s*render|mesa.*soft/i;
const LOW_GPU_RE = /adreno\s*(?:\(tm\)\s*)?5\d{2}\b|mali-g(?:51|52|71|72)\b|apple\s*a(?:8|9|10)\b/i;
const MOBILE_UA_RE = /android|iphone|ipad|ipod|mobile|htc/i;

/**
 * 依硬體資訊 (RAM / CPU 核心數 / WebGL Renderer / 螢幕寬度 / UA) 自動判斷預設 3D 畫質檔位。
 * 純函式，不依賴瀏覽器 DOM，方便在 Node 直接單元測試。
 */
export function detectQualityTier({
    override = null,
    deviceMemory = undefined,
    hardwareConcurrency = undefined,
    rendererString = '',
    viewportWidth = 1024,
    userAgent = '',
} = {}) {
    if (override && QUALITY_PRESETS[override]) return override;

    const gpu = String(rendererString || '');
    const isMobile = MOBILE_UA_RE.test(String(userAgent || '')) || viewportWidth <= 540;

    if (gpu && ULTRA_LOW_GPU_RE.test(gpu)) return 'ultra-low';
    if (typeof deviceMemory === 'number' && deviceMemory > 0 && deviceMemory <= 2) return 'ultra-low';
    if (typeof hardwareConcurrency === 'number' && hardwareConcurrency > 0 && hardwareConcurrency <= 2) return 'ultra-low';

    if (gpu && SOFTWARE_GPU_RE.test(gpu)) {
        return isMobile || viewportWidth <= 540 ? 'ultra-low' : 'low';
    }
    if (gpu && LOW_GPU_RE.test(gpu)) return 'low';

    if (typeof deviceMemory === 'number' && deviceMemory > 0 && deviceMemory <= 4 && isMobile) return 'low';
    if (typeof hardwareConcurrency === 'number' && hardwareConcurrency > 0 && hardwareConcurrency <= 4 && isMobile) return 'low';

    if (isMobile) return 'medium';
    if (typeof deviceMemory === 'number' && deviceMemory > 0 && deviceMemory <= 4) return 'medium';
    return 'high';
}

/**
 * 動態幀時間監控器：追蹤實際活躍渲染幀時間，若舊機持續掉幀自動往下降級，
 * 最低檔位仍嚴重卡頓時通知切回流暢 2D。純邏輯類別，方便單元測試。
 */
export class FramePerfMonitor {
    constructor({
        initialTier = 'medium',
        allowAutoDowngrade = true,
        allowFallback2D = true,
        warmupFrames = 24,
        windowSize = 30,
        downgradeThresholdMs = 52,
        fallbackThresholdMs = 88,
        downgradeStrikesRequired = 2,
        fallbackStrikesRequired = 3,
    } = {}) {
        this.tier = QUALITY_PRESETS[initialTier] ? initialTier : 'medium';
        this.allowAutoDowngrade = Boolean(allowAutoDowngrade);
        this.allowFallback2D = Boolean(allowFallback2D);
        this.warmupFrames = warmupFrames;
        this.windowSize = windowSize;
        this.downgradeThresholdMs = downgradeThresholdMs;
        this.fallbackThresholdMs = fallbackThresholdMs;
        this.downgradeStrikesRequired = downgradeStrikesRequired;
        this.fallbackStrikesRequired = fallbackStrikesRequired;
        this.reset(this.tier);
    }

    reset(tier = this.tier) {
        if (QUALITY_PRESETS[tier]) this.tier = tier;
        this.warmupLeft = this.warmupFrames;
        this.samples = [];
        this.downgradeStrikes = 0;
        this.fallbackStrikes = 0;
        this.lastAvgMs = 0;
        this.fallbackTriggered = false;
    }

    recordFrame(frameMs) {
        if (!this.allowAutoDowngrade || !Number.isFinite(frameMs) || frameMs <= 0 || frameMs > 500) {
            return null;
        }
        if (this.warmupLeft > 0) {
            this.warmupLeft--;
            return null;
        }
        this.samples.push(frameMs);
        if (this.samples.length < this.windowSize) return null;

        const sum = this.samples.reduce((a, b) => a + b, 0);
        const avgMs = sum / this.samples.length;
        const avgFps = avgMs > 0 ? 1000 / avgMs : 60;
        this.lastAvgMs = avgMs;
        this.samples.length = 0;

        const tierIdx = QUALITY_ORDER.indexOf(this.tier);
        if (tierIdx > 0) {
            if (avgMs >= this.downgradeThresholdMs) {
                this.downgradeStrikes++;
                if (this.downgradeStrikes >= this.downgradeStrikesRequired) {
                    const prevTier = this.tier;
                    const nextTier = QUALITY_ORDER[tierIdx - 1];
                    this.reset(nextTier);
                    return { action: 'downgrade', prevTier, nextTier, avgMs, avgFps };
                }
            } else {
                this.downgradeStrikes = 0;
            }
            return null;
        }

        // 已在 ultra-low，若仍持續嚴重卡頓則建議優雅降級 2D
        if (this.allowFallback2D && !this.fallbackTriggered) {
            if (avgMs >= this.fallbackThresholdMs) {
                this.fallbackStrikes++;
                if (this.fallbackStrikes >= this.fallbackStrikesRequired) {
                    this.fallbackTriggered = true;
                    return { action: 'fallback2d', prevTier: this.tier, nextTier: '2d', avgMs, avgFps };
                }
            } else {
                this.fallbackStrikes = 0;
            }
        }
        return null;
    }
}

/**
 * 將 3D 棋子要站的格子索引正規化，規則與 2D drawShadows() 一致：
 * 2D 以 BOARD_COORDINATES[currentSquare] 取座標，取不到 (undefined / 越界 / 非整數) 就不畫。
 * 回傳 -1 代表「不顯示」。
 */
export function resolvePawnSquare(currentSquare, tileCount) {
    const idx = typeof currentSquare === 'string' && currentSquare.trim() !== '' ? Number(currentSquare) : currentSquare;
    if (typeof idx !== 'number' || !Number.isInteger(idx) || idx < 0 || idx >= tileCount) return -1;
    return idx;
}

/**
 * 依「材質 + 頂點屬性組成」把靜態 mesh 分組，供合併 draw call 用。
 * 純函式 (只讀 mesh 描述)，方便在 Node 測試。
 * meshes: [{ materialId, attributes: string[], indexed: boolean, transparent: boolean }]
 * 回傳 Map<key, number[]> (mesh 索引)；不適合合併者 (透明、無材質) 不列入。
 */
export function groupMergeableMeshes(meshes) {
    const groups = new Map();
    meshes.forEach((m, i) => {
        if (!m || m.materialId == null || m.transparent) return;
        const key = `${m.materialId}|${[...m.attributes].sort().join(',')}|${m.indexed ? 'i' : 'n'}`;
        if (!groups.has(key)) groups.set(key, []);
        groups.get(key).push(i);
    });
    return groups;
}

/** 其他玩家棋子的「外觀簽章」：只有格子 / 頭像 / 暱稱改變時才需要重建 3D 棋子 (分數變動不需要)。 */
export function otherPlayersSignature(players = [], tileCount = 0) {
    return players
        .map(p => `${resolvePawnSquare(p.currentSquare, tileCount)}:${p.avatarUrl || ''}:${p.nickname || ''}`)
        .join('|');
}

export const LANDMARK_TYPES = [
    { id: 'castle', label: '🏰 城堡' },
    { id: 'tower', label: '🗼 高塔 / 101' },
    { id: 'lighthouse', label: '🚨 燈塔' },
    { id: 'temple', label: '⛩️ 古廟 / 涼亭' },
    { id: 'factory', label: '🏭 工廠' },
    { id: 'bank', label: '🏦 銀行' },
    { id: 'crystal', label: '💎 發光水晶' },
    { id: 'volcano', label: '🌋 火山' },
    { id: 'pyramid', label: '🔺 金字塔' },
    { id: 'rocket', label: '🚀 火箭 / 太空站' },
    { id: 'train', label: '🚂 小火車' },
    { id: 'house', label: '🏠 小屋' },
    { id: 'windmill', label: '🌬️ 風車' },
    { id: 'boat', label: '⛵ 帆船' },
    { id: 'animal', label: '🐻 吉祥物雕像' },
];

export const BIOME_PRESETS = {
    auto_lowpoly: {
        label: '✨ 依底圖自動生成 Low-Poly 3D 島',
        sky: ['#3a94e6', '#9bdaf8', '#e6f7ff'],
        water: '#229ec2',
        fog: '#d6f0ff',
        sunColor: '#fff5de',
        sunIntensity: 1.85,
        ambientSky: '#e6f7ff',
        ambientGround: '#3b9ab0',
        particles: 'none',
        circuitPath: false,
        landColor: '#7ec868',
        accentColor: '#edd393',
    },
    auto_relief: {
        label: '🏔️ 依底圖自動生成 3D 浮雕插畫島',
        sky: ['#3a94e6', '#9bdaf8', '#e6f7ff'],
        water: '#229ec2',
        fog: '#d6f0ff',
        sunColor: '#fff5de',
        sunIntensity: 1.80,
        ambientSky: '#e6f7ff',
        ambientGround: '#3b9ab0',
        particles: 'none',
        circuitPath: false,
        landColor: '#7ec868',
        accentColor: '#edd393',
    },
    diorama25d: {
        label: '2.5D 立體桌遊浮島 (保留原始地圖)',
        sky: ['#3a94e6', '#9bdaf8', '#e6f7ff'],
        water: '#229ec2',
        fog: '#d6f0ff',
        sunColor: '#fff5de',
        sunIntensity: 1.85,
        ambientSky: '#e6f7ff',
        ambientGround: '#3b9ab0',
        particles: 'none',
        circuitPath: false,
        landColor: '#7ec868',
        accentColor: '#edd393',
    },
    tropical: {
        label: '🏝️ 熱帶陽光島嶼',
        sky: ['#2c82c9', '#8ecae6', '#fff1d0'],
        water: '#219ebc',
        fog: '#d8f3fc',
        sunColor: '#fff0c4',
        sunIntensity: 1.9,
        ambientSky: '#e6f7ff',
        ambientGround: '#3b9ab0',
        particles: 'sparkles',
        circuitPath: false,
        landColor: '#56b852',
        accentColor: '#f2da8d',
    },
    night_forest: {
        label: '✨ 夜光奇幻晶洞森林',
        sky: ['#0b132b', '#1c2541', '#3a506b'],
        water: '#0f3d5e',
        fog: '#162640',
        sunColor: '#ffe4b5',
        sunIntensity: 1.45,
        ambientSky: '#7aa2d4',
        ambientGround: '#1e1b4b',
        particles: 'fireflies',
        circuitPath: true,
        landColor: '#284d5e',
        accentColor: '#5b3cc4',
    },
    space: {
        label: '🚀 外太空火星基地',
        sky: ['#050816', '#0f172a', '#1e1b4b'],
        water: null,
        fog: '#0b1026',
        sunColor: '#ffd7b5',
        sunIntensity: 2.0,
        ambientSky: '#818cf8',
        ambientGround: '#3b1525',
        particles: 'stars',
        circuitPath: true,
        landColor: '#b8543d',
        accentColor: '#64748b',
    },
    snow: {
        label: '❄️ 極地冰雪世界',
        sky: ['#4f86c6', '#a8d5f2', '#f1f8fe'],
        water: '#3b82a6',
        fog: '#e0f2fe',
        sunColor: '#ffffff',
        sunIntensity: 1.75,
        ambientSky: '#e0f2fe',
        ambientGround: '#94a3b8',
        particles: 'snow',
        circuitPath: false,
        landColor: '#e8f4fa',
        accentColor: '#7dd3fc',
    },
    desert: {
        label: '🏜️ 金色沙漠古文明',
        sky: ['#d97706', '#fbbf24', '#fef3c7'],
        water: '#1d8a99',
        fog: '#fde68a',
        sunColor: '#fff3c4',
        sunIntensity: 2.05,
        ambientSky: '#fef3c7',
        ambientGround: '#b45309',
        particles: 'dust',
        circuitPath: false,
        landColor: '#e6b25c',
        accentColor: '#c27a34',
    },
};

// Face order for BoxGeometry: [+X=1, -X=6, +Y=2, -Y=5, +Z=3, -Z=4]
const DICE_FACE_NUMBERS = [1, 6, 2, 5, 3, 4];
const DICE_TARGET_ROTATIONS = {
    1: new THREE.Euler(0, 0, Math.PI / 2),
    2: new THREE.Euler(0, 0, 0),
    3: new THREE.Euler(-Math.PI / 2, 0, 0),
    4: new THREE.Euler(Math.PI / 2, 0, 0),
    5: new THREE.Euler(Math.PI, 0, 0),
    6: new THREE.Euler(0, 0, -Math.PI / 2),
};

const diceTextureCache = new Map();
function getDiceTexture(num) {
    if (!diceTextureCache.has(num)) diceTextureCache.set(num, createDiceTexture(num));
    return diceTextureCache.get(num);
}

function createDiceTexture(num) {
    const size = 128;
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d');

    ctx.fillStyle = '#fffdf7';
    ctx.fillRect(0, 0, size, size);
    ctx.strokeStyle = '#e2dcd0';
    ctx.lineWidth = 7;
    ctx.strokeRect(4, 4, size - 8, size - 8);

    const pipColor = (num === 1 || num === 4) ? '#e11d48' : '#1e293b';
    ctx.fillStyle = pipColor;

    const c = size / 2;
    const o = 28;
    const r = num === 1 ? 15 : 10.5;
    const coords = {
        1: [[c, c]],
        2: [[c - o, c - o], [c + o, c + o]],
        3: [[c - o, c - o], [c, c], [c + o, c + o]],
        4: [[c - o, c - o], [c + o, c - o], [c - o, c + o], [c + o, c + o]],
        5: [[c - o, c - o], [c + o, c - o], [c, c], [c - o, c + o], [c + o, c + o]],
        6: [[c - o, c - o], [c + o, c - o], [c - o, c], [c + o, c], [c - o, c + o], [c + o, c + o]],
    }[num];

    for (const [px, py] of coords) {
        ctx.beginPath();
        ctx.arc(px, py, r, 0, Math.PI * 2);
        ctx.fill();
    }

    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
}

function createSoftDotTexture() {
    const canvas = document.createElement('canvas');
    canvas.width = 32;
    canvas.height = 32;
    const ctx = canvas.getContext('2d');
    const grad = ctx.createRadialGradient(16, 16, 1, 16, 16, 15);
    grad.addColorStop(0, 'rgba(255,255,255,1)');
    grad.addColorStop(0.45, 'rgba(255,255,255,0.75)');
    grad.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 32, 32);
    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
}

/** 畫圓角矩形相容 helper（舊版 Android Chrome / WebView 可能尚未實作 ctx.roundRect） */
function drawRoundRectPath(ctx, x, y, w, h, r) {
    if (typeof ctx.roundRect === 'function') {
        ctx.beginPath();
        ctx.roundRect(x, y, w, h, r);
        return;
    }
    const radius = Math.min(r, w / 2, h / 2);
    ctx.beginPath();
    ctx.moveTo(x + radius, y);
    ctx.lineTo(x + w - radius, y);
    ctx.quadraticCurveTo(x + w, y, x + w, y + radius);
    ctx.lineTo(x + w, y + h - radius);
    ctx.quadraticCurveTo(x + w, y + h, x + w - radius, y + h);
    ctx.lineTo(x + radius, y + h);
    ctx.quadraticCurveTo(x, y + h, x, y + h - radius);
    ctx.lineTo(x, y + radius);
    ctx.quadraticCurveTo(x, y, x + radius, y);
    ctx.closePath();
}

/**
 * 單一圖集 + 單一 Draw Call 渲染全部格子標籤（取代原本 20 個 Sprite + 20 張獨立貼圖）。
 * 每個格子佔用圖集中的固定一格，狀態改變時只重繪該格並更新 UV/寬度。
 */
class LabelAtlasBatch {
    constructor(count, { cellW = 224, cellH = 60, fontPx = 24 } = {}) {
        this.count = Math.max(1, count);
        this.cols = Math.min(4, this.count);
        this.rows = Math.ceil(this.count / this.cols);
        this.cellW = cellW;
        this.cellH = cellH;
        this.fontPx = fontPx;

        this.canvas = document.createElement('canvas');
        this.canvas.width = this.cols * this.cellW;
        this.canvas.height = this.rows * this.cellH;
        this.ctx = this.canvas.getContext('2d');
        this.ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);

        this.texture = new THREE.CanvasTexture(this.canvas);
        this.texture.colorSpace = THREE.SRGBColorSpace;
        this.texture.flipY = false;
        this.texture.generateMipmaps = false;
        this.texture.minFilter = THREE.LinearFilter;
        this.texture.magFilter = THREE.LinearFilter;

        const vCount = this.count * 4;
        const positions = new Float32Array(vCount * 3); // billboard center world pos
        const corners = new Float32Array(vCount * 2);   // (-0.5..0.5, -0.5..0.5)
        const sizes = new Float32Array(vCount * 2);     // (worldW, worldH); (0,0) = hidden
        const uvs = new Float32Array(vCount * 2);
        const indices = new Uint16Array(this.count * 6);

        const cornerTemplate = [-0.5, -0.5, 0.5, -0.5, 0.5, 0.5, -0.5, 0.5];
        for (let i = 0; i < this.count; i++) {
            const vb = i * 4;
            for (let k = 0; k < 4; k++) {
                corners[(vb + k) * 2] = cornerTemplate[k * 2];
                corners[(vb + k) * 2 + 1] = cornerTemplate[k * 2 + 1];
            }
            const ib = i * 6;
            indices[ib] = vb;
            indices[ib + 1] = vb + 1;
            indices[ib + 2] = vb + 2;
            indices[ib + 3] = vb;
            indices[ib + 4] = vb + 2;
            indices[ib + 5] = vb + 3;
        }

        const geo = new THREE.BufferGeometry();
        geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
        geo.setAttribute('aCorner', new THREE.BufferAttribute(corners, 2));
        geo.setAttribute('aSize', new THREE.BufferAttribute(sizes, 2));
        geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
        geo.setIndex(new THREE.BufferAttribute(indices, 1));
        this.geometry = geo;

        this.material = new THREE.ShaderMaterial({
            uniforms: { uMap: { value: this.texture } },
            transparent: true,
            depthTest: false,
            depthWrite: false,
            vertexShader: `
                attribute vec2 aCorner;
                attribute vec2 aSize;
                varying vec2 vUv;
                void main() {
                    vUv = uv;
                    vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
                    mvPosition.xy += aCorner * aSize;
                    gl_Position = projectionMatrix * mvPosition;
                }
            `,
            fragmentShader: `
                uniform sampler2D uMap;
                varying vec2 vUv;
                void main() {
                    vec4 texel = texture2D(uMap, vUv);
                    if (texel.a < 0.02) discard;
                    gl_FragColor = texel;
                }
            `,
        });

        this.mesh = new THREE.Mesh(geo, this.material);
        this.mesh.frustumCulled = false;
        this.mesh.renderOrder = 2;
        this.aspects = new Float32Array(this.count).fill(2.5);
    }

    setPosition(i, x, y, z) {
        const attr = this.geometry.attributes.position;
        const vb = i * 4;
        for (let k = 0; k < 4; k++) attr.setXYZ(vb + k, x, y, z);
        attr.needsUpdate = true;
    }

    setVisible(i, visible) {
        const attr = this.geometry.attributes.aSize;
        const vb = i * 4;
        const h = visible ? 0.44 : 0;
        const w = visible ? 0.44 * this.aspects[i] : 0;
        for (let k = 0; k < 4; k++) attr.setXY(vb + k, w, h);
        attr.needsUpdate = true;
    }

    drawLabel(i, text, status = 'default', isMustHit = false, visible = true) {
        const col = i % this.cols;
        const row = Math.floor(i / this.cols);
        const ox = col * this.cellW;
        const oy = row * this.cellH;
        const ctx = this.ctx;

        ctx.clearRect(ox, oy, this.cellW, this.cellH);

        const raw = String(text || '');
        const label = raw.length > 14 ? raw.slice(0, 13) + '…' : raw;
        const font = `bold ${this.fontPx}px "Microsoft JhengHei", "PingFang TC", system-ui, sans-serif`;
        ctx.font = font;

        const padX = Math.round(this.cellH * 0.36);
        const maxPillW = this.cellW - 8;
        const measured = ctx.measureText(label).width;
        const pillW = Math.max(Math.round(this.cellH * 1.9), Math.min(maxPillW, Math.ceil(measured + padX * 2)));
        const pillH = this.cellH - 10;
        const px = ox + Math.floor((this.cellW - pillW) / 2);
        const py = oy + Math.floor((this.cellH - pillH) / 2);

        let bg = 'rgba(255, 255, 255, 0.94)';
        let border = '#cbd5e1';
        let fg = '#1e293b';
        if (status === 'success') {
            bg = 'rgba(16, 185, 129, 0.95)';
            border = '#047857';
            fg = '#ffffff';
        } else if (status === 'failed') {
            bg = 'rgba(239, 68, 68, 0.95)';
            border = '#b91c1c';
            fg = '#ffffff';
        } else if (isMustHit) {
            bg = 'rgba(254, 243, 199, 0.97)';
            border = '#f59e0b';
            fg = '#92400e';
        }

        drawRoundRectPath(ctx, px, py, pillW, pillH, Math.round(pillH * 0.42));
        ctx.fillStyle = bg;
        ctx.fill();
        ctx.lineWidth = Math.max(2, Math.round(this.cellH * 0.065));
        ctx.strokeStyle = border;
        ctx.stroke();

        ctx.fillStyle = fg;
        ctx.font = font;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(label, ox + this.cellW / 2, oy + this.cellH / 2 + 1, pillW - padX * 0.9);

        const cw = this.canvas.width;
        const ch = this.canvas.height;
        const padUv = 2;
        const u0 = Math.max(ox, px - padUv) / cw;
        const u1 = Math.min(ox + this.cellW, px + pillW + padUv) / cw;
        const v0 = Math.max(oy, py - padUv) / ch;
        const v1 = Math.min(oy + this.cellH, py + pillH + padUv) / ch;

        const uvAttr = this.geometry.attributes.uv;
        const vb = i * 4;
        // flipY = false => v0 is canvas top, v1 is canvas bottom
        // corners: 0=(-0.5,-0.5 bottom-left), 1=(+0.5,-0.5 bottom-right), 2=(+0.5,+0.5 top-right), 3=(-0.5,+0.5 top-left)
        uvAttr.setXY(vb, u0, v1);
        uvAttr.setXY(vb + 1, u1, v1);
        uvAttr.setXY(vb + 2, u1, v0);
        uvAttr.setXY(vb + 3, u0, v0);
        uvAttr.needsUpdate = true;

        this.aspects[i] = (pillW + padUv * 2) / (pillH + padUv * 2);
        this.setVisible(i, visible);
        this.texture.needsUpdate = true;
    }

    dispose() {
        this.geometry.dispose();
        this.material.dispose();
        this.texture.dispose();
    }
}

/**
 * 將靜態非貼圖 Mesh 烘焙材質顏色進頂點色 (color)，跨材質合併成 1~2 個 draw call：
 * - 非自發光材質 -> 1 個受光 vertex-colored Mesh
 * - 高自發光材質 (如夜光水晶/太陽門) -> 1 個 MeshBasicMaterial vertex-colored Mesh
 * 大幅減少 15~30 個材質切換與 draw call，同時保留全部低多邊形色彩與平直法線。
 */
function bakeAndMergeStaticGroup(root, {
    materialFactory,
    backfaceCull = true,
    castShadow = false,
    receiveShadow = false,
    excluded = null,
    floatingEntries = null,
    floatingAnim = true,
    oceanUniforms = null,
    bakedLighting = null,
} = {}) {
    root.updateMatrixWorld(true);
    const rootInv = new THREE.Matrix4().copy(root.matrixWorld).invert();

    const diffuseGeos = [];
    const emissiveGeos = [];
    const floatingGeos = [];
    const consumedMeshes = [];
    const consumedGeometries = new Set();
    const keptGeometries = new Set();

    const invPi = 1 / Math.PI;
    const sunDir = bakedLighting ? bakedLighting.sunDir : null;
    const sunCol = bakedLighting ? bakedLighting.sunColor : null;
    const sunInt = bakedLighting ? bakedLighting.sunIntensity : 0;
    const skyCol = bakedLighting ? bakedLighting.hemiSky : null;
    const gndCol = bakedLighting ? bakedLighting.hemiGround : null;
    const hemiInt = bakedLighting ? bakedLighting.hemiIntensity : 0;

    const pushBaked = (mesh, targetList, floatTuple = null, isUnlitEmissive = false) => {
        const srcGeo = mesh.geometry;
        const mat = mesh.material;
        const g = srcGeo.index ? srcGeo.toNonIndexed() : srcGeo.clone();
        // 只保留合併所需的 position / normal (純色材質不需要 uv)
        for (const key of Object.keys(g.attributes)) {
            if (key !== 'position' && key !== 'normal') g.deleteAttribute(key);
        }
        g.applyMatrix4(new THREE.Matrix4().multiplyMatrices(rootInv, mesh.matrixWorld));
        if (!g.attributes.normal) g.computeVertexNormals();

        const posCount = g.attributes.position.count;
        const normAttr = g.attributes.normal;
        const colors = new Float32Array(posCount * 3);
        const base = mat.color ? mat.color : _tmpCol.setRGB(1, 1, 1);
        const em = mat.emissive || null;
        const emInt = mat.emissiveIntensity ?? 1;
        const emLum = em ? (em.r * 0.299 + em.g * 0.587 + em.b * 0.114) * emInt : 0;

        let r = base.r, gg = base.g, b = base.b;
        if (em && emLum >= 0.25) {
            r = Math.min(1, base.r * 0.65 + em.r * emInt * 0.85);
            gg = Math.min(1, base.g * 0.65 + em.g * emInt * 0.85);
            b = Math.min(1, base.b * 0.65 + em.b * emInt * 0.85);
        } else if (em && emLum > 0.02) {
            r = Math.min(1, base.r + em.r * emInt * 0.55);
            gg = Math.min(1, base.g + em.g * emInt * 0.55);
            b = Math.min(1, base.b + em.b * emInt * 0.55);
        }

        if (bakedLighting && !isUnlitEmissive) {
            // ultra-low: 預先以精確 Lambert 公式將太陽方向光 + 半球環境光烘焙進頂點色
            // 渲染時改用 MeshBasicMaterial，每幀零像素光照運算、並可省去 normal 緩衝區記憶體
            for (let i = 0; i < posCount; i++) {
                const nx = normAttr.getX(i);
                const ny = normAttr.getY(i);
                const nz = normAttr.getZ(i);
                const hw = 0.5 * ny + 0.5;
                const ndl = Math.max(0, nx * sunDir.x + ny * sunDir.y + nz * sunDir.z);
                const lr = ((gndCol.r * (1 - hw) + skyCol.r * hw) * hemiInt + sunCol.r * sunInt * ndl) * invPi;
                const lg = ((gndCol.g * (1 - hw) + skyCol.g * hw) * hemiInt + sunCol.g * sunInt * ndl) * invPi;
                const lb = ((gndCol.b * (1 - hw) + skyCol.b * hw) * hemiInt + sunCol.b * sunInt * ndl) * invPi;
                colors[i * 3] = Math.min(1, r * lr);
                colors[i * 3 + 1] = Math.min(1, gg * lg);
                colors[i * 3 + 2] = Math.min(1, b * lb);
            }
            g.deleteAttribute('normal');
        } else {
            for (let i = 0; i < posCount; i++) {
                colors[i * 3] = r;
                colors[i * 3 + 1] = gg;
                colors[i * 3 + 2] = b;
            }
            if (isUnlitEmissive) g.deleteAttribute('normal');
        }
        g.setAttribute('color', new THREE.BufferAttribute(colors, 3));

        if (floatTuple) {
            const floatArr = new Float32Array(posCount * 3);
            for (let i = 0; i < posCount; i++) {
                floatArr[i * 3] = floatTuple[0];
                floatArr[i * 3 + 1] = floatTuple[1];
                floatArr[i * 3 + 2] = floatTuple[2];
            }
            g.setAttribute('aFloat', new THREE.BufferAttribute(floatArr, 3));
        }

        targetList.push(g);
        consumedMeshes.push(mesh);
        consumedGeometries.add(srcGeo);
        return emLum >= 0.25;
    };

    const floatMap = new Map();
    if (floatingEntries) {
        for (const entry of floatingEntries) {
            entry.obj.traverse((n) => floatMap.set(n, [entry.amp, entry.speed, entry.phase]));
        }
    }

    const candidates = [];
    root.traverse((obj) => {
        if (!obj.isMesh) return;
        const mat = obj.material;
        const isTextured = mat && (mat.map || mat.normalMap || mat.roughnessMap || mat.metalnessMap || mat.emissiveMap || mat.alphaMap);
        const isFloat = floatMap.has(obj);
        const isExcluded = excluded && excluded.has(obj) && !isFloat;
        const canMerge = !isExcluded &&
            !obj.isSkinnedMesh && !obj.isInstancedMesh &&
            obj.geometry?.isBufferGeometry &&
            !Array.isArray(mat) && mat && !mat.transparent && !isTextured &&
            obj.matrixWorld.determinant() > 0 &&
            Object.keys(obj.geometry.morphAttributes || {}).length === 0;
        // 單一材質時 geometry.groups (Cone/Cylinder 側面+底蓋) 對渲染無影響，可安全合併；
        // 多材質陣列已在上方排除

        if (canMerge) {
            candidates.push({ obj, isFloat });
        } else if (obj.geometry) {
            keptGeometries.add(obj.geometry);
        }
    });

    for (const { obj, isFloat } of candidates) {
        if (isFloat) {
            pushBaked(obj, floatingGeos, floatMap.get(obj), false);
        } else {
            const mat = obj.material;
            const em = mat.emissive;
            const emInt = mat.emissiveIntensity ?? 1;
            const emLum = em ? (em.r * 0.299 + em.g * 0.587 + em.b * 0.114) * emInt : 0;
            const isEm = emLum >= 0.25;
            pushBaked(obj, isEm ? emissiveGeos : diffuseGeos, null, isEm);
        }
    }

    const side = backfaceCull ? THREE.FrontSide : THREE.DoubleSide;
    let resultMeshes = 0;

    if (diffuseGeos.length > 0) {
        const merged = mergeGeometries(diffuseGeos, false);
        diffuseGeos.forEach((g) => g.dispose());
        if (merged) {
            merged.computeBoundingSphere();
            const mat = bakedLighting
                ? new THREE.MeshBasicMaterial({ color: 0xffffff, vertexColors: true, side, fog: false })
                : materialFactory({ color: 0xffffff, vertexColors: true, roughness: 0.78, metalness: 0.04, side, flatShading: false });
            const mesh = new THREE.Mesh(merged, mat);
            mesh.name = 'Merged_StaticDiffuse';
            mesh.castShadow = castShadow && !bakedLighting;
            mesh.receiveShadow = receiveShadow && !bakedLighting;
            mesh.userData.isMergedStatic = true;
            mesh.userData.isBakedBasic = Boolean(bakedLighting);
            root.add(mesh);
            resultMeshes++;
        }
    }

    if (emissiveGeos.length > 0) {
        const merged = mergeGeometries(emissiveGeos, false);
        emissiveGeos.forEach((g) => g.dispose());
        if (merged) {
            merged.computeBoundingSphere();
            const mat = new THREE.MeshBasicMaterial({ color: 0xffffff, vertexColors: true, side, fog: !bakedLighting });
            const mesh = new THREE.Mesh(merged, mat);
            mesh.name = 'Merged_StaticEmissive';
            mesh.castShadow = false;
            mesh.receiveShadow = false;
            mesh.userData.isMergedEmissive = true;
            root.add(mesh);
            resultMeshes++;
        }
    }

    if (floatingGeos.length > 0) {
        const merged = mergeGeometries(floatingGeos, false);
        floatingGeos.forEach((g) => g.dispose());
        if (merged) {
            merged.computeBoundingSphere();
            const mat = bakedLighting
                ? new THREE.MeshBasicMaterial({ color: 0xffffff, vertexColors: true, side, fog: false })
                : materialFactory({ color: 0xffffff, vertexColors: true, roughness: 0.82, metalness: 0.02, side, flatShading: false });
            if (floatingAnim && oceanUniforms) {
                mat.onBeforeCompile = (shader) => {
                    shader.uniforms.uOceanTime = oceanUniforms.uOceanTime;
                    shader.vertexShader = 'attribute vec3 aFloat;\nuniform float uOceanTime;\n' +
                        shader.vertexShader.replace(
                            '#include <begin_vertex>',
                            '#include <begin_vertex>\ntransformed.y += sin(uOceanTime * aFloat.y + aFloat.z) * aFloat.x;'
                        );
                };
                mat.customProgramCacheKey = () => `gpu-float-${mat.type}-v1`;
            }
            const mesh = new THREE.Mesh(merged, mat);
            mesh.name = 'Merged_FloatingGPU';
            mesh.castShadow = false;
            mesh.receiveShadow = false;
            mesh.userData.isMergedFloating = true;
            mesh.userData.isBakedBasic = Boolean(bakedLighting);
            root.add(mesh);
            resultMeshes++;
        }
    }

    // 移除已被合併的原始 mesh 與空父容器 (保留 Tile_ 錨點以防除錯檢查)
    for (const m of consumedMeshes) {
        const parent = m.parent;
        m.removeFromParent();
        if (parent && parent !== root && parent.children.length === 0 && !(parent.name && parent.name.startsWith('Tile_'))) {
            parent.removeFromParent();
        }
    }
    for (const g of consumedGeometries) {
        if (!keptGeometries.has(g)) g.dispose();
    }

    return { candidates: candidates.length, mergedMeshes: consumedMeshes.length, mergedInto: resultMeshes };
}

export class Board3D {
    constructor(container, {
        onTileClick = null,
        onPlayerClick = null,
        quality = 'auto',
        allowAutoDowngrade = true,
        allowFallback2D = true,
        onQualityChange = null,
        onAutoFallback2D = null,
        onContextLost = null,
        onContextRestored = null,
        onIslandDiagnostics = null,
    } = {}) {
        this.container = container;
        this.onTileClick = onTileClick;
        this.onPlayerClick = onPlayerClick;
        this.onQualityChange = onQualityChange;
        this.onAutoFallback2D = onAutoFallback2D;
        this.onContextLost = onContextLost;
        this.onContextRestored = onContextRestored;
        this.onIslandDiagnostics = onIslandDiagnostics;
        // 純演算法建島快取：底圖像素 (依 URL) 與高度場 (依參數)；畫質切換/拉桿重算不必重抓圖
        this._mapPixelCache = new Map();
        this._islandFieldCache = new Map();
        this.lastIslandDiagnostics = null;

        const manualOverride = (quality && quality !== 'auto' && QUALITY_PRESETS[quality]) ? quality : null;
        this.manualQuality = Boolean(manualOverride);
        const preTier = detectQualityTier({
            override: manualOverride,
            deviceMemory: typeof navigator !== 'undefined' ? navigator.deviceMemory : undefined,
            hardwareConcurrency: typeof navigator !== 'undefined' ? navigator.hardwareConcurrency : undefined,
            viewportWidth: container?.clientWidth || (typeof window !== 'undefined' ? window.innerWidth : 1024),
            userAgent: typeof navigator !== 'undefined' ? navigator.userAgent : '',
        });
        this.qualityTier = preTier;
        this.preset = QUALITY_PRESETS[preTier];

        this.visible = true;
        this.disposed = false;
        this.contextLost = false;
        this.rafId = null;
        this.timer = new THREE.Timer();
        this.timer.connect(document);

        this.otherPlayersKey = null;
        this.pendingOtherPlayers = null;
        this.mergeStats = null;
        this.lastLoadParams = null;
        this.lastMapItems = [];
        this.lastSquareStates = {};
        this.lastAtmosphere = {
            sky: ['#3a94e6', '#9bdaf8', '#e6f7ff'],
            water: '#229ec2',
            fog: '#d6f0ff',
            particles: 'none',
        };

        this.tilePositions = [];
        this.tileNodes = [];
        this.tileDiscInstanced = null;
        this.tileRingInstanced = null;
        this.tileStarInstanced = null;
        this.activeStarIndices = [];
        this.labelBatch = null;

        this.circuitMesh = null;
        this.circuitRanges = [];
        this.circuitLit = [];

        this.floatingObjects = [];
        this.particleSystem = null;
        this.particleUniforms = null;
        this.particleType = 'none';
        this.textureCache = new Map();
        this.dotTexture = createSoftDotTexture();
        this.loader = new GLTFLoader();
        this.texLoader = new THREE.TextureLoader();

        this.selfPawn = null;
        this.selfSquareIndex = 0;
        this.hopAnim = null;
        this.cameraEaseTarget = null;
        this.userInteracting = false;
        this._diceRolling = false;
        this._lastActivityTime = performance.now();
        this._lastRenderTime = 0;
        this._lastCamHash = '';
        this._forceRenderNext = true;

        this._sharedOtherMats = null;
        this._pawnGeoCache = new Map();
        this.otherBasesInstanced = null;
        this.otherRimsInstanced = null;
        this.otherPlayerMeta = [];

        this._onVisibilityChange = () => {
            if (document.hidden) this._stopLoop();
            else if (this.visible && !this.contextLost) {
                this.timer.reset();
                this._markActive();
                this._startLoop();
            }
        };
        document.addEventListener('visibilitychange', this._onVisibilityChange);

        this._initScene();
        // 透過 WebGL Renderer 資訊再做一次精準偵測 (例如 Adreno 320 / SwiftShader)
        this.gpuRendererInfo = this._readGpuRendererInfo();
        if (!this.manualQuality) {
            const refined = detectQualityTier({
                deviceMemory: typeof navigator !== 'undefined' ? navigator.deviceMemory : undefined,
                hardwareConcurrency: typeof navigator !== 'undefined' ? navigator.hardwareConcurrency : undefined,
                rendererString: this.gpuRendererInfo,
                viewportWidth: this.container?.clientWidth || (typeof window !== 'undefined' ? window.innerWidth : 1024),
                userAgent: typeof navigator !== 'undefined' ? navigator.userAgent : '',
            });
            if (refined !== this.qualityTier) {
                this.qualityTier = refined;
                this.preset = QUALITY_PRESETS[refined];
                this._applyRendererPreset();
            }
        }

        this.perfMonitor = new FramePerfMonitor({
            initialTier: this.qualityTier,
            allowAutoDowngrade: allowAutoDowngrade && !this.manualQuality,
            allowFallback2D,
        });

        this._initSkyAndOcean();
        this._initLights();
        this._initControlsAndEvents();
        this._startLoop();
    }

    _readGpuRendererInfo() {
        try {
            const gl = this.renderer.getContext();
            if (!gl) return '';
            const ext = gl.getExtension('WEBGL_debug_renderer_info');
            if (ext) return String(gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) || '');
            return String(gl.getParameter(gl.RENDERER) || '');
        } catch {
            return '';
        }
    }

    _getBakedLightingConfig() {
        if (this.preset.materialMode !== 'basic') return null;
        return {
            sunDir: this.sunLight.position.clone().normalize(),
            sunColor: this.sunLight.color.clone(),
            sunIntensity: this.sunLight.intensity,
            hemiSky: this.hemiLight.color.clone(),
            hemiGround: this.hemiLight.groundColor.clone(),
            hemiIntensity: this.hemiLight.intensity,
        };
    }

    _createSurfaceMaterial(opts = {}) {
        const mode = this.preset.materialMode;
        const base = {
            color: opts.color ?? 0xffffff,
            side: opts.side ?? THREE.FrontSide,
        };
        if (opts.vertexColors) base.vertexColors = true;
        if (opts.map) base.map = opts.map;
        if (opts.emissive !== undefined && mode !== 'basic') base.emissive = opts.emissive;
        if (opts.emissiveIntensity !== undefined && mode !== 'basic') base.emissiveIntensity = opts.emissiveIntensity;
        if (opts.flatShading && mode !== 'basic') base.flatShading = true;

        if (mode === 'standard') {
            return new THREE.MeshStandardMaterial({
                ...base,
                roughness: opts.roughness ?? 0.72,
                metalness: opts.metalness ?? 0.08,
            });
        }
        if (mode === 'basic') {
            return new THREE.MeshBasicMaterial({ ...base, fog: false });
        }
        return new THREE.MeshLambertMaterial(base);
    }

    _applyRendererPreset() {
        const p = this.preset;
        const dpr = typeof window !== 'undefined' ? (window.devicePixelRatio || 1) : 1;
        this.renderer.setPixelRatio(Math.min(dpr, p.maxPixelRatio));
        this.renderer.toneMapping = p.toneMapping === 'aces' ? THREE.ACESFilmicToneMapping : THREE.NoToneMapping;
        this.renderer.toneMappingExposure = p.toneMapping === 'aces' ? 1.08 : 1.0;

        this.renderer.shadowMap.enabled = p.shadows;
        if (p.shadows) {
            this.renderer.shadowMap.type = p.shadowMapSize <= 512 ? THREE.BasicShadowMap : THREE.PCFShadowMap;
        }
        if (this.sunLight) {
            this.sunLight.castShadow = p.shadows;
            if (p.shadows && p.shadowMapSize > 0) {
                if (this.sunLight.shadow.mapSize.x !== p.shadowMapSize) {
                    this.sunLight.shadow.mapSize.set(p.shadowMapSize, p.shadowMapSize);
                    if (this.sunLight.shadow.map) {
                        this.sunLight.shadow.map.dispose();
                        this.sunLight.shadow.map = null;
                    }
                }
            } else if (this.sunLight.shadow.map) {
                this.sunLight.shadow.map.dispose();
                this.sunLight.shadow.map = null;
            }
        }
        if (this.rimLight) {
            this.rimLight.visible = p.rimLight;
        }
        if (this.scene) {
            this.scene.fog = p.fogEnabled ? new THREE.FogExp2(this.lastAtmosphere.fog || 0xd6f0ff, 0.0085) : null;
        }
        this._handleResize();
    }

    _initScene() {
        const w = this.container.clientWidth || window.innerWidth;
        const h = this.container.clientHeight || window.innerHeight;

        this.scene = new THREE.Scene();
        this.scene.fog = this.preset.fogEnabled ? new THREE.FogExp2(0xd6f0ff, 0.0085) : null;

        this.camera = new THREE.PerspectiveCamera(42, w / h, 0.1, 220);
        this.camera.position.copy(DEFAULT_CAM_POS);

        this.renderer = new THREE.WebGLRenderer({
            antialias: this.preset.antialias,
            powerPreference: this.qualityTier === 'ultra-low' ? 'low-power' : 'high-performance',
            stencil: false,
            depth: true,
            alpha: false,
        });
        this.renderer.outputColorSpace = THREE.SRGBColorSpace;
        this._applyRendererPreset();
        this.renderer.domElement.style.display = 'block';
        this.renderer.domElement.style.width = '100%';
        this.renderer.domElement.style.height = '100%';
        this.container.appendChild(this.renderer.domElement);

        this.islandGroup = new THREE.Group();
        this.tilesGroup = new THREE.Group();
        this.circuitsGroup = new THREE.Group();
        this.pawnsGroup = new THREE.Group();
        this.othersGroup = new THREE.Group();
        this.fxGroup = new THREE.Group();
        this.particlesGroup = new THREE.Group();
        this.scene.add(
            this.islandGroup,
            this.circuitsGroup,
            this.tilesGroup,
            this.pawnsGroup,
            this.othersGroup,
            this.fxGroup,
            this.particlesGroup
        );
    }

    _initSkyAndOcean() {
        this.skyUniforms = {
            topColor: { value: new THREE.Color(0x3a94e6) },
            midColor: { value: new THREE.Color(0x9bdaf8) },
            bottomColor: { value: new THREE.Color(0xe6f7ff) },
        };
        const skyGeo = new THREE.SphereGeometry(115, 16, 10);
        const skyMat = new THREE.ShaderMaterial({
            side: THREE.BackSide,
            depthWrite: false,
            uniforms: this.skyUniforms,
            vertexShader: `
                varying vec3 vWorldPosition;
                void main() {
                    vec4 worldPosition = modelMatrix * vec4(position, 1.0);
                    vWorldPosition = worldPosition.xyz;
                    gl_Position = projectionMatrix * viewMatrix * worldPosition;
                }
            `,
            fragmentShader: `
                uniform vec3 topColor;
                uniform vec3 midColor;
                uniform vec3 bottomColor;
                varying vec3 vWorldPosition;
                void main() {
                    float h = normalize(vWorldPosition).y;
                    vec3 col = mix(bottomColor, midColor, smoothstep(-0.05, 0.25, h));
                    col = mix(col, topColor, smoothstep(0.25, 0.85, h));
                    gl_FragColor = vec4(col, 1.0);
                }
            `,
        });
        this.skyMesh = new THREE.Mesh(skyGeo, skyMat);
        this.scene.add(this.skyMesh);

        this.oceanUniforms = { uOceanTime: { value: 0 } };
        this.oceanMesh = null;
        this._rebuildSkyAndOceanVisuals();
    }

    _rebuildSkyAndOceanVisuals() {
        const p = this.preset;
        const skyArr = this.lastAtmosphere.sky;
        this.skyUniforms.topColor.value.set(skyArr[0]);
        this.skyUniforms.midColor.value.set(skyArr[1]);
        this.skyUniforms.bottomColor.value.set(skyArr[2]);

        if (p.skyMode === 'color') {
            this.skyMesh.visible = false;
            this.scene.background = new THREE.Color(skyArr[1]);
        } else {
            this.skyMesh.visible = true;
            this.scene.background = null;
        }

        const waterCol = this.lastAtmosphere.water;
        if (this.oceanMesh) {
            this.scene.remove(this.oceanMesh);
            this.oceanMesh.geometry.dispose();
            this.oceanMesh.material.dispose();
            this.oceanMesh = null;
        }

        const segs = p.oceanSegments;
        const oceanGeo = new THREE.PlaneGeometry(180, 180, segs, segs);
        oceanGeo.rotateX(-Math.PI / 2);

        let oceanMat;
        if (p.oceanMode === 'flat') {
            // ultra-low: 2 三角形純色水面 (零光照、零陰影、零波浪頂點重算)
            oceanMat = new THREE.MeshBasicMaterial({ color: waterCol || 0x229ec2 });
        } else if (p.oceanMode === 'wave-standard') {
            oceanMat = new THREE.MeshStandardMaterial({
                color: waterCol || 0x229ec2,
                roughness: 0.24,
                metalness: 0.1,
                flatShading: true,
            });
            this._attachOceanWaveShader(oceanMat, 'ocean-std-v2');
        } else {
            oceanMat = new THREE.MeshLambertMaterial({
                color: waterCol || 0x229ec2,
                flatShading: p.oceanMode === 'wave-lambert-flat',
            });
            this._attachOceanWaveShader(oceanMat, `ocean-lam-${p.oceanMode}-v2`);
        }

        this.oceanMesh = new THREE.Mesh(oceanGeo, oceanMat);
        this.oceanMesh.receiveShadow = p.shadows;
        this.oceanMesh.visible = Boolean(waterCol);
        this.scene.add(this.oceanMesh);
    }

    _attachOceanWaveShader(mat, cacheKey) {
        mat.onBeforeCompile = (shader) => {
            shader.uniforms.uOceanTime = this.oceanUniforms.uOceanTime;
            shader.vertexShader = 'uniform float uOceanTime;\n' + shader.vertexShader.replace(
                '#include <begin_vertex>',
                '#include <begin_vertex>\n' +
                'transformed.y = sin(position.x * 0.35 + uOceanTime * 1.4) * 0.08 + cos(position.z * 0.32 - uOceanTime * 1.1) * 0.07;'
            );
        };
        mat.customProgramCacheKey = () => cacheKey;
    }

    _initLights() {
        this.hemiLight = new THREE.HemisphereLight(0xe6f7ff, 0x3b9ab0, 1.05);
        this.scene.add(this.hemiLight);

        this.sunLight = new THREE.DirectionalLight(0xfff5de, 1.85);
        this.sunLight.position.set(14, 22, 12);
        this.sunLight.castShadow = this.preset.shadows;
        const mapSize = this.preset.shadowMapSize || 512;
        this.sunLight.shadow.mapSize.set(mapSize, mapSize);
        this.sunLight.shadow.camera.near = 2;
        this.sunLight.shadow.camera.far = 65;
        this.sunLight.shadow.camera.left = -16;
        this.sunLight.shadow.camera.right = 16;
        this.sunLight.shadow.camera.top = 16;
        this.sunLight.shadow.camera.bottom = -16;
        this.sunLight.shadow.bias = -0.0006;
        this.scene.add(this.sunLight);

        this.rimLight = new THREE.DirectionalLight(0x9ee0ff, 0.45);
        this.rimLight.position.set(-14, 10, -14);
        this.rimLight.visible = this.preset.rimLight;
        this.scene.add(this.rimLight);
    }

    _initControlsAndEvents() {
        this.controls = new OrbitControls(this.camera, this.renderer.domElement);
        this.controls.enableDamping = true;
        this.controls.dampingFactor = 0.08;
        this.controls.target.copy(DEFAULT_CAM_TARGET);
        this.controls.minDistance = 7;
        this.controls.maxDistance = 36;
        this.controls.minPolarAngle = 0.2;
        this.controls.maxPolarAngle = Math.PI * 0.43;

        this.controls.addEventListener('start', () => {
            this.userInteracting = true;
            this.cameraEaseTarget = null;
            this._markActive();
        });
        this.controls.addEventListener('change', () => {
            this._markActive();
        });
        this.controls.addEventListener('end', () => {
            this.userInteracting = false;
            this._markActive();
        });

        this.resizeObserver = new ResizeObserver(() => this._handleResize());
        this.resizeObserver.observe(this.container);

        this.raycaster = new THREE.Raycaster();
        let downX = 0, downY = 0;
        const domEl = this.renderer.domElement;

        this._onPointerDown = (e) => {
            downX = e.clientX;
            downY = e.clientY;
            this._markActive();
        };
        this._onPointerUp = (e) => {
            if (!this.visible || this.contextLost) return;
            this._markActive();
            if (Math.hypot(e.clientX - downX, e.clientY - downY) >= 6) return;
            const rect = domEl.getBoundingClientRect();
            const ndc = new THREE.Vector2(
                ((e.clientX - rect.left) / rect.width) * 2 - 1,
                -((e.clientY - rect.top) / rect.height) * 2 + 1
            );
            this.raycaster.setFromCamera(ndc, this.camera);

            const isShown = (o) => { for (let n = o; n; n = n.parent) { if (!n.visible) return false; } return true; };
            const otherHits = this.raycaster.intersectObjects(this.othersGroup.children, true).filter(h => isShown(h.object));
            if (otherHits.length > 0) {
                const hit = otherHits[0];
                if (hit.instanceId !== undefined && this.otherPlayerMeta[hit.instanceId]?.nickname && this.onPlayerClick) {
                    this.onPlayerClick(e, this.otherPlayerMeta[hit.instanceId].nickname);
                    return;
                }
                let obj = hit.object;
                while (obj && !obj.userData?.nickname) obj = obj.parent;
                if (obj?.userData?.nickname && this.onPlayerClick) {
                    this.onPlayerClick(e, obj.userData.nickname);
                    return;
                }
            }

            const tileTargets = [this.tileDiscInstanced, this.tileRingInstanced].filter(Boolean);
            const tileHits = this.raycaster.intersectObjects(tileTargets, false);
            if (tileHits.length > 0) {
                const idx = tileHits[0].instanceId;
                if (idx !== undefined && this.tileNodes[idx]?.visible && this.onTileClick) {
                    this.onTileClick(idx);
                }
            }
        };

        this._onWebGLContextLost = (e) => {
            e.preventDefault();
            this.contextLost = true;
            this._stopLoop();
            if (this.onContextLost) this.onContextLost();
        };
        this._onWebGLContextRestored = () => {
            this.contextLost = false;
            this._markActive();
            if (this.visible) this._startLoop();
            if (this.onContextRestored) this.onContextRestored();
        };

        domEl.addEventListener('pointerdown', this._onPointerDown);
        domEl.addEventListener('pointerup', this._onPointerUp);
        domEl.addEventListener('webglcontextlost', this._onWebGLContextLost, false);
        domEl.addEventListener('webglcontextrestored', this._onWebGLContextRestored, false);
    }

    _markActive() {
        this._lastActivityTime = performance.now();
        this._forceRenderNext = true;
        if (this.visible && !this.disposed && !this.contextLost && this.rafId === null) {
            this._startLoop();
        }
    }

    getQualityTier() {
        return this.qualityTier;
    }

    /**
     * 執行期切換畫質檔位（動態降級或手動設定），不需重載頁面、不遺失遊戲狀態。
     */
    setQualityTier(tier, { manual = false, reason = 'manual', avgFps = null } = {}) {
        if (!QUALITY_PRESETS[tier]) return false;
        const prevTier = this.qualityTier;
        if (manual) {
            this.manualQuality = true;
            this.perfMonitor.allowAutoDowngrade = false;
        }
        if (tier === prevTier) return false;

        const prevMode = this.preset.materialMode;
        this.qualityTier = tier;
        this.preset = QUALITY_PRESETS[tier];
        this.perfMonitor.reset(tier);

        this._applyRendererPreset();
        this._rebuildSkyAndOceanVisuals();
        this._buildParticles(this.particleType);

        // 若從/往 ultra-low (預烘焙光照) 切換，且有快取載入參數，直接重載島嶼以套用完整幾何與烘焙模式
        if (prevMode !== this.preset.materialMode && (prevMode === 'basic' || this.preset.materialMode === 'basic') && this.lastLoadParams) {
            const params = this.lastLoadParams;
            const prevStates = this.lastSquareStates;
            this.loadIsland(params).then(() => {
                this.syncTiles(this.lastMapItems, prevStates);
            });
            if (this.onQualityChange) {
                this.onQualityChange({ tier, prevTier, reason, avgFps, label: this.preset.label });
            }
            return true;
        }

        // 切換陰影投射/接收旗標並依需求在 Standard/Lambert 間轉換材質
        const useStandard = this.preset.materialMode === 'standard';
        const castSh = this.preset.shadows;
        const side = this.preset.backfaceCull ? THREE.FrontSide : THREE.DoubleSide;
        this.islandGroup.traverse((obj) => {
            if (!obj.isMesh) return;
            const isFloat = Boolean(obj.userData?.isMergedFloating);
            const isEmissive = Boolean(obj.userData?.isMergedEmissive);
            obj.castShadow = castSh && !isFloat && !isEmissive;
            obj.receiveShadow = castSh && !isFloat && !isEmissive;
            if (!isEmissive && obj.material && !Array.isArray(obj.material)) {
                const needSwitch = (useStandard && obj.material.isMeshLambertMaterial) || (!useStandard && obj.material.isMeshStandardMaterial);
                if (needSwitch) {
                    const old = obj.material;
                    const next = this._createSurfaceMaterial({
                        color: old.color,
                        vertexColors: old.vertexColors,
                        map: old.map,
                        emissive: old.emissive,
                        emissiveIntensity: old.emissiveIntensity,
                        flatShading: old.flatShading,
                        side,
                    });
                    if (isFloat && this.preset.floatingAnim) {
                        next.onBeforeCompile = (shader) => {
                            shader.uniforms.uOceanTime = this.oceanUniforms.uOceanTime;
                            shader.vertexShader = 'attribute vec3 aFloat;\nuniform float uOceanTime;\n' +
                                shader.vertexShader.replace(
                                    '#include <begin_vertex>',
                                    '#include <begin_vertex>\ntransformed.y += sin(uOceanTime * aFloat.y + aFloat.z) * aFloat.x;'
                                );
                        };
                        next.customProgramCacheKey = () => `gpu-float-${next.type}-v1`;
                    }
                    obj.material = next;
                    old.dispose();
                } else if (obj.userData?.isMergedStatic) {
                    obj.material.side = side;
                }
            }
        });

        if (this.tileDiscInstanced) {
            this.tileDiscInstanced.castShadow = castSh;
            this.tileDiscInstanced.receiveShadow = castSh;
            const oldDiscMat = this.tileDiscInstanced.material;
            if ((useStandard && oldDiscMat.isMeshLambertMaterial) || (!useStandard && oldDiscMat.isMeshStandardMaterial)) {
                this.tileDiscInstanced.material = this._createSurfaceMaterial({ color: 0xffffff, roughness: 0.5 });
                oldDiscMat.dispose();
            }
        }
        if (this.selfPawn) {
            this.selfPawn.group.traverse((n) => { if (n.isMesh && !n.userData.isFace) n.castShadow = castSh; });
        }
        this.othersGroup.traverse((n) => { if (n.isMesh && !n.userData.isFace) n.castShadow = castSh; });

        this._markActive();
        if (this.onQualityChange) {
            this.onQualityChange({ tier, prevTier, reason, avgFps, label: this.preset.label });
        }
        return true;
    }

    _handleResize() {
        const w = this.container.clientWidth || window.innerWidth;
        const h = this.container.clientHeight || window.innerHeight;
        if (w <= 0 || h <= 0) return;
        this.camera.aspect = w / h;
        this.camera.updateProjectionMatrix();
        this.renderer.setSize(w, h);
        this._markActive();
    }

    _isCachedTexture(tex) {
        if (!tex) return false;
        for (const t of this.textureCache.values()) if (t === tex) return true;
        return tex === this.dotTexture || [...diceTextureCache.values()].includes(tex);
    }

    _disposeMaterial(m) {
        if (!m || m.userData?.shared) return;
        for (const key of ['map', 'emissiveMap', 'normalMap', 'roughnessMap', 'metalnessMap', 'aoMap', 'alphaMap']) {
            const tex = m[key];
            if (tex && tex.isTexture && !this._isCachedTexture(tex)) tex.dispose();
        }
        m.dispose();
    }

    _clearGroup(group) {
        while (group.children.length > 0) {
            const child = group.children[0];
            group.remove(child);
            child.traverse((n) => {
                if (n.geometry && !n.geometry.userData?.shared) n.geometry.dispose();
                if (n.material) {
                    if (Array.isArray(n.material)) n.material.forEach(m => this._disposeMaterial(m));
                    else this._disposeMaterial(n.material);
                }
            });
        }
    }

    _loadTexture(url) {
        if (!url) return Promise.resolve(null);
        if (this.textureCache.has(url)) return Promise.resolve(this.textureCache.get(url));
        return new Promise((resolve) => {
            this.texLoader.load(
                url,
                (tex) => {
                    tex.colorSpace = THREE.SRGBColorSpace;
                    this.textureCache.set(url, tex);
                    this._markActive();
                    resolve(tex);
                },
                undefined,
                () => resolve(null)
            );
        });
    }

    _applyAtmosphere(scene3d = {}) {
        const bp = scene3d.blueprint || {};
        const biomeKey = scene3d.biome && BIOME_PRESETS[scene3d.biome] ? scene3d.biome : 'diorama25d';
        const preset = BIOME_PRESETS[biomeKey];
        const sky = (Array.isArray(bp.sky) && bp.sky.length === 3) ? bp.sky
            : (Array.isArray(scene3d.sky) && scene3d.sky.length === 3 ? scene3d.sky : preset.sky);
        const water = bp.water !== undefined ? bp.water
            : (scene3d.water !== undefined ? scene3d.water : preset.water);
        const fog = bp.fog || scene3d.fog || preset.fog;
        const sunColor = bp.sunColor || scene3d.sunColor || preset.sunColor;
        const sunIntensity = bp.sunIntensity ?? scene3d.sunIntensity ?? preset.sunIntensity;
        const ambientSky = bp.ambientSky || scene3d.ambientSky || preset.ambientSky;
        const ambientGround = bp.ambientGround || scene3d.ambientGround || preset.ambientGround;
        const particles = (bp.particles && bp.particles !== 'auto') ? bp.particles
            : (scene3d.particles || preset.particles);

        this.lastAtmosphere = { sky, water, fog, particles };
        this.scene.fog = this.preset.fogEnabled ? new THREE.FogExp2(fog, 0.0085) : null;
        this._rebuildSkyAndOceanVisuals();

        this.sunLight.color.set(sunColor);
        this.sunLight.intensity = sunIntensity;
        this.hemiLight.color.set(ambientSky);
        this.hemiLight.groundColor.set(ambientGround);

        this.particleType = particles || 'none';
        this._buildParticles(this.particleType);
        return {
            biomeKey,
            preset,
            water,
            circuitPath: bp.circuitPath ?? scene3d.circuitPath ?? preset.circuitPath,
        };
    }

    _buildParticles(type) {
        this._clearGroup(this.particlesGroup);
        this.particleSystem = null;
        this.particleUniforms = null;
        if (!type || type === 'none' || this.preset.particlesScale <= 0) return;

        const baseCount = type === 'stars' ? 180 : 120;
        const count = Math.max(12, Math.round(baseCount * this.preset.particlesScale));
        const positions = new Float32Array(count * 3);
        const seeds = new Float32Array(count);

        for (let i = 0; i < count; i++) {
            seeds[i] = Math.random() * Math.PI * 2;
            if (type === 'stars') {
                const theta = Math.random() * Math.PI * 2;
                const phi = Math.acos(0.15 + Math.random() * 0.85);
                const r = 46 + Math.random() * 28;
                positions[i * 3] = r * Math.sin(phi) * Math.cos(theta);
                positions[i * 3 + 1] = r * Math.cos(phi);
                positions[i * 3 + 2] = r * Math.sin(phi) * Math.sin(theta);
            } else {
                positions[i * 3] = (Math.random() - 0.5) * 22;
                positions[i * 3 + 1] = 0.6 + Math.random() * 6.5;
                positions[i * 3 + 2] = (Math.random() - 0.5) * 22;
            }
        }

        const geo = new THREE.BufferGeometry();
        geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
        geo.setAttribute('aSeed', new THREE.BufferAttribute(seeds, 1));

        const styleMap = {
            fireflies: { color: 0xfde047, size: 14, opacity: 0.9, mode: 2, speed: 1.4 },
            snow: { color: 0xffffff, size: 11, opacity: 0.85, mode: 1, speed: 1.1 },
            stars: { color: 0xe0e7ff, size: 18, opacity: 0.9, mode: 0, speed: 0.012 },
            sparkles: { color: 0xfef08a, size: 11, opacity: 0.78, mode: 2, speed: 0.8 },
            dust: { color: 0xfde68a, size: 12, opacity: 0.55, mode: 2, speed: 0.8 },
        }[type] || { color: 0xffffff, size: 12, opacity: 0.8, mode: 2, speed: 0.8 };

        // 粒子全由 GPU Vertex Shader 驅動，每幀零 JS 迴圈與零 Buffer 上傳
        this.particleUniforms = {
            uTime: { value: 0 },
            uColor: { value: new THREE.Color(styleMap.color) },
            uOpacity: { value: styleMap.opacity },
            uSize: { value: styleMap.size },
            uPixelRatio: { value: this.renderer.getPixelRatio() },
            uMode: { value: styleMap.mode },
            uSpeed: { value: styleMap.speed },
            uMap: { value: this.dotTexture },
        };

        const mat = new THREE.ShaderMaterial({
            uniforms: this.particleUniforms,
            transparent: true,
            depthWrite: false,
            blending: THREE.AdditiveBlending,
            vertexShader: `
                attribute float aSeed;
                uniform float uTime;
                uniform float uSize;
                uniform float uPixelRatio;
                uniform float uMode;
                uniform float uSpeed;
                void main() {
                    vec3 p = position;
                    if (uMode > 0.5 && uMode < 1.5) {
                        p.y = mod(p.y - uTime * uSpeed - 0.2, 7.0) + 0.2;
                        p.x += sin(uTime + aSeed) * 0.25;
                    } else if (uMode >= 1.5) {
                        p.y += sin(uTime * uSpeed + aSeed) * 0.45;
                    }
                    vec4 mvPosition = modelViewMatrix * vec4(p, 1.0);
                    gl_PointSize = clamp(uSize * uPixelRatio * (18.0 / max(1.0, -mvPosition.z)), 2.0, 28.0);
                    gl_Position = projectionMatrix * mvPosition;
                }
            `,
            fragmentShader: `
                uniform vec3 uColor;
                uniform float uOpacity;
                uniform sampler2D uMap;
                void main() {
                    vec4 tex = texture2D(uMap, gl_PointCoord);
                    if (tex.a < 0.05) discard;
                    gl_FragColor = vec4(uColor, tex.a * uOpacity);
                }
            `,
        });

        const points = new THREE.Points(geo, mat);
        this.particlesGroup.add(points);
        this.particleSystem = points;
    }

    async loadIsland({ glbUrl = null, mapBgUrl = null, coords = [], mapItems = [], scene3d = {} }) {
        this.lastLoadParams = { glbUrl, mapBgUrl, coords, mapItems, scene3d };
        this.lastMapItems = mapItems;

        this._clearGroup(this.islandGroup);
        this._clearGroup(this.tilesGroup);
        this._clearGroup(this.circuitsGroup);
        if (this.labelBatch) {
            this.labelBatch.dispose();
            this.labelBatch = null;
        }
        this.tileDiscInstanced = null;
        this.tileRingInstanced = null;
        this.tileStarInstanced = null;
        this.activeStarIndices = [];
        this.circuitMesh = null;
        this.circuitRanges = [];
        this.circuitLit = [];

        this.floatingObjects = [];
        this.tilePositions = [];
        this.tileNodes = [];

        const resolvedScene = this._applyAtmosphere(scene3d);
        const bp = scene3d.blueprint || null;

        if (glbUrl) {
            this._setIslandDiagnostics({ status: 'ok', mode: 'glb', reason: 'model' });
            await this._loadGLBIsland(glbUrl, coords);
        } else if (
            scene3d.mode === 'auto3d' ||
            resolvedScene.biomeKey === 'auto_lowpoly' ||
            resolvedScene.biomeKey === 'auto_relief'
        ) {
            // 下拉選單明確選了 auto_lowpoly / auto_relief 時以選單為準 (舊 AI 藍圖的 surfaceStyle 不可蓋掉)
            const style = (resolvedScene.biomeKey === 'auto_relief' || resolvedScene.biomeKey === 'auto_lowpoly')
                ? resolvedScene.biomeKey
                : (bp?.surfaceStyle === 'auto_relief' ? 'auto_relief' : 'auto_lowpoly');
            await this._buildAutoImageIsland(style, mapBgUrl, coords, bp, scene3d);
        } else if (resolvedScene.biomeKey === 'diorama25d' || scene3d.mode === 'diorama25d') {
            this._setIslandDiagnostics({ status: 'ok', mode: 'diorama25d', reason: 'configured' });
            await this._buildDiorama25D(mapBgUrl, coords, bp);
        } else {
            this._setIslandDiagnostics({ status: 'ok', mode: 'biome', reason: resolvedScene.biomeKey });
            await this._buildProceduralBiomeIsland(resolvedScene.biomeKey, resolvedScene.preset, coords, bp);
        }

        this._buildTilePedestals(mapItems);
        if (resolvedScene.circuitPath) {
            this._buildCircuitPaths();
        }
        this.perfMonitor.reset(this.qualityTier);
        this.resetCamera();
        this._markActive();
    }

    async _loadGLBIsland(glbUrl, coords) {
        const gltf = await new Promise((resolve, reject) => {
            this.loader.load(glbUrl, resolve, undefined, reject);
        });
        const root = gltf.scene;
        const foundAnchors = new Map();
        const glbFloatingEntries = [];
        const excluded = new Set();

        root.traverse((obj) => {
            if (obj.name && obj.name.startsWith('Tile_')) {
                const idx = parseInt(obj.name.slice(5), 10);
                if (!Number.isNaN(idx)) {
                    const worldPos = new THREE.Vector3();
                    obj.updateWorldMatrix(true, false);
                    obj.getWorldPosition(worldPos);
                    foundAnchors.set(idx, worldPos);
                }
                obj.traverse((n) => excluded.add(n));
            }
            if (obj.name && (obj.name.startsWith('Cloud_') || obj.name.startsWith('Boat_')) && obj.parent === root) {
                glbFloatingEntries.push({
                    obj,
                    amp: obj.name.startsWith('Cloud_') ? 0.14 : 0.05,
                    speed: obj.name.startsWith('Cloud_') ? 0.7 : 1.5,
                    phase: obj.position.x * 0.6 + obj.position.z * 0.4,
                });
            }
        });

        // 跨材質烘焙頂點色 + 合併靜態與浮動物件，將 ~280 原始 mesh / 24 材質壓縮成 2~3 個 draw call
        this.mergeStats = bakeAndMergeStaticGroup(root, {
            materialFactory: (opts) => this._createSurfaceMaterial(opts),
            backfaceCull: this.preset.backfaceCull,
            castShadow: this.preset.shadows,
            receiveShadow: this.preset.shadows,
            excluded,
            floatingEntries: glbFloatingEntries,
            floatingAnim: this.preset.floatingAnim,
            oceanUniforms: this.oceanUniforms,
            bakedLighting: this._getBakedLightingConfig(),
        });

        // 若有未能合併的貼圖/透明 mesh，也套用目前檔位的陰影旗標
        root.traverse((obj) => {
            if (obj.isMesh && !obj.userData.isMergedStatic && !obj.userData.isMergedEmissive && !obj.userData.isMergedFloating) {
                obj.castShadow = this.preset.shadows;
                obj.receiveShadow = this.preset.shadows;
            }
        });

        this.islandGroup.add(root);

        for (let i = 0; i < coords.length; i++) {
            if (foundAnchors.has(i)) {
                this.tilePositions.push(foundAnchors.get(i).clone());
            } else {
                const left = parseFloat(coords[i].left) || 50;
                const top = parseFloat(coords[i].top) || 50;
                this.tilePositions.push(new THREE.Vector3((left / 100 - 0.5) * 20, 0.55, (top / 100 - 0.5) * 20));
            }
        }
    }

    /**
     * 載入底圖並縮成 ISLAND_GRID×ISLAND_GRID 像素 (依 URL 快取，切換畫質/調整拉桿不重抓圖)。
     * 回傳 { status: 'ok' | 'no-image' | 'cors-blocked' | 'load-failed', pixels?, aspect? }
     */
    async _loadMapPixels(mapBgUrl) {
        if (!mapBgUrl || mapBgUrl.startsWith('data:image/svg+xml')) return { status: 'no-image' };
        const cached = this._mapPixelCache.get(mapBgUrl);
        if (cached) return cached;

        const isLocalData = mapBgUrl.startsWith('data:') || mapBgUrl.startsWith('blob:');
        const loadImg = (cors) => new Promise((resolve) => {
            const image = new Image();
            if (cors) image.crossOrigin = 'anonymous';
            image.onload = () => resolve(image.naturalWidth && image.naturalHeight ? image : null);
            image.onerror = () => resolve(null);
            image.src = mapBgUrl;
        });
        const img = await loadImg(!isLocalData);
        if (!img) {
            // 區分「外部圖未開 CORS」與「網址根本載不到」，供教師工具顯示清楚的 inline 警告
            if (!isLocalData && await loadImg(false)) return { status: 'cors-blocked' };
            return { status: 'load-failed' };
        }

        const gridW = ISLAND_GRID;
        const gridH = ISLAND_GRID;
        let pixels;
        try {
            const canvas = document.createElement('canvas');
            canvas.width = gridW;
            canvas.height = gridH;
            const ctx = canvas.getContext('2d', { willReadFrequently: true });
            ctx.drawImage(img, 0, 0, gridW, gridH);
            pixels = ctx.getImageData(0, 0, gridW, gridH).data;
        } catch (err) {
            console.warn('Map pixel analysis blocked (CORS), falling back to 2.5D diorama:', err);
            return { status: 'cors-blocked' };
        }
        const entry = { status: 'ok', pixels, gridW, gridH, aspect: img.naturalWidth / img.naturalHeight };
        this._mapPixelCache.set(mapBgUrl, entry);
        while (this._mapPixelCache.size > 3) this._mapPixelCache.delete(this._mapPixelCache.keys().next().value);
        return entry;
    }

    async _analyzeMapImage(mapBgUrl, coords = [], blueprint = null) {
        const t0 = (typeof performance !== 'undefined' ? performance.now() : Date.now());
        const src = await this._loadMapPixels(mapBgUrl);
        if (src.status !== 'ok') {
            this._setIslandDiagnostics({ status: src.status, mode: 'diorama25d', reason: src.status });
            return null;
        }
        const opts = {
            coords,
            waterThreshold: blueprint?.waterThreshold ?? DEFAULT_WATER_THRESHOLD,
            waterSampleColor: blueprint?.waterSampleColor ?? null,
            islandCropMode: blueprint?.islandCropMode ?? 'auto',
            elevationScale: blueprint?.elevationScale ?? 1.0,
        };
        const key = [
            mapBgUrl.length > 256 ? `${mapBgUrl.length}:${mapBgUrl.slice(0, 96)}:${mapBgUrl.slice(-96)}` : mapBgUrl,
            opts.waterThreshold, JSON.stringify(normalizeRgb(opts.waterSampleColor)), opts.islandCropMode, opts.elevationScale,
            (coords || []).map(c => `${c.left},${c.top}`).join(';'),
        ].join('|');
        let field = this._islandFieldCache.get(key);
        const fromCache = Boolean(field);
        if (!field) {
            field = computeIslandField(src.pixels, src.gridW, src.gridH, opts);
            this._islandFieldCache.set(key, field);
            while (this._islandFieldCache.size > 6) this._islandFieldCache.delete(this._islandFieldCache.keys().next().value);
        }

        let detectedWaterHex = null;
        if (field.mode === 'cutout' && field.aquatic && field.seedColor) {
            const [r, g, b] = field.seedColor;
            const col = new THREE.Color(r / 255, g / 255, b / 255);
            const hsl = {};
            col.getHSL(hsl);
            col.setHSL(hsl.h, Math.min(0.85, Math.max(0.45, hsl.s + 0.15)), Math.min(0.52, Math.max(0.28, hsl.l * 0.78)));
            detectedWaterHex = '#' + col.getHexString();
        }
        const t1 = (typeof performance !== 'undefined' ? performance.now() : Date.now());
        this._setIslandDiagnostics({
            status: 'ok',
            mode: field.mode,
            reason: field.reason,
            waterFraction: field.waterFraction,
            borderShare: field.borderShare,
            seedColor: field.seedColor,
            waterThreshold: field.waterThreshold,
            cropMode: field.cropMode,
            removedComponents: field.removedComponents,
            analysisMs: Math.round((t1 - t0) * 10) / 10,
            fromCache,
        });
        return { field, pixels: src.pixels, aspect: src.aspect, detectedWaterHex };
    }

    _setIslandDiagnostics(diag) {
        this.lastIslandDiagnostics = diag;
        if (typeof this.onIslandDiagnostics === 'function') {
            try { this.onIslandDiagnostics(diag); } catch (_) { /* UI 回呼錯誤不影響建島 */ }
        }
    }

    /**
     * ultra-low (MeshBasicMaterial) 主地形：轉成非索引平面法線後，把 Lambert 太陽光 + 半球光烘焙進頂點色。
     * 地形仍是同一個 mesh / 同一個 draw call，每幀零光照運算。
     * @returns {THREE.BufferGeometry} 烘焙後的幾何 (已移除 normal 緩衝)
     */
    _bakeTerrainLighting(geo, { useBaseColors = true } = {}) {
        const light = this._getBakedLightingConfig();
        if (!light) return geo;
        const flat = geo.index ? geo.toNonIndexed() : geo;
        if (flat !== geo) geo.dispose();
        flat.computeVertexNormals();
        const base = useBaseColors && flat.attributes.color ? flat.attributes.color.array : null;
        const baked = bakeLambertVertexColors(flat.attributes.normal.array, base, light);
        flat.setAttribute('color', new THREE.BufferAttribute(baked, 3));
        flat.deleteAttribute('normal');
        flat.computeBoundingSphere();
        return flat;
    }

    async _buildAutoImageIsland(surfaceStyle, mapBgUrl, coords, blueprint = null, scene3d = {}) {
        const analysis = await this._analyzeMapImage(mapBgUrl, coords, blueprint);
        if (!analysis) {
            await this._buildDiorama25D(mapBgUrl, coords, blueprint);
            return;
        }

        const { field, pixels, aspect, detectedWaterHex } = analysis;
        const gridW = field.gridW;
        const gridH = field.gridH;
        if (blueprint?.water === undefined && scene3d.water === undefined && detectedWaterHex && this.oceanMesh?.visible) {
            this.lastAtmosphere.water = detectedWaterHex;
            this.oceanMesh.material.color.set(detectedWaterHex);
        }

        let width = 17.5;
        let depth = 17.5;
        if (aspect >= 1) depth = 17.5 / aspect;
        else width = 17.5 * aspect;

        const mapped = coords.map((c) => ({
            x: ((parseFloat(c.left) || 50) / 100 - 0.5) * width,
            z: ((parseFloat(c.top) || 50) / 100 - 0.5) * depth,
        }));

        const elevScale = blueprint?.elevationScale ?? 1.0;
        const segs = Math.max(16, Math.round(48 * this.preset.terrainScale));
        let geo = new THREE.PlaneGeometry(width, depth, segs, segs);
        geo.rotateX(-Math.PI / 2);
        const pos = geo.attributes.position;
        const colors = new Float32Array(pos.count * 3);
        // 距離沿用舊版 64 格取樣的單位，讓擺飾/格子高度門檻語意不變
        const distScale = 64 / gridW;

        const sampleGrid = (u, v) => {
            const gx = Math.max(0, Math.min(gridW - 1, Math.round(u * (gridW - 1))));
            const gy = Math.max(0, Math.min(gridH - 1, Math.round(v * (gridH - 1))));
            const idx = gy * gridW + gx;
            const pIdx = idx * 4;
            return {
                isLand: field.weight[idx] >= 0.5,
                dist: field.distCells[idx] * distScale,
                r: pixels[pIdx] / 255,
                g: pixels[pIdx + 1] / 255,
                b: pixels[pIdx + 2] / 255,
            };
        };

        const tmpCol = new THREE.Color();
        const foamCol = new THREE.Color(0xf7f4e6);
        const sandCol = new THREE.Color(0xf2dfa8);
        const shallowCol = new THREE.Color(0x3ec6bc);
        const hsl = {};

        for (let i = 0; i < pos.count; i++) {
            const x = pos.getX(i);
            const z = pos.getZ(i);
            const u = x / width + 0.5;
            const v = z / depth + 0.5;
            const cell = sampleGrid(u, v);
            const wLand = sampleField(field.weight, gridW, gridH, u, v);
            // 高度場已含 smoothstep 海岸坡 + maxDist 正規化 + Sobel/色相微調；這裡雙線性取樣消除階梯鋸齒
            let y = sampleField(field.height, gridW, gridH, u, v);
            y += Math.sin(x * 1.4 + z * 1.1) * 0.04 * smoothstep(0.4, 0.9, wLand);

            for (const t of mapped) {
                const d = Math.hypot(x - t.x, z - t.z);
                if (d < 0.95) {
                    const w = Math.pow(1.0 - d / 0.95, 2);
                    const tCell = sampleGrid(t.x / width + 0.5, t.z / depth + 0.5);
                    const targetH = Math.max(0.38, 0.28 + Math.min(1.0, tCell.dist / 8.0) * 0.48 * elevScale);
                    y = y * (1.0 - 0.88 * w) + targetH * (0.88 * w);
                }
            }
            pos.setY(i, y);

            if (y < -0.08) {
                tmpCol.copy(shallowCol);
            } else if (y < 0.2 && cell.dist < 2.2) {
                // 淺灘浪花 → 沙灘柔和過渡 (依高度連續插值，無硬邊)
                tmpCol.copy(foamCol).lerp(sandCol, smoothstep(-0.08, 0.2, y));
            } else if (y > 2.05) {
                tmpCol.setHex(0xeef5f2);
            } else {
                tmpCol.setRGB(cell.r, cell.g, cell.b);
                tmpCol.getHSL(hsl);
                tmpCol.setHSL(hsl.h, Math.min(0.9, hsl.s * 1.15 + 0.04), Math.min(0.75, Math.max(0.22, hsl.l)));
            }
            colors[i * 3] = tmpCol.r;
            colors[i * 3 + 1] = tmpCol.g;
            colors[i * 3 + 2] = tmpCol.b;
        }

        // 供格子/地標取樣高度 (在可能轉成非索引幾何前先保存)
        const gridY = new Float32Array(pos.count);
        for (let i = 0; i < pos.count; i++) gridY[i] = pos.getY(i);

        const baked = this.preset.materialMode === 'basic';
        let mat;
        if (surfaceStyle === 'auto_relief') {
            const mapTex = await this._loadTexture(mapBgUrl);
            if (mapTex) {
                if (baked) {
                    // MeshBasicMaterial: map × vertexColor，貼圖保留原圖細節、頂點色帶出山坡明暗
                    geo = this._bakeTerrainLighting(geo, { useBaseColors: false });
                    mat = this._createSurfaceMaterial({ map: mapTex, vertexColors: true });
                } else {
                    geo.computeVertexNormals();
                    mat = this._createSurfaceMaterial({ map: mapTex, roughness: 0.78, flatShading: true });
                }
            } else {
                geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
                if (baked) geo = this._bakeTerrainLighting(geo);
                else geo.computeVertexNormals();
                mat = this._createSurfaceMaterial({ vertexColors: true, roughness: 0.80, flatShading: true });
            }
        } else {
            geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
            if (baked) geo = this._bakeTerrainLighting(geo);
            else geo.computeVertexNormals();
            mat = this._createSurfaceMaterial({ vertexColors: true, roughness: 0.80, flatShading: true });
        }

        const islandMesh = new THREE.Mesh(geo, mat);
        islandMesh.name = 'AutoIslandTerrain';
        islandMesh.userData.isBakedBasic = baked;
        islandMesh.userData.islandMode = field.mode;
        islandMesh.receiveShadow = this.preset.shadows;
        islandMesh.castShadow = this.preset.shadows;
        this.islandGroup.add(islandMesh);

        const stride = segs + 1;
        const sampleSurfaceY = (wx, wz) => {
            const fu = Math.max(0, Math.min(segs, (wx / width + 0.5) * segs));
            const fv = Math.max(0, Math.min(segs, (wz / depth + 0.5) * segs));
            const ix = Math.min(segs - 1, Math.floor(fu));
            const iz = Math.min(segs - 1, Math.floor(fv));
            const tx = fu - ix;
            const tz = fv - iz;
            const y00 = gridY[iz * stride + ix];
            const y10 = gridY[iz * stride + ix + 1];
            const y01 = gridY[(iz + 1) * stride + ix];
            const y11 = gridY[(iz + 1) * stride + ix + 1];
            return (y00 * (1 - tx) + y10 * tx) * (1 - tz) + (y01 * (1 - tx) + y11 * tx) * tz;
        };

        for (const t of mapped) {
            this.tilePositions.push(new THREE.Vector3(t.x, Math.max(0.20, sampleSurfaceY(t.x, t.z)) + 0.04, t.z));
        }

        const propsRoot = new THREE.Group();
        const floatEntries = [];
        const placedLandmarks = this._placeBlueprintLandmarks(blueprint?.landmarks, width, depth, sampleSurfaceY, propsRoot, floatEntries);

        if (blueprint?.autoProps !== false) {
            const maxProps = Math.max(10, Math.round(32 * this.preset.terrainScale));
            let treeCount = 0;
            let boatCount = 0;
            const isSafe = (px, pz) =>
                mapped.every(t => Math.hypot(px - t.x, pz - t.z) > 0.92) &&
                placedLandmarks.every(l => Math.hypot(px - l.x, pz - l.z) > 1.05);

            for (let i = 0; i < 64 && treeCount < maxProps; i++) {
                const ang = i * 2.39996;
                const rad = 1.2 + Math.sqrt(i / 64) * 6.8;
                const px = Math.cos(ang) * rad * (width / 17.5);
                const pz = Math.sin(ang) * rad * (depth / 17.5);
                if (Math.abs(px) > width * 0.47 || Math.abs(pz) > depth * 0.47) continue;
                if (!isSafe(px, pz)) continue;

                const cell = sampleGrid(px / width + 0.5, pz / depth + 0.5);
                const py = sampleSurfaceY(px, pz);
                if (cell.isLand && py > 0.16 && cell.dist > 1.1) {
                    const isGreenish = cell.g > cell.r * 1.05 && cell.g > cell.b * 1.04;
                    if (py > 1.25 && !isGreenish) {
                        const rock = new THREE.Mesh(
                            new THREE.DodecahedronGeometry(0.24, 0),
                            new THREE.MeshLambertMaterial({ color: 0x6e7b74 })
                        );
                        rock.position.set(px, py + 0.10, pz);
                        propsRoot.add(rock);
                        treeCount++;
                    } else if (isGreenish || i % 3 === 0) {
                        const prop = this._createBiomeProp(py > 0.95 ? 'night_forest' : 'tropical', i);
                        prop.position.set(px, py - 0.03, pz);
                        propsRoot.add(prop);
                        treeCount++;
                    }
                } else if (!cell.isLand && boatCount < 2 && cell.dist === 0 && i % 7 === 0) {
                    const boat = this._createLandmarkProp('boat', 0.85);
                    boat.position.set(px, 0.04, pz);
                    boat.rotation.y = ang;
                    propsRoot.add(boat);
                    floatEntries.push({ obj: boat, amp: 0.05, speed: 1.5, phase: i });
                    boatCount++;
                }
            }
        }

        if (propsRoot.children.length > 0) {
            bakeAndMergeStaticGroup(propsRoot, {
                materialFactory: (opts) => this._createSurfaceMaterial(opts),
                backfaceCull: this.preset.backfaceCull,
                castShadow: this.preset.shadows,
                receiveShadow: this.preset.shadows,
                floatingEntries: floatEntries,
                floatingAnim: this.preset.floatingAnim,
                oceanUniforms: this.oceanUniforms,
                bakedLighting: this._getBakedLightingConfig(),
            });
            this.islandGroup.add(propsRoot);
        }

        if (blueprint?.water !== null && scene3d.water !== null) {
            this._addPerimeterClouds();
        }
        if (!(blueprint?.circuitPath ?? scene3d.circuitPath)) {
            this._addSteppingStones();
        }
    }

    _placeBlueprintLandmarks(landmarks, width, depth, getY, targetGroup = this.islandGroup, floatEntries = null) {
        const placed = [];
        if (!Array.isArray(landmarks) || landmarks.length === 0) return placed;
        for (let i = 0; i < landmarks.length; i++) {
            const lm = landmarks[i];
            if (!lm || !lm.type) continue;
            const lx = ((parseFloat(lm.left) || 50) / 100 - 0.5) * width;
            const lz = ((parseFloat(lm.top) || 50) / 100 - 0.5) * depth;
            const ly = lm.type === 'boat' ? 0.04 : (getY(lx, lz) - 0.04);
            const prop = this._createLandmarkProp(lm.type, lm.scale || 1.0);
            prop.position.set(lx, ly, lz);
            targetGroup.add(prop);
            if (lm.type === 'boat') {
                if (floatEntries) floatEntries.push({ obj: prop, amp: 0.05, speed: 1.5, phase: i * 0.9 });
                else this.floatingObjects.push({ obj: prop, baseY: 0.04, amp: 0.05, speed: 1.5, phase: i * 0.9 });
            }
            placed.push({ x: lx, z: lz });
        }
        return placed;
    }

    _createLandmarkProp(type, scale = 1.0) {
        const g = new THREE.Group();
        const add = (geo, color, x, y, z, rx = 0, ry = 0, rz = 0, extra = {}) => {
            const mat = this._createSurfaceMaterial({
                color,
                roughness: extra.roughness ?? 0.65,
                metalness: extra.metalness ?? 0.08,
                emissive: extra.emissive ?? 0x000000,
                emissiveIntensity: extra.emissiveIntensity ?? 0,
                flatShading: true,
            });
            const m = new THREE.Mesh(geo, mat);
            m.position.set(x, y, z);
            m.rotation.set(rx, ry, rz);
            m.castShadow = this.preset.shadows;
            m.receiveShadow = this.preset.shadows;
            g.add(m);
            return m;
        };

        switch (type) {
            case 'castle': {
                add(new THREE.BoxGeometry(1.0, 0.78, 0.9), 0xf5f0df, 0, 0.39, 0);
                add(new THREE.ConeGeometry(0.62, 0.65, 4), 0xf59e0b, 0, 1.08, 0, 0, Math.PI / 4, 0, { metalness: 0.35 });
                for (const [tx, tz] of [[-0.48, -0.42], [0.48, -0.42], [-0.48, 0.42], [0.48, 0.42]]) {
                    add(new THREE.CylinderGeometry(0.16, 0.16, 0.95, 7), 0xf5f0df, tx, 0.48, tz);
                    add(new THREE.ConeGeometry(0.22, 0.42, 7), 0xef4444, tx, 1.16, tz);
                }
                break;
            }
            case 'tower': {
                add(new THREE.BoxGeometry(0.55, 0.32, 0.55), 0xd6d3c9, 0, 0.16, 0);
                for (let i = 0; i < 6; i++) {
                    add(new THREE.CylinderGeometry(0.26 - i * 0.01, 0.18 - i * 0.01, 0.24, 4), 0x2dd4bf, 0, 0.44 + i * 0.22, 0, 0, Math.PI / 4, 0, { metalness: 0.25 });
                }
                add(new THREE.ConeGeometry(0.06, 0.55, 6), 0xfacc15, 0, 1.98, 0);
                break;
            }
            case 'lighthouse': {
                add(new THREE.CylinderGeometry(0.14, 0.24, 0.95, 8), 0xf8fafc, 0, 0.47, 0);
                add(new THREE.CylinderGeometry(0.17, 0.17, 0.20, 8), 0xfacc15, 0, 1.02, 0, 0, 0, 0, { emissive: 0xf59e0b, emissiveIntensity: 0.7 });
                add(new THREE.ConeGeometry(0.21, 0.24, 8), 0xdc2626, 0, 1.24, 0);
                break;
            }
            case 'temple': {
                add(new THREE.BoxGeometry(0.82, 0.18, 0.65), 0xd6d0c4, 0, 0.09, 0);
                add(new THREE.BoxGeometry(0.64, 0.32, 0.48), 0xb91c1c, 0, 0.34, 0);
                add(new THREE.ConeGeometry(0.58, 0.32, 4), 0xf59e0b, 0, 0.65, 0, 0, Math.PI / 4, 0);
                break;
            }
            case 'factory': {
                add(new THREE.BoxGeometry(0.95, 0.48, 0.62), 0xe2e8f0, 0, 0.24, 0);
                add(new THREE.CylinderGeometry(0.08, 0.09, 0.72, 7), 0xc2410c, -0.26, 0.64, 0.15);
                add(new THREE.CylinderGeometry(0.08, 0.09, 0.72, 7), 0xc2410c, 0.22, 0.64, 0.15);
                break;
            }
            case 'bank': {
                add(new THREE.BoxGeometry(0.92, 0.14, 0.68), 0xf8fafc, 0, 0.07, 0);
                add(new THREE.BoxGeometry(0.76, 0.42, 0.50), 0xf8fafc, 0, 0.35, 0.04);
                for (const cx of [-0.26, -0.09, 0.09, 0.26]) {
                    add(new THREE.CylinderGeometry(0.04, 0.04, 0.42, 6), 0xe2e8f0, cx, 0.35, -0.26);
                }
                add(new THREE.ConeGeometry(0.62, 0.28, 4), 0xdc2626, 0, 0.70, 0, 0, Math.PI / 4, 0);
                break;
            }
            case 'crystal': {
                add(new THREE.ConeGeometry(0.24, 1.05, 6), 0x38bdf8, 0, 0.50, 0, 0.12, 0, -0.08, { emissive: 0x0ea5e9, emissiveIntensity: 0.9 });
                add(new THREE.ConeGeometry(0.18, 0.76, 6), 0xa855f7, -0.24, 0.36, 0.12, -0.2, 0.4, 0.22, { emissive: 0x9333ea, emissiveIntensity: 0.9 });
                add(new THREE.ConeGeometry(0.16, 0.68, 6), 0x38bdf8, 0.22, 0.32, -0.1, 0.18, 0, 0.25, { emissive: 0x0ea5e9, emissiveIntensity: 0.8 });
                break;
            }
            case 'volcano': {
                add(new THREE.CylinderGeometry(0.26, 0.78, 0.95, 8), 0x57534e, 0, 0.47, 0);
                add(new THREE.CylinderGeometry(0.22, 0.24, 0.12, 8), 0xf97316, 0, 0.92, 0, 0, 0, 0, { emissive: 0xea580c, emissiveIntensity: 1.2 });
                break;
            }
            case 'pyramid': {
                add(new THREE.ConeGeometry(0.75, 0.92, 4), 0xeab308, 0, 0.46, 0, 0, Math.PI / 4, 0);
                break;
            }
            case 'rocket': {
                add(new THREE.CylinderGeometry(0.18, 0.20, 0.72, 8), 0xf8fafc, 0, 0.46, 0);
                add(new THREE.ConeGeometry(0.19, 0.34, 8), 0xef4444, 0, 0.99, 0);
                for (let i = 0; i < 3; i++) {
                    const ang = (i * Math.PI * 2) / 3;
                    add(new THREE.BoxGeometry(0.06, 0.26, 0.22), 0xef4444, Math.cos(ang) * 0.22, 0.20, Math.sin(ang) * 0.22, 0, -ang, 0);
                }
                break;
            }
            case 'train': {
                add(new THREE.BoxGeometry(0.95, 0.08, 0.42), 0x57534e, 0, 0.04, 0);
                add(new THREE.BoxGeometry(0.76, 0.32, 0.34), 0x2563eb, 0, 0.24, 0);
                add(new THREE.BoxGeometry(0.70, 0.08, 0.30), 0xf8fafc, 0, 0.44, 0);
                break;
            }
            case 'house': {
                add(new THREE.BoxGeometry(0.62, 0.38, 0.54), 0xfef3c7, 0, 0.19, 0);
                add(new THREE.ConeGeometry(0.48, 0.36, 4), 0xe11d48, 0, 0.56, 0, 0, Math.PI / 4, 0);
                break;
            }
            case 'windmill': {
                add(new THREE.CylinderGeometry(0.12, 0.24, 0.88, 7), 0xf8fafc, 0, 0.44, 0);
                for (let i = 0; i < 4; i++) {
                    add(new THREE.BoxGeometry(0.08, 0.48, 0.03), 0xf59e0b, 0, 0.78, -0.18, 0, 0, (i * Math.PI) / 2);
                }
                break;
            }
            case 'boat': {
                add(new THREE.BoxGeometry(0.76, 0.18, 0.32), 0x92400e, 0, 0.10, 0);
                add(new THREE.CylinderGeometry(0.025, 0.025, 0.72, 5), 0x78350f, 0, 0.48, 0);
                add(new THREE.ConeGeometry(0.32, 0.58, 3), 0xfef9c3, 0.06, 0.56, 0, 0, 0, 0);
                break;
            }
            case 'animal':
            default: {
                add(new THREE.CylinderGeometry(0.36, 0.40, 0.14, 8), 0xd6d3c9, 0, 0.07, 0);
                add(new THREE.IcosahedronGeometry(0.30, 0), 0x1e293b, 0, 0.42, 0);
                add(new THREE.IcosahedronGeometry(0.24, 0), 0x1e293b, 0, 0.82, 0);
                add(new THREE.CylinderGeometry(0.28, 0.28, 0.05, 8), 0xd97706, 0, 1.02, 0);
                add(new THREE.ConeGeometry(0.18, 0.16, 7), 0xd97706, 0, 1.11, 0);
                break;
            }
        }
        g.scale.setScalar(scale);
        return g;
    }

    async _buildDiorama25D(mapBgUrl, coords, blueprint = null) {
        const tex = await this._loadTexture(mapBgUrl);
        let width = 15;
        let depth = 15;
        if (tex && tex.image && tex.image.width && tex.image.height) {
            const aspect = tex.image.width / tex.image.height;
            if (aspect >= 1) {
                width = 16.5;
                depth = 16.5 / aspect;
            } else {
                depth = 16.5;
                width = 16.5 * aspect;
            }
        }

        const reefMesh = new THREE.Mesh(
            new THREE.BoxGeometry(width + 1.8, 0.55, depth + 1.8),
            this._createSurfaceMaterial({ color: 0xedd393, roughness: 0.85 })
        );
        reefMesh.position.y = 0.02;
        reefMesh.receiveShadow = this.preset.shadows;
        reefMesh.castShadow = this.preset.shadows;
        this.islandGroup.add(reefMesh);

        const frameMesh = new THREE.Mesh(
            new THREE.BoxGeometry(width + 0.7, 0.48, depth + 0.7),
            this._createSurfaceMaterial({ color: 0x8d5b36, roughness: 0.72 })
        );
        frameMesh.position.y = 0.36;
        frameMesh.receiveShadow = this.preset.shadows;
        frameMesh.castShadow = this.preset.shadows;
        this.islandGroup.add(frameMesh);

        const topGeo = new THREE.BoxGeometry(width, 0.42, depth);
        const sideMat = this._createSurfaceMaterial({ color: 0x5aa84f, roughness: 0.8 });
        const topMat = tex
            ? this._createSurfaceMaterial({ map: tex, roughness: 0.75 })
            : this._createSurfaceMaterial({ color: 0x74c365, roughness: 0.8 });
        const plateau = new THREE.Mesh(topGeo, [sideMat, sideMat, topMat, sideMat, sideMat, sideMat]);
        plateau.position.y = 0.45;
        plateau.receiveShadow = this.preset.shadows;
        plateau.castShadow = this.preset.shadows;
        this.islandGroup.add(plateau);

        this._addPerimeterClouds();

        const surfaceY = 0.68;
        for (const c of coords) {
            const left = parseFloat(c.left) || 50;
            const top = parseFloat(c.top) || 50;
            this.tilePositions.push(new THREE.Vector3(
                (left / 100 - 0.5) * width,
                surfaceY,
                (top / 100 - 0.5) * depth
            ));
        }

        const lmGroup = new THREE.Group();
        const floatEntries = [];
        this._placeBlueprintLandmarks(blueprint?.landmarks, width, depth, () => surfaceY, lmGroup, floatEntries);
        if (lmGroup.children.length > 0) {
            bakeAndMergeStaticGroup(lmGroup, {
                materialFactory: (opts) => this._createSurfaceMaterial(opts),
                backfaceCull: this.preset.backfaceCull,
                castShadow: this.preset.shadows,
                receiveShadow: this.preset.shadows,
                floatingEntries: floatEntries,
                floatingAnim: this.preset.floatingAnim,
                oceanUniforms: this.oceanUniforms,
                bakedLighting: this._getBakedLightingConfig(),
            });
            this.islandGroup.add(lmGroup);
        }
        this._addSteppingStones();
    }

    async _buildProceduralBiomeIsland(biomeKey, preset, coords, blueprint = null) {
        const width = 18;
        const depth = 18;

        const mapped = coords.map((c) => {
            const left = parseFloat(c.left) || 50;
            const top = parseFloat(c.top) || 50;
            return { x: (left / 100 - 0.5) * 16.5, z: (top / 100 - 0.5) * 16.5 };
        });

        const segs = Math.max(14, Math.round(32 * this.preset.terrainScale));
        const geo = new THREE.PlaneGeometry(width, depth, segs, segs);
        geo.rotateX(-Math.PI / 2);
        const pos = geo.attributes.position;
        const colors = new Float32Array(pos.count * 3);
        const cLand = new THREE.Color(preset.landColor);
        const cAccent = new THREE.Color(preset.accentColor);
        const cDark = cLand.clone().multiplyScalar(0.65);

        const sampleY = (x, z) => {
            const rad = Math.hypot(x / 8.8, z / 8.8);
            if (rad > 1.04) return -0.45;
            let h = 0.35 + (1.0 - rad * rad) * 0.45;
            h += Math.sin(x * 0.55) * Math.cos(z * 0.55) * 0.32 + Math.sin(x * 1.2 + z * 0.9) * 0.10;
            for (const t of mapped) {
                const d = Math.hypot(x - t.x, z - t.z);
                if (d < 1.05) {
                    const w = Math.pow(1 - d / 1.05, 2);
                    h = h * (1 - 0.88 * w) + 0.55 * (0.88 * w);
                }
            }
            return Math.max(-0.45, h);
        };

        for (let i = 0; i < pos.count; i++) {
            const x = pos.getX(i);
            const z = pos.getZ(i);
            const y = sampleY(x, z);
            pos.setY(i, y);

            const col = y < 0.18 ? cAccent : (y > 0.92 ? cDark : cLand);
            colors[i * 3] = col.r;
            colors[i * 3 + 1] = col.g;
            colors[i * 3 + 2] = col.b;
        }
        geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
        const bakedBiome = this.preset.materialMode === 'basic';
        const biomeGeo = bakedBiome ? this._bakeTerrainLighting(geo) : geo;
        if (!bakedBiome) geo.computeVertexNormals();

        const islandMesh = new THREE.Mesh(
            biomeGeo,
            this._createSurfaceMaterial({ vertexColors: true, roughness: 0.82, flatShading: true })
        );
        islandMesh.name = 'BiomeIslandTerrain';
        islandMesh.userData.isBakedBasic = bakedBiome;
        islandMesh.receiveShadow = this.preset.shadows;
        islandMesh.castShadow = this.preset.shadows;
        this.islandGroup.add(islandMesh);

        for (const t of mapped) {
            this.tilePositions.push(new THREE.Vector3(t.x, Math.max(0.25, sampleY(t.x, t.z)) + 0.04, t.z));
        }

        const propGroup = new THREE.Group();
        const floatEntries = [];
        const placedLandmarks = this._placeBlueprintLandmarks(blueprint?.landmarks, 16.5, 16.5, sampleY, propGroup, floatEntries);

        const isSafe = (x, z) =>
            mapped.every(t => Math.hypot(x - t.x, z - t.z) > 1.05) &&
            placedLandmarks.every(l => Math.hypot(x - l.x, z - l.z) > 1.05) &&
            Math.hypot(x, z) < 7.6;

        const maxProps = Math.max(14, Math.round(42 * this.preset.terrainScale));
        for (let i = 0; i < maxProps; i++) {
            const ang = i * 2.39996;
            const r = 1.6 + Math.sqrt(i / maxProps) * 6.0;
            const px = Math.cos(ang) * r;
            const pz = Math.sin(ang) * r;
            if (!isSafe(px, pz)) continue;
            const py = sampleY(px, pz) - 0.04;
            if (py < 0.12) continue;

            const prop = this._createBiomeProp(biomeKey, i);
            prop.position.set(px, py, pz);
            prop.rotation.y = (i * 1.1) % (Math.PI * 2);
            propGroup.add(prop);
        }

        if (propGroup.children.length > 0) {
            bakeAndMergeStaticGroup(propGroup, {
                materialFactory: (opts) => this._createSurfaceMaterial(opts),
                backfaceCull: this.preset.backfaceCull,
                castShadow: this.preset.shadows,
                receiveShadow: this.preset.shadows,
                floatingEntries: floatEntries,
                floatingAnim: this.preset.floatingAnim,
                oceanUniforms: this.oceanUniforms,
                bakedLighting: this._getBakedLightingConfig(),
            });
            this.islandGroup.add(propGroup);
        }

        if (biomeKey !== 'space') {
            this._addPerimeterClouds();
        }
        if (!(blueprint?.circuitPath ?? preset.circuitPath)) {
            this._addSteppingStones();
        }
    }

    _createBiomeProp(biomeKey, seed) {
        const g = new THREE.Group();
        const s = 0.85 + (seed % 4) * 0.12;
        if (biomeKey === 'space') {
            if (seed % 4 === 0) {
                const dome = new THREE.Mesh(
                    new THREE.IcosahedronGeometry(0.42 * s, 0),
                    new THREE.MeshLambertMaterial({ color: 0x38bdf8 })
                );
                dome.position.y = 0.20 * s;
                const base = new THREE.Mesh(
                    new THREE.CylinderGeometry(0.48 * s, 0.52 * s, 0.18 * s, 7),
                    new THREE.MeshLambertMaterial({ color: 0xe2e8f0 })
                );
                base.position.y = 0.09 * s;
                g.add(base, dome);
            } else {
                const rock = new THREE.Mesh(
                    new THREE.DodecahedronGeometry(0.32 * s, 0),
                    new THREE.MeshLambertMaterial({ color: 0x9a3412 })
                );
                rock.position.y = 0.22 * s;
                g.add(rock);
            }
        } else if (biomeKey === 'night_forest') {
            if (seed % 3 === 0) {
                const crystal = new THREE.Mesh(
                    new THREE.ConeGeometry(0.22 * s, 0.85 * s, 5),
                    new THREE.MeshLambertMaterial({
                        color: seed % 2 === 0 ? 0x38bdf8 : 0xa855f7,
                        emissive: seed % 2 === 0 ? 0x0ea5e9 : 0x9333ea,
                        emissiveIntensity: 0.9,
                    })
                );
                crystal.position.y = 0.42 * s;
                g.add(crystal);
            } else {
                const trunk = new THREE.Mesh(new THREE.CylinderGeometry(0.06 * s, 0.08 * s, 0.35 * s, 5), new THREE.MeshLambertMaterial({ color: 0x4b3322 }));
                trunk.position.y = 0.16 * s;
                const cone = new THREE.Mesh(new THREE.ConeGeometry(0.34 * s, 0.72 * s, 5), new THREE.MeshLambertMaterial({ color: 0x1e4e5f }));
                cone.position.y = 0.56 * s;
                g.add(trunk, cone);
            }
        } else if (biomeKey === 'snow') {
            if (seed % 4 === 0) {
                const spire = new THREE.Mesh(
                    new THREE.ConeGeometry(0.28 * s, 0.92 * s, 5),
                    new THREE.MeshLambertMaterial({ color: 0x7dd3fc })
                );
                spire.position.y = 0.46 * s;
                g.add(spire);
            } else {
                const trunk = new THREE.Mesh(new THREE.CylinderGeometry(0.06 * s, 0.08 * s, 0.35 * s, 5), new THREE.MeshLambertMaterial({ color: 0x5c4033 }));
                trunk.position.y = 0.16 * s;
                const cone = new THREE.Mesh(new THREE.ConeGeometry(0.34 * s, 0.68 * s, 5), new THREE.MeshLambertMaterial({ color: 0xecfeff }));
                cone.position.y = 0.54 * s;
                g.add(trunk, cone);
            }
        } else if (biomeKey === 'desert') {
            if (seed % 5 === 0) {
                const pyr = new THREE.Mesh(
                    new THREE.ConeGeometry(0.55 * s, 0.72 * s, 4),
                    new THREE.MeshLambertMaterial({ color: 0xd97706 })
                );
                pyr.rotation.y = Math.PI / 4;
                pyr.position.y = 0.36 * s;
                g.add(pyr);
            } else {
                const cac = new THREE.Mesh(
                    new THREE.CylinderGeometry(0.11 * s, 0.13 * s, 0.65 * s, 6),
                    new THREE.MeshLambertMaterial({ color: 0x15803d })
                );
                cac.position.y = 0.32 * s;
                g.add(cac);
            }
        } else {
            const trunk = new THREE.Mesh(new THREE.CylinderGeometry(0.06 * s, 0.08 * s, 0.38 * s, 5), new THREE.MeshLambertMaterial({ color: 0x6b4226 }));
            trunk.position.y = 0.18 * s;
            const crown = new THREE.Mesh(
                new THREE.IcosahedronGeometry(0.30 * s, 0),
                new THREE.MeshLambertMaterial({ color: seed % 2 === 0 ? 0x2f8f3b : 0x58b845 })
            );
            crown.position.y = 0.48 * s;
            g.add(trunk, crown);
        }
        return g;
    }

    _addPerimeterClouds() {
        const cloudRoot = new THREE.Group();
        const cloudMat = new THREE.MeshLambertMaterial({ color: 0xffffff });
        const cloudSpots = [[-9.2, 4.3, -6.2], [9.4, 4.6, 5.2], [-8.8, 4.1, 7.2], [9.0, 4.4, -7.2]];
        const floatEntries = [];
        for (const [cx, cy, cz] of cloudSpots) {
            const cg = new THREE.Group();
            cg.position.set(cx, cy, cz);
            for (const [ox, oy, oz, r] of [[0, 0, 0, 0.65], [-0.55, -0.05, 0.1, 0.45], [0.55, -0.05, -0.1, 0.48]]) {
                const m = new THREE.Mesh(new THREE.IcosahedronGeometry(r, 0), cloudMat);
                m.position.set(ox, oy, oz);
                m.scale.set(1.2, 0.75, 1.0);
                cg.add(m);
            }
            cloudRoot.add(cg);
            floatEntries.push({ obj: cg, amp: 0.15, speed: 0.7, phase: cx });
        }
        bakeAndMergeStaticGroup(cloudRoot, {
            materialFactory: (opts) => this._createSurfaceMaterial(opts),
            backfaceCull: this.preset.backfaceCull,
            castShadow: false,
            receiveShadow: false,
            floatingEntries: floatEntries,
            floatingAnim: this.preset.floatingAnim,
            oceanUniforms: this.oceanUniforms,
            bakedLighting: this._getBakedLightingConfig(),
        });
        cloudMat.dispose();
        this.islandGroup.add(cloudRoot);
    }

    _addSteppingStones() {
        const positions = [];
        for (let i = 0; i < this.tilePositions.length - 1; i++) {
            const a = this.tilePositions[i];
            const b = this.tilePositions[i + 1];
            const dist = a.distanceTo(b);
            if (dist > 6.5) continue;
            const steps = Math.max(2, Math.floor(dist / 0.55));
            for (let s = 1; s < steps; s++) {
                const p = new THREE.Vector3().lerpVectors(a, b, s / steps);
                positions.push(p);
            }
        }
        if (positions.length === 0) return;

        const stoneGeo = new THREE.CylinderGeometry(0.11, 0.13, 0.06, 6);
        const stoneMat = this._createSurfaceMaterial({ color: 0xe2d6be, roughness: 0.85 });
        const inst = new THREE.InstancedMesh(stoneGeo, stoneMat, positions.length);
        inst.receiveShadow = this.preset.shadows;
        for (let i = 0; i < positions.length; i++) {
            _tmpPos.set(positions[i].x, positions[i].y - 0.01, positions[i].z);
            _tmpMat4.compose(_tmpPos, _tmpQuat.identity(), _unitScale);
            inst.setMatrixAt(i, _tmpMat4);
        }
        inst.instanceMatrix.needsUpdate = true;
        this.islandGroup.add(inst);
    }

    _buildCircuitPaths() {
        const count = this.tilePositions.length;
        if (count === 0) return;

        const tubularSegments = this.preset.circuitSegs;
        const radialSegments = this.preset.circuitRadial;
        const geos = [];
        this.circuitRanges = [];
        this.circuitLit = new Array(count).fill(false);

        let vertexCursor = 0;
        const defaultCol = new THREE.Color(0x38bdf8);

        for (let i = 0; i < count; i++) {
            const a = this.tilePositions[i];
            const b = this.tilePositions[(i + 1) % count];
            const mid = new THREE.Vector3().lerpVectors(a, b, 0.5);
            mid.y += Math.min(0.9, a.distanceTo(b) * 0.12);
            const curve = new THREE.QuadraticBezierCurve3(
                new THREE.Vector3(a.x, a.y + 0.05, a.z),
                mid,
                new THREE.Vector3(b.x, b.y + 0.05, b.z)
            );
            const g = new THREE.TubeGeometry(curve, tubularSegments, 0.045, radialSegments, false);
            g.deleteAttribute('uv');
            g.deleteAttribute('normal');
            const vc = g.attributes.position.count;
            const cols = new Float32Array(vc * 3);
            for (let k = 0; k < vc; k++) {
                cols[k * 3] = defaultCol.r;
                cols[k * 3 + 1] = defaultCol.g;
                cols[k * 3 + 2] = defaultCol.b;
            }
            g.setAttribute('color', new THREE.BufferAttribute(cols, 3));
            this.circuitRanges.push({ start: vertexCursor, count: vc });
            vertexCursor += vc;
            geos.push(g);
        }

        const merged = mergeGeometries(geos, false);
        geos.forEach((g) => g.dispose());
        if (!merged) return;

        const mat = new THREE.MeshBasicMaterial({ color: 0xffffff, vertexColors: true });
        this.circuitMesh = new THREE.Mesh(merged, mat);
        this.circuitsGroup.add(this.circuitMesh);
    }

    _buildTilePedestals(mapItems) {
        const count = this.tilePositions.length;
        if (count === 0) return;

        const segs = this.preset.tileSegments;
        const discGeo = new THREE.CylinderGeometry(0.36, 0.42, 0.08, segs);
        const discMat = this._createSurfaceMaterial({ color: 0xffffff, roughness: 0.5 });

        let ringGeo;
        if (this.preset.tileRingMode === 'flat') {
            ringGeo = new THREE.RingGeometry(0.34, 0.44, segs);
            ringGeo.rotateX(-Math.PI / 2);
        } else {
            ringGeo = new THREE.TorusGeometry(0.41, 0.04, 6, Math.max(12, segs));
            ringGeo.rotateX(Math.PI / 2);
        }
        const ringMat = new THREE.MeshBasicMaterial({ color: 0xffffff });

        const starGeo = new THREE.OctahedronGeometry(0.14, 0);
        const starMat = new THREE.MeshBasicMaterial({ color: 0xfacc15 });

        this.tileDiscInstanced = new THREE.InstancedMesh(discGeo, discMat, count);
        this.tileDiscInstanced.castShadow = this.preset.shadows;
        this.tileDiscInstanced.receiveShadow = this.preset.shadows;
        this.tileDiscInstanced.userData.isTileDiscs = true;

        this.tileRingInstanced = new THREE.InstancedMesh(ringGeo, ringMat, count);
        this.tileRingInstanced.userData.isTileRings = true;

        this.tileStarInstanced = new THREE.InstancedMesh(starGeo, starMat, count);
        this.tileStarInstanced.count = 0;

        this.labelBatch = new LabelAtlasBatch(count, {
            cellW: this.preset.labelCellW,
            cellH: this.preset.labelCellH,
            fontPx: this.preset.labelFontPx,
        });

        for (let i = 0; i < count; i++) {
            const pos = this.tilePositions[i];
            const item = mapItems[i] || {};
            const visible = item.isVisible !== false;
            const mustHit = Boolean(item.isMustHit);
            const city = item.city || `${i + 1}`;

            const sc = visible ? _unitScale : _zeroScale;
            _tmpMat4.compose(pos, _tmpQuat.identity(), sc);
            this.tileDiscInstanced.setMatrixAt(i, _tmpMat4);

            _tmpPos.set(pos.x, pos.y + (this.preset.tileRingMode === 'flat' ? 0.045 : 0.04), pos.z);
            _tmpMat4.compose(_tmpPos, _tmpQuat.identity(), sc);
            this.tileRingInstanced.setMatrixAt(i, _tmpMat4);

            this.tileDiscInstanced.setColorAt(i, _tmpCol.setHex(mustHit ? 0xfef08a : 0xfefce8));
            this.tileRingInstanced.setColorAt(i, _tmpCol.setHex(mustHit ? 0xf59e0b : 0x3b82f6));

            this.labelBatch.setPosition(i, pos.x, pos.y + 0.70, pos.z);
            this.labelBatch.drawLabel(i, city, 'default', mustHit, visible);

            this.tileNodes.push({
                index: i,
                pos,
                visible,
                status: 'default',
                lastKey: `${city}|default|${mustHit}`,
            });
        }

        this.tileDiscInstanced.instanceMatrix.needsUpdate = true;
        this.tileRingInstanced.instanceMatrix.needsUpdate = true;
        if (this.tileDiscInstanced.instanceColor) this.tileDiscInstanced.instanceColor.needsUpdate = true;
        if (this.tileRingInstanced.instanceColor) this.tileRingInstanced.instanceColor.needsUpdate = true;

        this.tilesGroup.add(
            this.tileDiscInstanced,
            this.tileRingInstanced,
            this.tileStarInstanced,
            this.labelBatch.mesh
        );
    }

    syncTiles(mapItems = [], squareStates = {}) {
        this.lastMapItems = mapItems;
        this.lastSquareStates = squareStates;
        if (this.tileNodes.length === 0) return;

        let matrixDirty = false;
        let colorDirty = false;
        let circuitDirty = false;
        const newStars = [];
        const ringYOff = this.preset.tileRingMode === 'flat' ? 0.045 : 0.04;

        for (let i = 0; i < this.tileNodes.length; i++) {
            const node = this.tileNodes[i];
            const item = mapItems[i] || {};
            const visible = item.isVisible !== false;
            const st = squareStates[i]?.status || 'default';
            const mustHit = Boolean(item.isMustHit);
            const city = item.city || `${i + 1}`;

            if (node.visible !== visible) {
                node.visible = visible;
                const sc = visible ? _unitScale : _zeroScale;
                _tmpMat4.compose(node.pos, _tmpQuat.identity(), sc);
                this.tileDiscInstanced.setMatrixAt(i, _tmpMat4);
                _tmpPos.set(node.pos.x, node.pos.y + ringYOff, node.pos.z);
                _tmpMat4.compose(_tmpPos, _tmpQuat.identity(), sc);
                this.tileRingInstanced.setMatrixAt(i, _tmpMat4);
                this.labelBatch.setVisible(i, visible);
                matrixDirty = true;
            }
            if (!visible) continue;

            let discHex = 0xfefce8;
            let ringHex = 0x3b82f6;
            if (st === 'success') {
                discHex = 0x10b981;
                ringHex = 0x059669;
                newStars.push(i);
            } else if (st === 'failed') {
                discHex = 0xef4444;
                ringHex = 0xb91c1c;
            } else if (mustHit) {
                discHex = 0xfef08a;
                ringHex = 0xf59e0b;
            }

            if (node.status !== `${st}|${mustHit}`) {
                node.status = `${st}|${mustHit}`;
                this.tileDiscInstanced.setColorAt(i, _tmpCol.setHex(discHex));
                this.tileRingInstanced.setColorAt(i, _tmpCol.setHex(ringHex));
                colorDirty = true;
            }

            if (this.circuitMesh && this.circuitRanges[i]) {
                const lit = st === 'success';
                if (this.circuitLit[i] !== lit) {
                    this.circuitLit[i] = lit;
                    const cAttr = this.circuitMesh.geometry.attributes.color;
                    const { start, count } = this.circuitRanges[i];
                    _tmpCol.setHex(lit ? 0xfde047 : 0x38bdf8);
                    for (let k = start; k < start + count; k++) {
                        cAttr.setXYZ(k, _tmpCol.r, _tmpCol.g, _tmpCol.b);
                    }
                    circuitDirty = true;
                }
            }

            const key = `${city}|${st}|${mustHit}`;
            if (node.lastKey !== key) {
                node.lastKey = key;
                this.labelBatch.drawLabel(i, city, st, mustHit, true);
            }
        }

        if (matrixDirty) {
            this.tileDiscInstanced.instanceMatrix.needsUpdate = true;
            this.tileRingInstanced.instanceMatrix.needsUpdate = true;
        }
        if (colorDirty) {
            if (this.tileDiscInstanced.instanceColor) this.tileDiscInstanced.instanceColor.needsUpdate = true;
            if (this.tileRingInstanced.instanceColor) this.tileRingInstanced.instanceColor.needsUpdate = true;
        }
        if (circuitDirty && this.circuitMesh) {
            this.circuitMesh.geometry.attributes.color.needsUpdate = true;
        }

        this.activeStarIndices = newStars;
        if (this.tileStarInstanced) {
            this.tileStarInstanced.count = newStars.length;
            this._updateStarInstances(this.timer.getElapsed());
        }
        this._markActive();
    }

    _updateStarInstances(elapsed) {
        if (!this.tileStarInstanced || this.activeStarIndices.length === 0) return;
        const rotY = elapsed * 2.0;
        for (let k = 0; k < this.activeStarIndices.length; k++) {
            const idx = this.activeStarIndices[k];
            const pos = this.tilePositions[idx];
            _tmpPos.set(pos.x, pos.y + 0.44 + Math.sin(elapsed * 3.0 + idx) * 0.05, pos.z);
            _tmpQuat.setFromAxisAngle(_tmpVec3.set(0, 1, 0), rotY);
            _tmpMat4.compose(_tmpPos, _tmpQuat, _unitScale);
            this.tileStarInstanced.setMatrixAt(k, _tmpMat4);
        }
        this.tileStarInstanced.instanceMatrix.needsUpdate = true;
    }

    _pawnGeometries(scale) {
        const segs = this.preset.pawnSegments;
        const cacheKey = `${scale}|${segs}`;
        if (!this._pawnGeoCache.has(cacheKey)) {
            const rimGeo = new THREE.CylinderGeometry(0.32 * scale, 0.32 * scale, 0.08 * scale, segs);
            rimGeo.rotateX(Math.PI / 2);
            const geos = {
                baseGeo: new THREE.CylinderGeometry(0.18 * scale, 0.28 * scale, 0.36 * scale, Math.max(8, segs - 2)),
                rimGeo,
                faceGeo: new THREE.CircleGeometry(0.28 * scale, segs),
                indGeo: new THREE.OctahedronGeometry(0.14, 0),
            };
            Object.values(geos).forEach((g) => { g.userData.shared = true; });
            this._pawnGeoCache.set(cacheKey, geos);
        }
        return this._pawnGeoCache.get(cacheKey);
    }

    _getSharedOtherMats() {
        if (!this._sharedOtherMats) {
            const baseMat = this._createSurfaceMaterial({ color: 0x64748b, roughness: 0.45, metalness: 0.1 });
            const rimMat = this._createSurfaceMaterial({ color: 0xe2e8f0, roughness: 0.4, metalness: 0.35 });
            baseMat.userData.shared = true;
            rimMat.userData.shared = true;
            this._sharedOtherMats = { baseMat, rimMat };
        }
        return this._sharedOtherMats;
    }

    _createPawnMesh({ isSelf = true, nickname = '' }) {
        const group = new THREE.Group();
        if (nickname) group.userData.nickname = nickname;

        const scale = isSelf ? 1.0 : 0.72;
        const { baseGeo, rimGeo, faceGeo, indGeo } = this._pawnGeometries(scale);

        let baseMat, rimMat;
        if (isSelf) {
            baseMat = this._createSurfaceMaterial({ color: 0x2563eb, roughness: 0.4, metalness: 0.15 });
            rimMat = this._createSurfaceMaterial({ color: 0xfacc15, roughness: 0.35, metalness: 0.5 });
        } else {
            ({ baseMat, rimMat } = this._getSharedOtherMats());
        }

        const base = new THREE.Mesh(baseGeo, baseMat);
        base.position.y = 0.22 * scale;
        base.castShadow = this.preset.shadows;
        group.add(base);

        const headGroup = new THREE.Group();
        headGroup.position.y = 0.64 * scale;

        const rim = new THREE.Mesh(rimGeo, rimMat);
        rim.castShadow = this.preset.shadows;
        headGroup.add(rim);

        // 單面雙側頭像圓片取代正反兩片獨立 Mesh，每支棋子再省 1 draw call
        const faceMat = new THREE.MeshBasicMaterial({ color: 0xffffff, side: THREE.DoubleSide });
        const face = new THREE.Mesh(faceGeo, faceMat);
        face.position.z = 0.045 * scale;
        face.userData.isFace = true;
        headGroup.add(face);

        group.add(headGroup);

        let indicator = null;
        if (isSelf) {
            const indMat = new THREE.MeshBasicMaterial({ color: 0xfacc15 });
            indicator = new THREE.Mesh(indGeo, indMat);
            indicator.position.y = 1.18;
            group.add(indicator);
        }

        return { group, headGroup, faceMat, indicator };
    }

    async setSelfPlayer({ squareIndex = 0, avatarUrl = null, nickname = '', animateHop = false }) {
        if (this.tilePositions.length === 0) return;
        const safeIdx = Math.max(0, Math.min(squareIndex, this.tilePositions.length - 1));
        const targetPos = this.tilePositions[safeIdx];

        if (!this.selfPawn) {
            this.selfPawn = this._createPawnMesh({ isSelf: true, nickname });
            this.selfPawn.group.position.copy(targetPos);
            this.pawnsGroup.add(this.selfPawn.group);
        }

        if (avatarUrl && this.selfPawn.avatarUrl !== avatarUrl) {
            this.selfPawn.avatarUrl = avatarUrl;
            const tex = await this._loadTexture(avatarUrl);
            if (tex && this.selfPawn) {
                this.selfPawn.faceMat.map = tex;
                this.selfPawn.faceMat.needsUpdate = true;
                this._markActive();
            }
        }

        if (animateHop && this.selfSquareIndex !== safeIdx) {
            this.hopAnim = {
                from: this.selfPawn.group.position.clone(),
                to: targetPos.clone(),
                elapsed: 0,
                duration: 0.28,
            };
            if (!this.userInteracting) {
                this.cameraEaseTarget = targetPos.clone().lerp(DEFAULT_CAM_TARGET, 0.45);
            }
        } else {
            this.hopAnim = null;
            this.selfPawn.group.position.copy(targetPos);
            this.selfPawn.group.scale.set(1, 1, 1);
        }
        this.selfSquareIndex = safeIdx;
        this._lastCamHash = '';
        this._markActive();
    }

    async syncOtherPlayers(players = [], { fallbackAvatarUrl = null } = {}) {
        if (!this.visible) {
            this.pendingOtherPlayers = { players, fallbackAvatarUrl };
            return;
        }
        this.pendingOtherPlayers = null;
        const key = otherPlayersSignature(players, this.tilePositions.length);
        if (key === this.otherPlayersKey) return;
        this.otherPlayersKey = key;

        this._clearGroup(this.othersGroup);
        this.otherBasesInstanced = null;
        this.otherRimsInstanced = null;
        this.otherPlayerMeta = [];
        if (this.tilePositions.length === 0 || players.length === 0) return;

        const bySquare = new Map();
        for (const p of players) {
            const idx = resolvePawnSquare(p.currentSquare, this.tilePositions.length);
            if (idx < 0) continue;
            if (!bySquare.has(idx)) bySquare.set(idx, []);
            bySquare.get(idx).push(p);
        }

        const placements = [];
        for (const [sqIdx, list] of bySquare.entries()) {
            const basePos = this.tilePositions[sqIdx];
            for (let k = 0; k < list.length; k++) {
                const player = list[k];
                const ang = (k / Math.max(1, list.length)) * Math.PI * 2 + 0.6;
                const radius = 0.62;
                placements.push({
                    player,
                    x: basePos.x + Math.cos(ang) * radius,
                    y: basePos.y,
                    z: basePos.z + Math.sin(ang) * radius,
                });
            }
        }
        if (placements.length === 0) return;

        // 其他玩家底座與外框全部合批進 2 個 InstancedMesh (即使全班 30 人在線也只要 2 draw call)
        const scale = 0.72;
        const { baseGeo, rimGeo, faceGeo } = this._pawnGeometries(scale);
        const { baseMat, rimMat } = this._getSharedOtherMats();

        this.otherBasesInstanced = new THREE.InstancedMesh(baseGeo, baseMat, placements.length);
        this.otherBasesInstanced.castShadow = this.preset.shadows;
        this.otherRimsInstanced = new THREE.InstancedMesh(rimGeo, rimMat, placements.length);
        this.otherRimsInstanced.castShadow = this.preset.shadows;

        for (let i = 0; i < placements.length; i++) {
            const { player, x, y, z } = placements[i];
            const nickname = player.nickname || '冒險者';
            _tmpPos.set(x, y + 0.22 * scale, z);
            _tmpMat4.compose(_tmpPos, _tmpQuat.identity(), _unitScale);
            this.otherBasesInstanced.setMatrixAt(i, _tmpMat4);

            const headY = y + 0.64 * scale;
            _tmpPos.set(x, headY, z);
            _tmpMat4.compose(_tmpPos, _tmpQuat.identity(), _unitScale);
            this.otherRimsInstanced.setMatrixAt(i, _tmpMat4);

            const faceMat = new THREE.MeshBasicMaterial({ color: 0xffffff, side: THREE.DoubleSide });
            const face = new THREE.Mesh(faceGeo, faceMat);
            face.position.set(x, headY, z);
            face.userData.nickname = nickname;
            face.userData.isFace = true;
            this.othersGroup.add(face);

            this.otherPlayerMeta.push({ nickname, x, y: headY, z, face, scale });

            const url = player.avatarUrl || fallbackAvatarUrl;
            if (url) {
                this._loadTexture(url)
                    .then((tex) => tex || (fallbackAvatarUrl && url !== fallbackAvatarUrl ? this._loadTexture(fallbackAvatarUrl) : null))
                    .then((tex) => {
                        if (tex && faceMat && face.parent) {
                            faceMat.map = tex;
                            faceMat.needsUpdate = true;
                            this._markActive();
                        }
                    });
            }
        }
        this.otherBasesInstanced.instanceMatrix.needsUpdate = true;
        this.otherRimsInstanced.instanceMatrix.needsUpdate = true;
        this.othersGroup.add(this.otherBasesInstanced, this.otherRimsInstanced);
        this._lastCamHash = '';
        this._markActive();
    }

    async rollDice3D(finalNumber = 1) {
        if (this.disposed || this.contextLost) return;
        this._diceRolling = true;
        this._markActive();

        const materials = DICE_FACE_NUMBERS.map((n) => this._createSurfaceMaterial({
            map: getDiceTexture(n),
            roughness: 0.35,
            metalness: 0.05,
        }));
        const geo = new THREE.BoxGeometry(1.25, 1.25, 1.25);
        const die = new THREE.Mesh(geo, materials);
        die.castShadow = this.preset.shadows;

        const anchor = this.tilePositions[this.selfSquareIndex] || new THREE.Vector3(0, 0.5, 0);
        const startPos = new THREE.Vector3(anchor.x, anchor.y + 5.0, anchor.z);
        const endPos = new THREE.Vector3(anchor.x, anchor.y + 2.1, anchor.z);
        die.position.copy(startPos);
        this.fxGroup.add(die);

        const targetEuler = DICE_TARGET_ROTATIONS[finalNumber] || DICE_TARGET_ROTATIONS[1];
        const spinOffset = new THREE.Euler(Math.PI * 4, Math.PI * 4, Math.PI * 2);

        const animateStep = (durationMs, fn) => new Promise((resolve) => {
            const start = performance.now();
            const tick = (now) => {
                if (this.disposed) { resolve(); return; }
                const t = Math.min(1, (now - start) / durationMs);
                fn(t);
                this._markActive();
                if (t < 1) requestAnimationFrame(tick);
                else resolve();
            };
            requestAnimationFrame(tick);
        });

        try {
            await animateStep(950, (t) => {
                const easeOut = 1 - Math.pow(1 - t, 3);
                const bounce = Math.abs(Math.sin(t * Math.PI * 2.5)) * (1 - t) * 1.4;
                die.position.lerpVectors(startPos, endPos, easeOut);
                die.position.y += bounce;
                die.rotation.set(
                    targetEuler.x + spinOffset.x * (1 - easeOut),
                    targetEuler.y + spinOffset.y * (1 - easeOut),
                    targetEuler.z + spinOffset.z * (1 - easeOut)
                );
            });

            if (!this.disposed) {
                die.rotation.copy(targetEuler);
                await new Promise(r => setTimeout(r, 420));
                await animateStep(180, (t) => {
                    const s = Math.max(0.01, 1 - t);
                    die.scale.setScalar(s);
                });
            }
        } finally {
            this.fxGroup.remove(die);
            geo.dispose();
            materials.forEach(m => m.dispose());
            this._diceRolling = false;
            this._markActive();
        }
    }

    zoomIn() {
        const dir = new THREE.Vector3().subVectors(this.camera.position, this.controls.target);
        const nextLen = Math.max(this.controls.minDistance, dir.length() * 0.8);
        dir.setLength(nextLen);
        this.camera.position.copy(this.controls.target).add(dir);
        this.controls.update();
        this._markActive();
    }

    zoomOut() {
        const dir = new THREE.Vector3().subVectors(this.camera.position, this.controls.target);
        const nextLen = Math.min(this.controls.maxDistance, dir.length() * 1.25);
        dir.setLength(nextLen);
        this.camera.position.copy(this.controls.target).add(dir);
        this.controls.update();
        this._markActive();
    }

    resetCamera() {
        this.cameraEaseTarget = null;
        this.camera.position.copy(DEFAULT_CAM_POS);
        this.controls.target.copy(DEFAULT_CAM_TARGET);
        this.controls.update();
        this._markActive();
    }

    setVisible(visible) {
        this.visible = Boolean(visible);
        this.container.style.display = this.visible ? 'block' : 'none';
        if (this.visible && !this.contextLost) {
            this._handleResize();
            this.timer.reset();
            this.perfMonitor.reset(this.qualityTier);
            if (this.pendingOtherPlayers) {
                const { players, fallbackAvatarUrl } = this.pendingOtherPlayers;
                this.syncOtherPlayers(players, { fallbackAvatarUrl });
            }
            this._markActive();
            this._startLoop();
        } else {
            this._stopLoop();
        }
    }

    _stopLoop() {
        if (this.rafId !== null) {
            cancelAnimationFrame(this.rafId);
            this.rafId = null;
        }
    }

    _isActivelyAnimating(now) {
        return this.userInteracting ||
            Boolean(this.hopAnim) ||
            Boolean(this.cameraEaseTarget) ||
            this._diceRolling ||
            (now - this._lastActivityTime) < 1600;
    }

    _startLoop() {
        if (this.rafId !== null || !this.visible || this.disposed || this.contextLost) return;
        if (typeof document !== 'undefined' && document.hidden) return;

        let lastRafTs = performance.now();
        const loop = (timestamp) => {
            if (!this.visible || this.disposed || this.contextLost) {
                this.rafId = null;
                return;
            }
            const now = typeof timestamp === 'number' ? timestamp : performance.now();
            const active = this._isActivelyAnimating(now);
            const idleFps = this.preset.idleFps;

            // ultra-low 閒置時完全停止空轉，直到下一次互動 / 狀態更新呼叫 _markActive()
            if (!active && !this._forceRenderNext && idleFps <= 0) {
                this.rafId = null;
                return;
            }

            this.rafId = requestAnimationFrame(loop);

            if (!active && !this._forceRenderNext && idleFps > 0) {
                const minInterval = 1000 / idleFps;
                if (now - this._lastRenderTime < minInterval) {
                    lastRafTs = now;
                    return;
                }
            }

            const wallDelta = now - lastRafTs;
            lastRafTs = now;
            this._lastRenderTime = now;
            this._forceRenderNext = false;

            this.timer.update(now);
            const dt = Math.min(0.05, this.timer.getDelta());
            const elapsed = this.timer.getElapsed();
            this._updateAnimations(dt, elapsed);
            this.controls.update();
            this.renderer.render(this.scene, this.camera);

            // 僅在活躍連續渲染時監測掉幀，避免閒置節流被誤判為低 FPS
            if (active && wallDelta > 0) {
                const decision = this.perfMonitor.recordFrame(wallDelta);
                if (decision?.action === 'downgrade') {
                    this.setQualityTier(decision.nextTier, {
                        manual: false,
                        reason: 'auto-downgrade',
                        avgFps: decision.avgFps,
                    });
                } else if (decision?.action === 'fallback2d') {
                    if (this.onAutoFallback2D) {
                        this.onAutoFallback2D({ reason: 'low-fps', avgFps: decision.avgFps });
                    }
                }
            }
        };
        this.rafId = requestAnimationFrame(loop);
    }

    _updateAnimations(dt, elapsed) {
        if (this.preset.oceanMode !== 'flat' || this.preset.floatingAnim) {
            this.oceanUniforms.uOceanTime.value = elapsed;
        }

        if (this.particleSystem && this.particleUniforms) {
            this.particleUniforms.uTime.value = elapsed;
            if (this.particleType === 'stars') {
                this.particleSystem.rotation.y = elapsed * 0.012;
            }
        }

        for (const item of this.floatingObjects) {
            item.obj.position.y = item.baseY + Math.sin(elapsed * item.speed + item.phase) * item.amp;
        }

        if (this.activeStarIndices.length > 0 && this.preset.idleFps !== 0) {
            this._updateStarInstances(elapsed);
        }

        const camMoved = this._checkCameraMoved();

        if (this.selfPawn) {
            if (this.hopAnim) {
                this.hopAnim.elapsed += dt;
                const t = Math.min(1, this.hopAnim.elapsed / this.hopAnim.duration);
                this.selfPawn.group.position.lerpVectors(this.hopAnim.from, this.hopAnim.to, t);
                this.selfPawn.group.position.y += Math.sin(t * Math.PI) * 1.55;
                const sq = t > 0.85 ? 1 + Math.sin(((t - 0.85) / 0.15) * Math.PI) * 0.14 : 1;
                this.selfPawn.group.scale.set(sq, 1 / sq, sq);
                if (t >= 1) {
                    this.selfPawn.group.position.copy(this.hopAnim.to);
                    this.selfPawn.group.scale.set(1, 1, 1);
                    this.hopAnim = null;
                }
            }
            if (camMoved || this.hopAnim) {
                this.selfPawn.headGroup.lookAt(
                    this.camera.position.x,
                    this.selfPawn.headGroup.getWorldPosition(_tmpVec3).y,
                    this.camera.position.z
                );
            }
            if (this.selfPawn.indicator) {
                this.selfPawn.indicator.rotation.y = elapsed * 2.4;
                this.selfPawn.indicator.position.y = 1.18 + Math.sin(elapsed * 3.5) * 0.07;
            }
        }

        if (camMoved && this.otherPlayerMeta.length > 0) {
            const camX = this.camera.position.x;
            const camZ = this.camera.position.z;
            for (let i = 0; i < this.otherPlayerMeta.length; i++) {
                const m = this.otherPlayerMeta[i];
                const yaw = Math.atan2(camX - m.x, camZ - m.z);
                const off = 0.045 * m.scale;
                m.face.position.set(m.x + Math.sin(yaw) * off, m.y, m.z + Math.cos(yaw) * off);
                m.face.rotation.set(0, yaw, 0);
                if (this.otherRimsInstanced) {
                    _tmpPos.set(m.x, m.y, m.z);
                    _tmpQuat.setFromAxisAngle(_tmpVec3.set(0, 1, 0), yaw);
                    _tmpMat4.compose(_tmpPos, _tmpQuat, _unitScale);
                    this.otherRimsInstanced.setMatrixAt(i, _tmpMat4);
                }
            }
            if (this.otherRimsInstanced) this.otherRimsInstanced.instanceMatrix.needsUpdate = true;
        }

        if (this.cameraEaseTarget && !this.userInteracting) {
            this.controls.target.lerp(this.cameraEaseTarget, 0.06);
            if (this.controls.target.distanceTo(this.cameraEaseTarget) < 0.04) {
                this.cameraEaseTarget = null;
            }
        }
    }

    _checkCameraMoved() {
        const p = this.camera.position;
        const hash = `${p.x.toFixed(2)},${p.y.toFixed(2)},${p.z.toFixed(2)}`;
        if (hash !== this._lastCamHash) {
            this._lastCamHash = hash;
            return true;
        }
        return false;
    }

    /** 偵錯/量測用：回傳 renderer.info 與場景統計 (index.html 只在 ?debug3d=1 時掛到 window) */
    getDebugInfo() {
        const info = this.renderer.info;
        let meshes = 0;
        this.scene.traverse((o) => { if (o.isMesh || o.isSprite || o.isPoints) meshes++; });
        return {
            quality: this.qualityTier,
            gpuRenderer: this.gpuRendererInfo,
            calls: info.render.calls,
            triangles: info.render.triangles,
            geometries: info.memory.geometries,
            textures: info.memory.textures,
            programs: info.programs?.length ?? null,
            sceneDrawables: meshes,
            pixelRatio: this.renderer.getPixelRatio(),
            merge: this.mergeStats,
            tiles: this.tileNodes.map((n, i) => ({
                i,
                visible: n.visible,
                key: n.lastKey,
                x: +n.pos.x.toFixed(3),
                z: +n.pos.z.toFixed(3),
            })),
            selfSquare: this.selfPawn ? this.selfSquareIndex : null,
            others: this.otherPlayerMeta.map((m) => m.nickname),
        };
    }

    dispose() {
        this.setVisible(false);
        this.disposed = true;
        document.removeEventListener('visibilitychange', this._onVisibilityChange);

        const domEl = this.renderer?.domElement;
        if (domEl) {
            domEl.removeEventListener('pointerdown', this._onPointerDown);
            domEl.removeEventListener('pointerup', this._onPointerUp);
            domEl.removeEventListener('webglcontextlost', this._onWebGLContextLost, false);
            domEl.removeEventListener('webglcontextrestored', this._onWebGLContextRestored, false);
        }

        this.timer.dispose();
        if (this.resizeObserver) {
            this.resizeObserver.disconnect();
            this.resizeObserver = null;
        }
        if (this.controls) {
            this.controls.dispose();
            this.controls = null;
        }

        if (this.labelBatch) {
            this.labelBatch.dispose();
            this.labelBatch = null;
        }
        if (this.skyMesh) {
            this.scene.remove(this.skyMesh);
            this.skyMesh.geometry.dispose();
            this.skyMesh.material.dispose();
            this.skyMesh = null;
        }
        if (this.oceanMesh) {
            this.scene.remove(this.oceanMesh);
            this.oceanMesh.geometry.dispose();
            this.oceanMesh.material.dispose();
            this.oceanMesh = null;
        }
        if (this.sunLight?.shadow?.map) {
            this.sunLight.shadow.map.dispose();
            this.sunLight.shadow.map = null;
        }

        for (const g of [this.islandGroup, this.tilesGroup, this.circuitsGroup, this.pawnsGroup, this.othersGroup, this.fxGroup, this.particlesGroup]) {
            this._clearGroup(g);
        }
        this.selfPawn = null;
        this.tileDiscInstanced = null;
        this.tileRingInstanced = null;
        this.tileStarInstanced = null;
        this.circuitMesh = null;

        if (this._pawnGeoCache) {
            for (const geos of this._pawnGeoCache.values()) Object.values(geos).forEach((g) => g.dispose());
            this._pawnGeoCache.clear();
        }
        if (this._sharedOtherMats) {
            this._sharedOtherMats.baseMat.dispose();
            this._sharedOtherMats.rimMat.dispose();
            this._sharedOtherMats = null;
        }
        for (const tex of this.textureCache.values()) tex.dispose();
        this.textureCache.clear();
        this._mapPixelCache.clear();
        this._islandFieldCache.clear();
        if (this.dotTexture) {
            this.dotTexture.dispose();
            this.dotTexture = null;
        }

        this.renderer.dispose();
        if (domEl && domEl.parentElement === this.container) {
            this.container.removeChild(domEl);
        }
    }
}
