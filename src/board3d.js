import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

const DEFAULT_CAM_POS = new THREE.Vector3(0, 16.5, 16.5);
const DEFAULT_CAM_TARGET = new THREE.Vector3(0, 0.5, 0);
// 像素比上限：高 DPI 手機 (dpr 3) 以 1.5 倍渲染即可，fill-rate 約為 dpr 2 的 56%
const MAX_PIXEL_RATIO = 1.5;
const _tmpVec3 = new THREE.Vector3();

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
    const size = 256;
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d');

    ctx.fillStyle = '#fffdf7';
    ctx.fillRect(0, 0, size, size);
    ctx.strokeStyle = '#e2dcd0';
    ctx.lineWidth = 14;
    ctx.strokeRect(7, 7, size - 14, size - 14);

    const pipColor = (num === 1 || num === 4) ? '#e11d48' : '#1e293b';
    ctx.fillStyle = pipColor;

    const c = size / 2;
    const o = 56;
    const r = num === 1 ? 30 : 21;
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

function createLabelTexture(text, status = 'default', isMustHit = false) {
    const raw = String(text || '');
    const label = raw.length > 16 ? raw.slice(0, 15) + '…' : raw;
    const font = 'bold 32px "Microsoft JhengHei", "PingFang TC", system-ui, sans-serif';

    const measureCanvas = document.createElement('canvas');
    const mCtx = measureCanvas.getContext('2d');
    mCtx.font = font;
    const textWidth = mCtx.measureText(label).width;

    const canvasW = Math.max(200, Math.min(580, Math.ceil(textWidth + 68)));
    const canvasH = 88;

    const canvas = document.createElement('canvas');
    canvas.width = canvasW;
    canvas.height = canvasH;
    const ctx = canvas.getContext('2d');
    ctx.clearRect(0, 0, canvasW, canvasH);

    let bg = 'rgba(255, 255, 255, 0.93)';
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

    const pad = 12;
    ctx.beginPath();
    ctx.roundRect(pad, pad, canvasW - pad * 2, canvasH - pad * 2, 28);
    ctx.fillStyle = bg;
    ctx.fill();
    ctx.lineWidth = 5;
    ctx.strokeStyle = border;
    ctx.stroke();

    ctx.fillStyle = fg;
    ctx.font = font;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(label, canvasW / 2, canvasH / 2 + 1);

    const texture = new THREE.CanvasTexture(canvas);
    texture.colorSpace = THREE.SRGBColorSpace;
    return { texture, aspect: canvasW / canvasH };
}

function createSoftDotTexture() {
    const canvas = document.createElement('canvas');
    canvas.width = 64;
    canvas.height = 64;
    const ctx = canvas.getContext('2d');
    const grad = ctx.createRadialGradient(32, 32, 2, 32, 32, 30);
    grad.addColorStop(0, 'rgba(255,255,255,1)');
    grad.addColorStop(0.45, 'rgba(255,255,255,0.75)');
    grad.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 64, 64);
    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
}

export class Board3D {
    constructor(container, { onTileClick = null, onPlayerClick = null } = {}) {
        this.container = container;
        this.onTileClick = onTileClick;
        this.onPlayerClick = onPlayerClick;

        this.visible = true;
        this.rafId = null;
        this.timer = new THREE.Timer();
        this.timer.connect(document);
        this._onVisibilityChange = () => {
            if (document.hidden) this._stopLoop();
            else if (this.visible) { this.timer.reset(); this._startLoop(); }
        };
        document.addEventListener('visibilitychange', this._onVisibilityChange);
        this.otherPlayersKey = null;
        this.pendingOtherPlayers = null;
        this.mergeStats = null;

        this.tilePositions = [];
        this.tileNodes = [];
        this.circuitNodes = [];
        this.floatingObjects = [];
        this.particleSystem = null;
        this.particleConfig = null;
        this.textureCache = new Map();
        this.dotTexture = createSoftDotTexture();
        this.loader = new GLTFLoader();
        this.texLoader = new THREE.TextureLoader();

        this.selfPawn = null;
        this.selfSquareIndex = 0;
        this.disposed = false;
        this.hopAnim = null;
        this.cameraEaseTarget = null;
        this.userInteracting = false;

        this._initScene();
        this._initSkyAndOcean();
        this._initLights();
        this._initControlsAndEvents();
        this._startLoop();
    }

    _initScene() {
        const w = this.container.clientWidth || window.innerWidth;
        const h = this.container.clientHeight || window.innerHeight;

        this.scene = new THREE.Scene();
        this.scene.fog = new THREE.FogExp2(0xd6f0ff, 0.0085);

        this.camera = new THREE.PerspectiveCamera(42, w / h, 0.1, 220);
        this.camera.position.copy(DEFAULT_CAM_POS);

        this.renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
        this.renderer.setSize(w, h);
        this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, MAX_PIXEL_RATIO));
        this.renderer.outputColorSpace = THREE.SRGBColorSpace;
        this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
        this.renderer.toneMappingExposure = 1.08;
        this.renderer.shadowMap.enabled = true;
        // three r187 已移除 PCFSoftShadowMap (會自動降級並在 console 警告)，直接指定 PCFShadowMap
        this.renderer.shadowMap.type = THREE.PCFShadowMap;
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
        const skyGeo = new THREE.SphereGeometry(115, 28, 16);
        this.skyUniforms = {
            topColor: { value: new THREE.Color(0x3a94e6) },
            midColor: { value: new THREE.Color(0x9bdaf8) },
            bottomColor: { value: new THREE.Color(0xe6f7ff) },
        };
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
        this.scene.add(new THREE.Mesh(skyGeo, skyMat));

        const oceanGeo = new THREE.PlaneGeometry(180, 180, 56, 56);
        oceanGeo.rotateX(-Math.PI / 2);
        const oceanMat = new THREE.MeshStandardMaterial({
            color: 0x229ec2,
            roughness: 0.22,
            metalness: 0.12,
            flatShading: true,
        });
        // 海浪改在 vertex shader 計算 (與原本 CPU 版同一公式)，不再每幀改寫 3249 個頂點並重新上傳 buffer。
        // flatShading 的法線由片段導數計算，位移後光影仍正確。
        this.oceanUniforms = { uOceanTime: { value: 0 } };
        oceanMat.onBeforeCompile = (shader) => {
            shader.uniforms.uOceanTime = this.oceanUniforms.uOceanTime;
            shader.vertexShader = 'uniform float uOceanTime;\n' + shader.vertexShader.replace(
                '#include <begin_vertex>',
                '#include <begin_vertex>\n' +
                'transformed.y = sin(position.x * 0.35 + uOceanTime * 1.4) * 0.08 + cos(position.z * 0.32 - uOceanTime * 1.1) * 0.07;'
            );
        };
        oceanMat.customProgramCacheKey = () => 'ocean-waves-v1';
        this.oceanMesh = new THREE.Mesh(oceanGeo, oceanMat);
        this.oceanMesh.receiveShadow = true;
        this.scene.add(this.oceanMesh);
    }

    _initLights() {
        this.hemiLight = new THREE.HemisphereLight(0xe6f7ff, 0x3b9ab0, 1.05);
        this.scene.add(this.hemiLight);

        this.sunLight = new THREE.DirectionalLight(0xfff5de, 1.85);
        this.sunLight.position.set(14, 22, 12);
        this.sunLight.castShadow = true;
        this.sunLight.shadow.mapSize.set(2048, 2048);
        this.sunLight.shadow.camera.near = 2;
        this.sunLight.shadow.camera.far = 65;
        this.sunLight.shadow.camera.left = -16;
        this.sunLight.shadow.camera.right = 16;
        this.sunLight.shadow.camera.top = 16;
        this.sunLight.shadow.camera.bottom = -16;
        this.sunLight.shadow.bias = -0.0005;
        this.scene.add(this.sunLight);

        this.rimLight = new THREE.DirectionalLight(0x9ee0ff, 0.45);
        this.rimLight.position.set(-14, 10, -14);
        this.scene.add(this.rimLight);
    }

    _initControlsAndEvents() {
        this.controls = new OrbitControls(this.camera, this.renderer.domElement);
        this.controls.enableDamping = true;
        this.controls.dampingFactor = 0.07;
        this.controls.target.copy(DEFAULT_CAM_TARGET);
        this.controls.minDistance = 7;
        this.controls.maxDistance = 36;
        this.controls.minPolarAngle = 0.2;
        this.controls.maxPolarAngle = Math.PI * 0.43;

        this.controls.addEventListener('start', () => {
            this.userInteracting = true;
            this.cameraEaseTarget = null;
        });
        this.controls.addEventListener('end', () => {
            this.userInteracting = false;
        });

        this.resizeObserver = new ResizeObserver(() => this._handleResize());
        this.resizeObserver.observe(this.container);

        this.raycaster = new THREE.Raycaster();
        let downX = 0, downY = 0;
        const domEl = this.renderer.domElement;
        domEl.addEventListener('pointerdown', (e) => {
            downX = e.clientX;
            downY = e.clientY;
        });
        domEl.addEventListener('pointerup', (e) => {
            if (!this.visible) return;
            if (Math.hypot(e.clientX - downX, e.clientY - downY) >= 6) return;
            const rect = domEl.getBoundingClientRect();
            const ndc = new THREE.Vector2(
                ((e.clientX - rect.left) / rect.width) * 2 - 1,
                -((e.clientY - rect.top) / rect.height) * 2 + 1
            );
            this.raycaster.setFromCamera(ndc, this.camera);

            // Raycaster 不會略過 visible=false 的物件；隱藏格 (isVisible:false) 在 2D 不存在，3D 也不可點
            const isShown = (o) => { for (let n = o; n; n = n.parent) { if (!n.visible) return false; } return true; };
            const otherHits = this.raycaster.intersectObjects(this.othersGroup.children, true).filter(h => isShown(h.object));
            if (otherHits.length > 0) {
                let obj = otherHits[0].object;
                while (obj && !obj.userData?.nickname) obj = obj.parent;
                if (obj?.userData?.nickname && this.onPlayerClick) {
                    this.onPlayerClick(e, obj.userData.nickname);
                    return;
                }
            }

            const tileHits = this.raycaster.intersectObjects(this.tilesGroup.children, true).filter(h => isShown(h.object));
            if (tileHits.length > 0) {
                let obj = tileHits[0].object;
                while (obj && obj.userData?.tileIndex === undefined) obj = obj.parent;
                if (obj?.userData?.tileIndex !== undefined && this.onTileClick) {
                    this.onTileClick(obj.userData.tileIndex);
                }
            }
        });
    }

    _handleResize() {
        const w = this.container.clientWidth || window.innerWidth;
        const h = this.container.clientHeight || window.innerHeight;
        if (w <= 0 || h <= 0) return;
        this.camera.aspect = w / h;
        this.camera.updateProjectionMatrix();
        this.renderer.setSize(w, h);
    }

    _isCachedTexture(tex) {
        if (!tex) return false;
        for (const t of this.textureCache.values()) if (t === tex) return true;
        return tex === this.dotTexture || [...diceTextureCache.values()].includes(tex);
    }

    _disposeMaterial(m) {
        // 釋放材質自己持有的貼圖 (例如格子標籤 CanvasTexture)；共用快取貼圖 (頭像、底圖、骰子) 保留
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

        this.skyUniforms.topColor.value.set(sky[0]);
        this.skyUniforms.midColor.value.set(sky[1]);
        this.skyUniforms.bottomColor.value.set(sky[2]);
        this.scene.fog.color.set(fog);

        if (water) {
            this.oceanMesh.visible = true;
            this.oceanMesh.material.color.set(water);
        } else {
            this.oceanMesh.visible = false;
        }

        this.sunLight.color.set(sunColor);
        this.sunLight.intensity = sunIntensity;
        this.hemiLight.color.set(ambientSky);
        this.hemiLight.groundColor.set(ambientGround);

        this._buildParticles(particles);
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
        this.particleConfig = null;
        if (!type || type === 'none') return;

        const count = type === 'stars' ? 220 : 140;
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

        const styleMap = {
            fireflies: { color: 0xfde047, size: 0.42, opacity: 0.9 },
            snow: { color: 0xffffff, size: 0.34, opacity: 0.85 },
            stars: { color: 0xe0e7ff, size: 0.65, opacity: 0.9 },
            sparkles: { color: 0xfef08a, size: 0.32, opacity: 0.78 },
            dust: { color: 0xfde68a, size: 0.36, opacity: 0.55 },
        }[type] || { color: 0xffffff, size: 0.35, opacity: 0.8 };

        const mat = new THREE.PointsMaterial({
            color: styleMap.color,
            size: styleMap.size,
            map: this.dotTexture,
            transparent: true,
            opacity: styleMap.opacity,
            depthWrite: false,
            blending: THREE.AdditiveBlending,
        });

        const points = new THREE.Points(geo, mat);
        this.particlesGroup.add(points);
        this.particleSystem = points;
        this.particleConfig = { type, seeds, baseY: new Float32Array(positions) };
    }

    async loadIsland({ glbUrl = null, mapBgUrl = null, coords = [], mapItems = [], scene3d = {} }) {
        this._clearGroup(this.islandGroup);
        this._clearGroup(this.tilesGroup);
        this._clearGroup(this.circuitsGroup);
        this.floatingObjects = [];
        this.tilePositions = [];
        this.tileNodes = [];
        this.circuitNodes = [];

        const resolvedScene = this._applyAtmosphere(scene3d);
        const bp = scene3d.blueprint || null;

        if (glbUrl) {
            await this._loadGLBIsland(glbUrl, coords);
        } else if (
            scene3d.mode === 'auto3d' ||
            resolvedScene.biomeKey === 'auto_lowpoly' ||
            resolvedScene.biomeKey === 'auto_relief'
        ) {
            const style = bp?.surfaceStyle || (resolvedScene.biomeKey === 'auto_relief' ? 'auto_relief' : 'auto_lowpoly');
            await this._buildAutoImageIsland(style, mapBgUrl, coords, bp, scene3d);
        } else if (resolvedScene.biomeKey === 'diorama25d' || scene3d.mode === 'diorama25d') {
            await this._buildDiorama25D(mapBgUrl, coords, bp);
        } else {
            await this._buildProceduralBiomeIsland(resolvedScene.biomeKey, resolvedScene.preset, coords, bp);
        }

        this._buildTilePedestals(mapItems);
        if (resolvedScene.circuitPath) {
            this._buildCircuitPaths();
        }
        this.resetCamera();
    }

    async _loadGLBIsland(glbUrl, coords) {
        const gltf = await new Promise((resolve, reject) => {
            this.loader.load(glbUrl, resolve, undefined, reject);
        });
        const root = gltf.scene;
        const foundAnchors = new Map();

        root.traverse((obj) => {
            if (obj.isMesh) {
                obj.castShadow = true;
                obj.receiveShadow = true;
            }
            if (obj.name && obj.name.startsWith('Tile_')) {
                const idx = parseInt(obj.name.slice(5), 10);
                if (!Number.isNaN(idx)) {
                    const worldPos = new THREE.Vector3();
                    obj.updateWorldMatrix(true, false);
                    obj.getWorldPosition(worldPos);
                    foundAnchors.set(idx, worldPos);
                }
            }
            if (obj.name && (obj.name.startsWith('Cloud_') || obj.name.startsWith('Boat_')) && obj.parent === root) {
                this.floatingObjects.push({
                    obj,
                    baseY: obj.position.y,
                    amp: obj.name.startsWith('Cloud_') ? 0.14 : 0.05,
                    speed: obj.name.startsWith('Cloud_') ? 0.7 : 1.5,
                    phase: obj.position.x * 0.6 + obj.position.z * 0.4,
                });
            }
        });

        this.mergeStats = this._mergeStaticMeshes(root);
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
     * 把 GLB 內靜態、同材質的 mesh 合併成一個，大幅減少 draw call (含陰影 pass)。
     * 不合併：會飄動的 Cloud_/Boat_、Tile_ 錨點、透明材質、多材質、skinned/instanced/morph、
     * 以及負行列式 (鏡像) 變換的 mesh (合併後繞序會反，背面剔除會出錯)。
     */
    _mergeStaticMeshes(root) {
        root.updateMatrixWorld(true);
        const rootInv = new THREE.Matrix4().copy(root.matrixWorld).invert();
        const excluded = new Set();
        root.traverse((obj) => {
            const isDynamicRoot = obj.name && (obj.name.startsWith('Cloud_') || obj.name.startsWith('Boat_') || obj.name.startsWith('Tile_'));
            if (isDynamicRoot) obj.traverse((n) => excluded.add(n));
        });

        const candidates = [];
        const keptGeometries = new Set();
        root.traverse((obj) => {
            if (!obj.isMesh) return;
            // 有子節點的 mesh 不動：移除它會連帶移除未合併的子物件
            const ok = !excluded.has(obj) && obj.children.length === 0 && !obj.isSkinnedMesh && !obj.isInstancedMesh && obj.geometry?.isBufferGeometry &&
                !Array.isArray(obj.material) && obj.material && obj.matrixWorld.determinant() > 0 &&
                Object.keys(obj.geometry.morphAttributes || {}).length === 0 && obj.geometry.groups.length <= 1;
            if (ok) candidates.push(obj);
            else if (obj.geometry) keptGeometries.add(obj.geometry);
        });

        const groups = groupMergeableMeshes(candidates.map((m) => ({
            materialId: m.material.uuid,
            attributes: Object.keys(m.geometry.attributes).map((k) => {
                const at = m.geometry.attributes[k];
                return `${k}:${at.itemSize}:${at.array?.constructor?.name}:${at.normalized ? 1 : 0}`;
            }),
            indexed: Boolean(m.geometry.index),
            transparent: Boolean(m.material.transparent),
        })));

        const before = candidates.length;
        let mergedMeshes = 0, resultMeshes = 0;
        const consumedGeometries = new Set();
        for (const idxList of groups.values()) {
            if (idxList.length < 2) {
                idxList.forEach((i) => keptGeometries.add(candidates[i].geometry));
                continue;
            }
            const meshes = idxList.map((i) => candidates[i]);
            const geos = meshes.map((m) => {
                const g = m.geometry.clone();
                g.applyMatrix4(new THREE.Matrix4().multiplyMatrices(rootInv, m.matrixWorld));
                return g;
            });
            const merged = mergeGeometries(geos, false);
            geos.forEach((g) => g.dispose());
            if (!merged) {
                meshes.forEach((m) => keptGeometries.add(m.geometry));
                continue;
            }
            merged.computeBoundingSphere();
            const mesh = new THREE.Mesh(merged, meshes[0].material);
            mesh.name = `Merged_${meshes[0].material.name || meshes[0].material.uuid.slice(0, 8)}`;
            mesh.castShadow = meshes.some((m) => m.castShadow);
            mesh.receiveShadow = meshes.some((m) => m.receiveShadow);
            for (const m of meshes) {
                consumedGeometries.add(m.geometry);
                m.removeFromParent();
            }
            root.add(mesh);
            mergedMeshes += meshes.length;
            resultMeshes++;
        }
        for (const g of consumedGeometries) if (!keptGeometries.has(g)) g.dispose();
        return { candidates: before, mergedMeshes, mergedInto: resultMeshes };
    }

    async _analyzeMapImage(mapBgUrl, coords = [], blueprint = null) {
        if (!mapBgUrl || mapBgUrl.startsWith('data:image/svg+xml')) return null;

        const img = await new Promise((resolve) => {
            const image = new Image();
            if (!mapBgUrl.startsWith('data:')) image.crossOrigin = 'anonymous';
            image.onload = () => resolve(image);
            image.onerror = () => resolve(null);
            image.src = mapBgUrl;
        });
        if (!img || !img.naturalWidth || !img.naturalHeight) return null;

        const gridW = 64;
        const gridH = 64;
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
            return null;
        }

        // Sample outer 2px border pixels for background/ocean color median
        const borderR = [], borderG = [], borderB = [];
        for (let y = 0; y < gridH; y++) {
            for (let x = 0; x < gridW; x++) {
                if (x < 2 || x >= gridW - 2 || y < 2 || y >= gridH - 2) {
                    const idx = (y * gridW + x) * 4;
                    if (pixels[idx + 3] > 20) {
                        borderR.push(pixels[idx]);
                        borderG.push(pixels[idx + 1]);
                        borderB.push(pixels[idx + 2]);
                    }
                }
            }
        }
        const median = (arr, def) => {
            if (!arr.length) return def;
            const s = arr.slice().sort((a, b) => a - b);
            return s[Math.floor(s.length / 2)];
        };
        const bgR = median(borderR, 120);
        const bgG = median(borderG, 185);
        const bgB = median(borderB, 200);
        const borderIsAquatic = bgB >= bgR * 1.04;

        const thresh = blueprint?.waterThreshold ?? 46;
        const rawLand = new Uint8Array(gridW * gridH);
        for (let i = 0; i < gridW * gridH; i++) {
            const r = pixels[i * 4];
            const g = pixels[i * 4 + 1];
            const b = pixels[i * 4 + 2];
            const a = pixels[i * 4 + 3];
            if (a < 40) {
                rawLand[i] = 0;
                continue;
            }
            const dBg = Math.hypot(r - bgR, g - bgG, b - bgB);
            const looksBlueWater = borderIsAquatic && b > r * 1.12 && b > g * 0.96 && dBg < 76;
            const isWater = dBg < thresh || looksBlueWater;
            rawLand[i] = isWater ? 0 : 1;
        }

        // 1-pass 3x3 majority smoothing to remove clouds/speckles
        const landMask = new Uint8Array(gridW * gridH);
        for (let y = 0; y < gridH; y++) {
            for (let x = 0; x < gridW; x++) {
                let sum = 0, cnt = 0;
                for (let dy = -1; dy <= 1; dy++) {
                    for (let dx = -1; dx <= 1; dx++) {
                        const nx = x + dx, ny = y + dy;
                        if (nx >= 0 && nx < gridW && ny >= 0 && ny < gridH) {
                            sum += rawLand[ny * gridW + nx];
                            cnt++;
                        }
                    }
                }
                landMask[y * gridW + x] = sum >= Math.ceil(cnt / 2) ? 1 : 0;
            }
        }

        // Force solid land under every gameplay tile
        for (const c of coords) {
            const cx = Math.round(((parseFloat(c.left) || 50) / 100) * (gridW - 1));
            const cy = Math.round(((parseFloat(c.top) || 50) / 100) * (gridH - 1));
            for (let dy = -2; dy <= 2; dy++) {
                for (let dx = -2; dx <= 2; dx++) {
                    if (dx * dx + dy * dy <= 6) {
                        const nx = cx + dx, ny = cy + dy;
                        if (nx >= 0 && nx < gridW && ny >= 0 && ny < gridH) {
                            landMask[ny * gridW + nx] = 1;
                        }
                    }
                }
            }
        }

        // 2-pass Chamfer distance transform from ocean boundary into inland
        const distInland = new Float32Array(gridW * gridH);
        const INF = 999;
        for (let y = 0; y < gridH; y++) {
            for (let x = 0; x < gridW; x++) {
                const i = y * gridW + x;
                const onEdge = x === 0 || y === 0 || x === gridW - 1 || y === gridH - 1;
                distInland[i] = landMask[i] ? (onEdge ? 0.5 : INF) : 0;
            }
        }
        for (let y = 0; y < gridH; y++) {
            for (let x = 0; x < gridW; x++) {
                const i = y * gridW + x;
                if (!landMask[i]) continue;
                let d = distInland[i];
                if (x > 0) d = Math.min(d, distInland[i - 1] + 1);
                if (y > 0) d = Math.min(d, distInland[i - gridW] + 1);
                if (x > 0 && y > 0) d = Math.min(d, distInland[i - gridW - 1] + 1.414);
                if (x < gridW - 1 && y > 0) d = Math.min(d, distInland[i - gridW + 1] + 1.414);
                distInland[i] = d;
            }
        }
        for (let y = gridH - 1; y >= 0; y--) {
            for (let x = gridW - 1; x >= 0; x--) {
                const i = y * gridW + x;
                if (!landMask[i]) continue;
                let d = distInland[i];
                if (x < gridW - 1) d = Math.min(d, distInland[i + 1] + 1);
                if (y < gridH - 1) d = Math.min(d, distInland[i + gridW] + 1);
                if (x < gridW - 1 && y < gridH - 1) d = Math.min(d, distInland[i + gridW + 1] + 1.414);
                if (x > 0 && y < gridH - 1) d = Math.min(d, distInland[i + gridW - 1] + 1.414);
                distInland[i] = d;
            }
        }

        let detectedWaterHex = null;
        if (borderIsAquatic) {
            const col = new THREE.Color(bgR / 255, bgG / 255, bgB / 255);
            const hsl = {};
            col.getHSL(hsl);
            col.setHSL(hsl.h, Math.min(0.85, Math.max(0.45, hsl.s + 0.15)), Math.min(0.52, Math.max(0.28, hsl.l * 0.78)));
            detectedWaterHex = '#' + col.getHexString();
        }

        return {
            gridW,
            gridH,
            aspect: img.naturalWidth / img.naturalHeight,
            pixels,
            landMask,
            distInland,
            detectedWaterHex,
            img,
        };
    }

    async _buildAutoImageIsland(surfaceStyle, mapBgUrl, coords, blueprint = null, scene3d = {}) {
        const analysis = await this._analyzeMapImage(mapBgUrl, coords, blueprint);
        if (!analysis) {
            await this._buildDiorama25D(mapBgUrl, coords, blueprint);
            return;
        }

        const { gridW, gridH, aspect, pixels, landMask, distInland, detectedWaterHex } = analysis;
        if (blueprint?.water === undefined && scene3d.water === undefined && detectedWaterHex && this.oceanMesh.visible) {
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
        const segs = 52;
        const geo = new THREE.PlaneGeometry(width, depth, segs, segs);
        geo.rotateX(-Math.PI / 2);
        const pos = geo.attributes.position;
        const colors = new Float32Array(pos.count * 3);

        const sampleGrid = (u, v) => {
            const gx = Math.max(0, Math.min(gridW - 1, Math.round(u * (gridW - 1))));
            const gy = Math.max(0, Math.min(gridH - 1, Math.round(v * (gridH - 1))));
            const idx = gy * gridW + gx;
            const pIdx = idx * 4;
            return {
                isLand: landMask[idx] === 1,
                dist: distInland[idx],
                r: pixels[pIdx] / 255,
                g: pixels[pIdx + 1] / 255,
                b: pixels[pIdx + 2] / 255,
            };
        };

        const tmpCol = new THREE.Color();
        const hsl = {};

        for (let i = 0; i < pos.count; i++) {
            const x = pos.getX(i);
            const z = pos.getZ(i);
            const u = x / width + 0.5;
            const v = z / depth + 0.5;
            const cell = sampleGrid(u, v);

            let y;
            if (!cell.isLand) {
                y = -0.46;
            } else {
                const luma = 0.299 * cell.r + 0.587 * cell.g + 0.114 * cell.b;
                const coast = 0.14 + Math.min(1.0, cell.dist / 5.0) * 0.40;
                const peak = Math.pow(Math.min(1.0, cell.dist / 13.5), 1.35) * 1.65 * elevScale;
                const detail = (1.0 - luma) * 0.24 * elevScale + Math.sin(x * 1.4 + z * 1.1) * 0.05;
                y = Math.max(0.06, coast + peak + detail);
            }

            // Smooth level plateaus around gameplay tiles
            for (const t of mapped) {
                const d = Math.hypot(x - t.x, z - t.z);
                if (d < 0.95) {
                    const w = Math.pow(1.0 - d / 0.95, 2);
                    const gu = t.x / width + 0.5;
                    const gv = t.z / depth + 0.5;
                    const tCell = sampleGrid(gu, gv);
                    const targetH = Math.max(0.38, 0.28 + Math.min(1.0, tCell.dist / 8.0) * 0.48 * elevScale);
                    y = y * (1.0 - 0.88 * w) + targetH * (0.88 * w);
                }
            }
            pos.setY(i, y);

            // Vertex colors for auto_lowpoly
            if (y < 0.02) {
                tmpCol.setHex(0x3ec6bc);
            } else if (y < 0.19 && cell.dist < 1.6) {
                tmpCol.setHex(0xf2dfa8);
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

        geo.computeVertexNormals();

        let mat;
        if (surfaceStyle === 'auto_relief') {
            const mapTex = await this._loadTexture(mapBgUrl);
            mat = mapTex
                ? new THREE.MeshStandardMaterial({ map: mapTex, roughness: 0.78, flatShading: true })
                : new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.80, flatShading: true });
        } else {
            geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
            mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.80, flatShading: true });
        }

        const islandMesh = new THREE.Mesh(geo, mat);
        islandMesh.receiveShadow = true;
        islandMesh.castShadow = true;
        this.islandGroup.add(islandMesh);

        // Fast bilinear surface height lookup on the (segs+1) x (segs+1) PlaneGeometry grid
        const stride = segs + 1;
        const sampleSurfaceY = (wx, wz) => {
            const fu = Math.max(0, Math.min(segs, (wx / width + 0.5) * segs));
            const fv = Math.max(0, Math.min(segs, (wz / depth + 0.5) * segs));
            const ix = Math.min(segs - 1, Math.floor(fu));
            const iz = Math.min(segs - 1, Math.floor(fv));
            const tx = fu - ix;
            const tz = fv - iz;
            const y00 = pos.getY(iz * stride + ix);
            const y10 = pos.getY(iz * stride + ix + 1);
            const y01 = pos.getY((iz + 1) * stride + ix);
            const y11 = pos.getY((iz + 1) * stride + ix + 1);
            return (y00 * (1 - tx) + y10 * tx) * (1 - tz) + (y01 * (1 - tx) + y11 * tx) * tz;
        };

        for (const t of mapped) {
            this.tilePositions.push(new THREE.Vector3(t.x, Math.max(0.20, sampleSurfaceY(t.x, t.z)) + 0.04, t.z));
        }

        // Place Part B blueprint landmarks
        const placedLandmarks = this._placeBlueprintLandmarks(blueprint?.landmarks, width, depth, sampleSurfaceY);

        // Scatter Part A color-aware automatic props
        if (blueprint?.autoProps !== false) {
            let treeCount = 0;
            let boatCount = 0;
            const isSafe = (px, pz) =>
                mapped.every(t => Math.hypot(px - t.x, pz - t.z) > 0.92) &&
                placedLandmarks.every(l => Math.hypot(px - l.x, pz - l.z) > 1.05);

            for (let i = 0; i < 64 && treeCount < 32; i++) {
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
                            new THREE.MeshStandardMaterial({ color: 0x6e7b74, roughness: 0.9, flatShading: true })
                        );
                        rock.position.set(px, py + 0.10, pz);
                        rock.castShadow = true;
                        rock.receiveShadow = true;
                        this.islandGroup.add(rock);
                        treeCount++;
                    } else if (isGreenish || i % 3 === 0) {
                        const prop = this._createBiomeProp(py > 0.95 ? 'night_forest' : 'tropical', i);
                        prop.position.set(px, py - 0.03, pz);
                        this.islandGroup.add(prop);
                        treeCount++;
                    }
                } else if (!cell.isLand && boatCount < 2 && cell.dist === 0 && i % 7 === 0) {
                    const boat = this._createLandmarkProp('boat', 0.85);
                    boat.position.set(px, 0.04, pz);
                    boat.rotation.y = ang;
                    this.islandGroup.add(boat);
                    this.floatingObjects.push({ obj: boat, baseY: 0.04, amp: 0.05, speed: 1.5, phase: i });
                    boatCount++;
                }
            }
        }

        if (blueprint?.water !== null && scene3d.water !== null) {
            this._addPerimeterClouds();
        }
        if (!(blueprint?.circuitPath ?? scene3d.circuitPath)) {
            this._addSteppingStones();
        }
    }

    _placeBlueprintLandmarks(landmarks, width, depth, getY) {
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
            this.islandGroup.add(prop);
            if (lm.type === 'boat') {
                this.floatingObjects.push({ obj: prop, baseY: 0.04, amp: 0.05, speed: 1.5, phase: i * 0.9 });
            }
            placed.push({ x: lx, z: lz });
        }
        return placed;
    }

    _createLandmarkProp(type, scale = 1.0) {
        const g = new THREE.Group();
        const add = (geo, color, x, y, z, rx = 0, ry = 0, rz = 0, extra = {}) => {
            const mat = new THREE.MeshStandardMaterial({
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
            m.castShadow = true;
            m.receiveShadow = true;
            g.add(m);
            return m;
        };

        switch (type) {
            case 'castle': {
                add(new THREE.BoxGeometry(1.0, 0.78, 0.9), 0xf5f0df, 0, 0.39, 0);
                add(new THREE.ConeGeometry(0.62, 0.65, 4), 0xf59e0b, 0, 1.08, 0, 0, Math.PI / 4, 0, { metalness: 0.35 });
                for (const [tx, tz] of [[-0.48, -0.42], [0.48, -0.42], [-0.48, 0.42], [0.48, 0.42]]) {
                    add(new THREE.CylinderGeometry(0.16, 0.16, 0.95, 8), 0xf5f0df, tx, 0.48, tz);
                    add(new THREE.ConeGeometry(0.22, 0.42, 8), 0xef4444, tx, 1.16, tz);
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
                add(new THREE.CylinderGeometry(0.14, 0.24, 0.95, 10), 0xf8fafc, 0, 0.47, 0);
                add(new THREE.CylinderGeometry(0.17, 0.17, 0.20, 10), 0xfacc15, 0, 1.02, 0, 0, 0, 0, { emissive: 0xf59e0b, emissiveIntensity: 0.7 });
                add(new THREE.ConeGeometry(0.21, 0.24, 10), 0xdc2626, 0, 1.24, 0);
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
                add(new THREE.CylinderGeometry(0.08, 0.09, 0.72, 8), 0xc2410c, -0.26, 0.64, 0.15);
                add(new THREE.CylinderGeometry(0.08, 0.09, 0.72, 8), 0xc2410c, 0.22, 0.64, 0.15);
                break;
            }
            case 'bank': {
                add(new THREE.BoxGeometry(0.92, 0.14, 0.68), 0xf8fafc, 0, 0.07, 0);
                add(new THREE.BoxGeometry(0.76, 0.42, 0.50), 0xf8fafc, 0, 0.35, 0.04);
                for (const cx of [-0.26, -0.09, 0.09, 0.26]) {
                    add(new THREE.CylinderGeometry(0.04, 0.04, 0.42, 8), 0xe2e8f0, cx, 0.35, -0.26);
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
                add(new THREE.CylinderGeometry(0.26, 0.78, 0.95, 9), 0x57534e, 0, 0.47, 0);
                add(new THREE.CylinderGeometry(0.22, 0.24, 0.12, 9), 0xf97316, 0, 0.92, 0, 0, 0, 0, { emissive: 0xea580c, emissiveIntensity: 1.2 });
                break;
            }
            case 'pyramid': {
                add(new THREE.ConeGeometry(0.75, 0.92, 4), 0xeab308, 0, 0.46, 0, 0, Math.PI / 4, 0);
                break;
            }
            case 'rocket': {
                add(new THREE.CylinderGeometry(0.18, 0.20, 0.72, 10), 0xf8fafc, 0, 0.46, 0);
                add(new THREE.ConeGeometry(0.19, 0.34, 10), 0xef4444, 0, 0.99, 0);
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
                add(new THREE.CylinderGeometry(0.12, 0.24, 0.88, 8), 0xf8fafc, 0, 0.44, 0);
                for (let i = 0; i < 4; i++) {
                    add(new THREE.BoxGeometry(0.08, 0.48, 0.03), 0xf59e0b, 0, 0.78, -0.18, 0, 0, (i * Math.PI) / 2);
                }
                break;
            }
            case 'boat': {
                add(new THREE.BoxGeometry(0.76, 0.18, 0.32), 0x92400e, 0, 0.10, 0);
                add(new THREE.CylinderGeometry(0.025, 0.025, 0.72, 6), 0x78350f, 0, 0.48, 0);
                add(new THREE.ConeGeometry(0.32, 0.58, 3), 0xfef9c3, 0.06, 0.56, 0, 0, 0, 0);
                break;
            }
            case 'animal':
            default: {
                add(new THREE.CylinderGeometry(0.36, 0.40, 0.14, 10), 0xd6d3c9, 0, 0.07, 0);
                add(new THREE.IcosahedronGeometry(0.30, 1), 0x1e293b, 0, 0.42, 0);
                add(new THREE.IcosahedronGeometry(0.24, 1), 0x1e293b, 0, 0.82, 0);
                add(new THREE.CylinderGeometry(0.28, 0.28, 0.05, 10), 0xd97706, 0, 1.02, 0);
                add(new THREE.ConeGeometry(0.18, 0.16, 8), 0xd97706, 0, 1.11, 0);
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
            new THREE.MeshStandardMaterial({ color: 0xedd393, roughness: 0.85, flatShading: true })
        );
        reefMesh.position.y = 0.02;
        reefMesh.receiveShadow = true;
        reefMesh.castShadow = true;
        this.islandGroup.add(reefMesh);

        const frameMesh = new THREE.Mesh(
            new THREE.BoxGeometry(width + 0.7, 0.48, depth + 0.7),
            new THREE.MeshStandardMaterial({ color: 0x8d5b36, roughness: 0.72 })
        );
        frameMesh.position.y = 0.36;
        frameMesh.receiveShadow = true;
        frameMesh.castShadow = true;
        this.islandGroup.add(frameMesh);

        const topGeo = new THREE.BoxGeometry(width, 0.42, depth);
        const sideMat = new THREE.MeshStandardMaterial({ color: 0x5aa84f, roughness: 0.8 });
        const topMat = tex
            ? new THREE.MeshStandardMaterial({ map: tex, roughness: 0.75 })
            : new THREE.MeshStandardMaterial({ color: 0x74c365, roughness: 0.8 });
        const plateau = new THREE.Mesh(topGeo, [sideMat, sideMat, topMat, sideMat, sideMat, sideMat]);
        plateau.position.y = 0.45;
        plateau.receiveShadow = true;
        plateau.castShadow = true;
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
        this._placeBlueprintLandmarks(blueprint?.landmarks, width, depth, () => surfaceY);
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

        const segs = 34;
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
        geo.computeVertexNormals();

        const islandMesh = new THREE.Mesh(
            geo,
            new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.82, flatShading: true })
        );
        islandMesh.receiveShadow = true;
        islandMesh.castShadow = true;
        this.islandGroup.add(islandMesh);

        for (const t of mapped) {
            this.tilePositions.push(new THREE.Vector3(t.x, Math.max(0.25, sampleY(t.x, t.z)) + 0.04, t.z));
        }

        const placedLandmarks = this._placeBlueprintLandmarks(blueprint?.landmarks, 16.5, 16.5, sampleY);

        const propGroup = new THREE.Group();
        const isSafe = (x, z) =>
            mapped.every(t => Math.hypot(x - t.x, z - t.z) > 1.05) &&
            placedLandmarks.every(l => Math.hypot(x - l.x, z - l.z) > 1.05) &&
            Math.hypot(x, z) < 7.6;

        for (let i = 0; i < 42; i++) {
            const ang = i * 2.39996;
            const r = 1.6 + Math.sqrt(i / 42) * 6.0;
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
        this.islandGroup.add(propGroup);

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
                    new THREE.IcosahedronGeometry(0.42 * s, 1),
                    new THREE.MeshStandardMaterial({ color: 0x38bdf8, roughness: 0.25, metalness: 0.4, flatShading: true })
                );
                dome.position.y = 0.20 * s;
                const base = new THREE.Mesh(
                    new THREE.CylinderGeometry(0.48 * s, 0.52 * s, 0.18 * s, 8),
                    new THREE.MeshStandardMaterial({ color: 0xe2e8f0, roughness: 0.4, metalness: 0.5 })
                );
                base.position.y = 0.09 * s;
                g.add(base, dome);
            } else {
                const rock = new THREE.Mesh(
                    new THREE.DodecahedronGeometry(0.32 * s, 0),
                    new THREE.MeshStandardMaterial({ color: 0x9a3412, roughness: 0.9, flatShading: true })
                );
                rock.position.y = 0.22 * s;
                g.add(rock);
            }
        } else if (biomeKey === 'night_forest') {
            if (seed % 3 === 0) {
                const crystal = new THREE.Mesh(
                    new THREE.ConeGeometry(0.22 * s, 0.85 * s, 6),
                    new THREE.MeshStandardMaterial({
                        color: seed % 2 === 0 ? 0x38bdf8 : 0xa855f7,
                        emissive: seed % 2 === 0 ? 0x0ea5e9 : 0x9333ea,
                        emissiveIntensity: 0.9,
                        roughness: 0.2,
                        flatShading: true,
                    })
                );
                crystal.position.y = 0.42 * s;
                g.add(crystal);
            } else {
                const trunk = new THREE.Mesh(new THREE.CylinderGeometry(0.06 * s, 0.08 * s, 0.35 * s, 6), new THREE.MeshStandardMaterial({ color: 0x4b3322 }));
                trunk.position.y = 0.16 * s;
                const cone = new THREE.Mesh(new THREE.ConeGeometry(0.34 * s, 0.72 * s, 6), new THREE.MeshStandardMaterial({ color: 0x1e4e5f, flatShading: true }));
                cone.position.y = 0.56 * s;
                g.add(trunk, cone);
            }
        } else if (biomeKey === 'snow') {
            if (seed % 4 === 0) {
                const spire = new THREE.Mesh(
                    new THREE.ConeGeometry(0.28 * s, 0.92 * s, 6),
                    new THREE.MeshStandardMaterial({ color: 0x7dd3fc, roughness: 0.2, flatShading: true })
                );
                spire.position.y = 0.46 * s;
                g.add(spire);
            } else {
                const trunk = new THREE.Mesh(new THREE.CylinderGeometry(0.06 * s, 0.08 * s, 0.35 * s, 6), new THREE.MeshStandardMaterial({ color: 0x5c4033 }));
                trunk.position.y = 0.16 * s;
                const cone = new THREE.Mesh(new THREE.ConeGeometry(0.34 * s, 0.68 * s, 6), new THREE.MeshStandardMaterial({ color: 0xecfeff, flatShading: true }));
                cone.position.y = 0.54 * s;
                g.add(trunk, cone);
            }
        } else if (biomeKey === 'desert') {
            if (seed % 5 === 0) {
                const pyr = new THREE.Mesh(
                    new THREE.ConeGeometry(0.55 * s, 0.72 * s, 4),
                    new THREE.MeshStandardMaterial({ color: 0xd97706, roughness: 0.85, flatShading: true })
                );
                pyr.rotation.y = Math.PI / 4;
                pyr.position.y = 0.36 * s;
                g.add(pyr);
            } else {
                const cac = new THREE.Mesh(
                    new THREE.CylinderGeometry(0.11 * s, 0.13 * s, 0.65 * s, 7),
                    new THREE.MeshStandardMaterial({ color: 0x15803d, roughness: 0.8, flatShading: true })
                );
                cac.position.y = 0.32 * s;
                g.add(cac);
            }
        } else {
            const trunk = new THREE.Mesh(new THREE.CylinderGeometry(0.06 * s, 0.08 * s, 0.38 * s, 6), new THREE.MeshStandardMaterial({ color: 0x6b4226 }));
            trunk.position.y = 0.18 * s;
            const crown = new THREE.Mesh(
                new THREE.IcosahedronGeometry(0.30 * s, 1),
                new THREE.MeshStandardMaterial({ color: seed % 2 === 0 ? 0x2f8f3b : 0x58b845, flatShading: true })
            );
            crown.position.y = 0.48 * s;
            g.add(trunk, crown);
        }
        g.traverse((m) => { if (m.isMesh) { m.castShadow = true; m.receiveShadow = true; } });
        return g;
    }

    _addPerimeterClouds() {
        const cloudMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.85, flatShading: true });
        const cloudSpots = [[-9.2, 4.3, -6.2], [9.4, 4.6, 5.2], [-8.8, 4.1, 7.2], [9.0, 4.4, -7.2]];
        for (const [cx, cy, cz] of cloudSpots) {
            const cg = new THREE.Group();
            cg.position.set(cx, cy, cz);
            for (const [ox, oy, oz, r] of [[0, 0, 0, 0.65], [-0.55, -0.05, 0.1, 0.45], [0.55, -0.05, -0.1, 0.48]]) {
                const m = new THREE.Mesh(new THREE.IcosahedronGeometry(r, 1), cloudMat);
                m.position.set(ox, oy, oz);
                m.scale.set(1.2, 0.75, 1.0);
                cg.add(m);
            }
            this.islandGroup.add(cg);
            this.floatingObjects.push({ obj: cg, baseY: cy, amp: 0.15, speed: 0.7, phase: cx });
        }
    }

    _addSteppingStones() {
        const stoneMat = new THREE.MeshStandardMaterial({ color: 0xe2d6be, roughness: 0.85, flatShading: true });
        const stoneGeo = new THREE.CylinderGeometry(0.11, 0.13, 0.06, 7);
        for (let i = 0; i < this.tilePositions.length - 1; i++) {
            const a = this.tilePositions[i];
            const b = this.tilePositions[i + 1];
            const dist = a.distanceTo(b);
            if (dist > 6.5) continue;
            const steps = Math.max(2, Math.floor(dist / 0.55));
            for (let s = 1; s < steps; s++) {
                const p = new THREE.Vector3().lerpVectors(a, b, s / steps);
                const m = new THREE.Mesh(stoneGeo, stoneMat);
                m.position.set(p.x, p.y - 0.01, p.z);
                m.receiveShadow = true;
                this.islandGroup.add(m);
            }
        }
    }

    _buildCircuitPaths() {
        for (let i = 0; i < this.tilePositions.length; i++) {
            const a = this.tilePositions[i];
            const b = this.tilePositions[(i + 1) % this.tilePositions.length];
            const mid = new THREE.Vector3().lerpVectors(a, b, 0.5);
            mid.y += Math.min(0.9, a.distanceTo(b) * 0.12);
            const curve = new THREE.QuadraticBezierCurve3(a.clone().setY(a.y + 0.05), mid, b.clone().setY(b.y + 0.05));
            const geo = new THREE.TubeGeometry(curve, 12, 0.045, 6, false);
            const mat = new THREE.MeshStandardMaterial({
                color: 0x38bdf8,
                emissive: 0x0ea5e9,
                emissiveIntensity: 0.28,
                roughness: 0.25,
            });
            const mesh = new THREE.Mesh(geo, mat);
            this.circuitsGroup.add(mesh);
            this.circuitNodes.push({ mesh, mat });
        }
    }

    _buildTilePedestals(mapItems) {
        const discGeo = new THREE.CylinderGeometry(0.36, 0.42, 0.08, 16);
        const ringGeo = new THREE.TorusGeometry(0.41, 0.04, 8, 24);
        ringGeo.rotateX(Math.PI / 2);
        const starGeo = new THREE.OctahedronGeometry(0.14, 0);

        for (let i = 0; i < this.tilePositions.length; i++) {
            const pos = this.tilePositions[i];
            const group = new THREE.Group();
            group.position.copy(pos);
            group.userData.tileIndex = i;

            const discMat = new THREE.MeshStandardMaterial({ color: 0xfefce8, roughness: 0.5 });
            const disc = new THREE.Mesh(discGeo, discMat);
            disc.receiveShadow = true;
            disc.castShadow = true;
            disc.userData.tileIndex = i;

            const ringMat = new THREE.MeshStandardMaterial({
                color: 0x3b82f6,
                roughness: 0.4,
                emissive: 0x1d4ed8,
                emissiveIntensity: 0.15,
            });
            const ring = new THREE.Mesh(ringGeo, ringMat);
            ring.position.y = 0.04;
            ring.userData.tileIndex = i;

            const starMat = new THREE.MeshStandardMaterial({
                color: 0xfacc15,
                emissive: 0xeab308,
                emissiveIntensity: 0.4,
                roughness: 0.3,
                metalness: 0.5,
            });
            const star = new THREE.Mesh(starGeo, starMat);
            star.position.y = 0.46;
            star.visible = false;

            const city = mapItems[i]?.city || `${i + 1}`;
            const { texture: labelTex, aspect } = createLabelTexture(city, 'default', Boolean(mapItems[i]?.isMustHit));
            const labelMat = new THREE.SpriteMaterial({ map: labelTex, transparent: true, depthTest: false });
            const label = new THREE.Sprite(labelMat);
            label.position.set(0, 0.70, 0);
            label.scale.set(0.44 * aspect, 0.44, 1);
            label.renderOrder = 2;

            group.add(disc, ring, star, label);
            this.tilesGroup.add(group);
            // 與 syncTiles() 的 key 相同，避免第一次同步時把 20 張標籤貼圖全部重畫一次
            const lastKey = `${city}|default|${Boolean(mapItems[i]?.isMustHit)}`;
            this.tileNodes.push({ group, disc, discMat, ring, ringMat, star, label, lastKey });
        }
    }

    syncTiles(mapItems = [], squareStates = {}) {
        for (let i = 0; i < this.tileNodes.length; i++) {
            const node = this.tileNodes[i];
            const item = mapItems[i] || {};
            const visible = item.isVisible !== false;
            node.group.visible = visible;
            if (!visible) continue;

            const st = squareStates[i]?.status || 'default';
            const mustHit = Boolean(item.isMustHit);
            const city = item.city || `${i + 1}`;

            if (st === 'success') {
                node.discMat.color.setHex(0x10b981);
                node.ringMat.color.setHex(0x059669);
                node.ringMat.emissive.setHex(0x10b981);
                node.ringMat.emissiveIntensity = 0.45;
                node.star.visible = true;
            } else if (st === 'failed') {
                node.discMat.color.setHex(0xef4444);
                node.ringMat.color.setHex(0xb91c1c);
                node.ringMat.emissive.setHex(0xef4444);
                node.ringMat.emissiveIntensity = 0.35;
                node.star.visible = false;
            } else if (mustHit) {
                node.discMat.color.setHex(0xfef08a);
                node.ringMat.color.setHex(0xf59e0b);
                node.ringMat.emissive.setHex(0xf59e0b);
                node.ringMat.emissiveIntensity = 0.55;
                node.star.visible = false;
            } else {
                node.discMat.color.setHex(0xfefce8);
                node.ringMat.color.setHex(0x3b82f6);
                node.ringMat.emissive.setHex(0x1d4ed8);
                node.ringMat.emissiveIntensity = 0.15;
                node.star.visible = false;
            }

            if (this.circuitNodes[i]) {
                const lit = st === 'success';
                this.circuitNodes[i].mat.color.setHex(lit ? 0xfde047 : 0x38bdf8);
                this.circuitNodes[i].mat.emissive.setHex(lit ? 0xfacc15 : 0x0ea5e9);
                this.circuitNodes[i].mat.emissiveIntensity = lit ? 1.35 : 0.28;
            }

            const key = `${city}|${st}|${mustHit}`;
            if (node.lastKey !== key) {
                node.lastKey = key;
                const oldMap = node.label.material.map;
                const { texture, aspect } = createLabelTexture(city, st, mustHit);
                node.label.material.map = texture;
                node.label.material.needsUpdate = true;
                node.label.scale.set(0.44 * aspect, 0.44, 1);
                if (oldMap) oldMap.dispose();
            }
        }
    }

    _pawnGeometries(scale) {
        // 同尺寸棋子共用幾何 (標記 shared，_clearGroup 不釋放；dispose() 時統一釋放)
        if (!this._pawnGeoCache) this._pawnGeoCache = new Map();
        if (!this._pawnGeoCache.has(scale)) {
            const rimGeo = new THREE.CylinderGeometry(0.32 * scale, 0.32 * scale, 0.08 * scale, 24);
            rimGeo.rotateX(Math.PI / 2);
            const geos = {
                baseGeo: new THREE.CylinderGeometry(0.18 * scale, 0.28 * scale, 0.36 * scale, 14),
                rimGeo,
                faceGeo: new THREE.CircleGeometry(0.28 * scale, 24),
                indGeo: new THREE.OctahedronGeometry(0.14, 0),
            };
            Object.values(geos).forEach((g) => { g.userData.shared = true; });
            this._pawnGeoCache.set(scale, geos);
        }
        return this._pawnGeoCache.get(scale);
    }

    _createPawnMesh({ isSelf = true, nickname = '' }) {
        const group = new THREE.Group();
        if (nickname) group.userData.nickname = nickname;

        const scale = isSelf ? 1.0 : 0.72;
        const { baseGeo, rimGeo, faceGeo, indGeo } = this._pawnGeometries(scale);
        const baseMat = new THREE.MeshStandardMaterial({
            color: isSelf ? 0x2563eb : 0x64748b,
            roughness: 0.4,
            metalness: 0.15,
        });
        const base = new THREE.Mesh(baseGeo, baseMat);
        base.position.y = 0.22 * scale;
        base.castShadow = true;
        group.add(base);

        const headGroup = new THREE.Group();
        headGroup.position.y = 0.64 * scale;

        const rimMat = new THREE.MeshStandardMaterial({
            color: isSelf ? 0xfacc15 : 0xe2e8f0,
            roughness: 0.35,
            metalness: 0.5,
        });
        const rim = new THREE.Mesh(rimGeo, rimMat);
        rim.castShadow = true;
        headGroup.add(rim);

        const faceMat = new THREE.MeshBasicMaterial({ color: 0xffffff, side: THREE.DoubleSide });
        const faceFront = new THREE.Mesh(faceGeo, faceMat);
        faceFront.position.z = 0.045 * scale;
        const faceBack = new THREE.Mesh(faceGeo, faceMat);
        faceBack.position.z = -0.045 * scale;
        faceBack.rotation.y = Math.PI;
        headGroup.add(faceFront, faceBack);

        group.add(headGroup);

        let indicator = null;
        if (isSelf) {
            const indMat = new THREE.MeshStandardMaterial({
                color: 0xfacc15,
                emissive: 0xf59e0b,
                emissiveIntensity: 0.55,
                roughness: 0.25,
            });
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
    }

    async syncOtherPlayers(players = [], { fallbackAvatarUrl = null } = {}) {
        // 2D 模式下 3D 畫面不可見：先記住最新名單，切回 3D 時再建 (setVisible 會套用)
        if (!this.visible) {
            this.pendingOtherPlayers = { players, fallbackAvatarUrl };
            return;
        }
        this.pendingOtherPlayers = null;
        // Firebase 每次有人加分都會觸發；外觀 (格子/頭像/暱稱) 沒變就不重建 mesh
        const key = otherPlayersSignature(players, this.tilePositions.length);
        if (key === this.otherPlayersKey) return;
        this.otherPlayersKey = key;

        this._clearGroup(this.othersGroup);
        if (this.tilePositions.length === 0 || players.length === 0) return;

        const bySquare = new Map();
        for (const p of players) {
            // 與 2D 相同：格子索引無效 (undefined/越界) 就不畫，而不是夾到第 0 或最後一格
            const idx = resolvePawnSquare(p.currentSquare, this.tilePositions.length);
            if (idx < 0) continue;
            if (!bySquare.has(idx)) bySquare.set(idx, []);
            bySquare.get(idx).push(p);
        }

        for (const [sqIdx, list] of bySquare.entries()) {
            const basePos = this.tilePositions[sqIdx];
            for (let k = 0; k < list.length; k++) {
                const player = list[k];
                const ang = (k / Math.max(1, list.length)) * Math.PI * 2 + 0.6;
                const radius = 0.62;
                const pawn = this._createPawnMesh({ isSelf: false, nickname: player.nickname || '冒險者' });
                pawn.group.position.set(
                    basePos.x + Math.cos(ang) * radius,
                    basePos.y,
                    basePos.z + Math.sin(ang) * radius
                );
                this.othersGroup.add(pawn.group);
                const url = player.avatarUrl || fallbackAvatarUrl;
                if (url) {
                    // 與 2D createImg(..., FALLBACK_AVATAR_URL) 一致：頭像載入失敗改用備用圖
                    this._loadTexture(url)
                        .then((tex) => tex || (fallbackAvatarUrl && url !== fallbackAvatarUrl ? this._loadTexture(fallbackAvatarUrl) : null))
                        .then((tex) => {
                            if (tex && pawn.faceMat && pawn.group.parent) {
                                pawn.faceMat.map = tex;
                                pawn.faceMat.needsUpdate = true;
                            }
                        });
                }
            }
        }
    }

    async rollDice3D(finalNumber = 1) {
        const materials = DICE_FACE_NUMBERS.map((n) => new THREE.MeshStandardMaterial({
            map: getDiceTexture(n),
            roughness: 0.35,
            metalness: 0.05,
        }));
        const geo = new THREE.BoxGeometry(1.25, 1.25, 1.25);
        const die = new THREE.Mesh(geo, materials);
        die.castShadow = true;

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
                const t = Math.min(1, (now - start) / durationMs);
                fn(t);
                if (t < 1) requestAnimationFrame(tick);
                else resolve();
            };
            requestAnimationFrame(tick);
        });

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

        die.rotation.copy(targetEuler);
        await new Promise(r => setTimeout(r, 420));

        await animateStep(180, (t) => {
            const s = Math.max(0.01, 1 - t);
            die.scale.setScalar(s);
        });

        this.fxGroup.remove(die);
        geo.dispose();
        materials.forEach(m => m.dispose()); // 骰子貼圖為模組層快取，重複使用
    }

    zoomIn() {
        const dir = new THREE.Vector3().subVectors(this.camera.position, this.controls.target);
        const nextLen = Math.max(this.controls.minDistance, dir.length() * 0.8);
        dir.setLength(nextLen);
        this.camera.position.copy(this.controls.target).add(dir);
        this.controls.update();
    }

    zoomOut() {
        const dir = new THREE.Vector3().subVectors(this.camera.position, this.controls.target);
        const nextLen = Math.min(this.controls.maxDistance, dir.length() * 1.25);
        dir.setLength(nextLen);
        this.camera.position.copy(this.controls.target).add(dir);
        this.controls.update();
    }

    resetCamera() {
        this.cameraEaseTarget = null;
        this.camera.position.copy(DEFAULT_CAM_POS);
        this.controls.target.copy(DEFAULT_CAM_TARGET);
        this.controls.update();
    }

    setVisible(visible) {
        this.visible = Boolean(visible);
        this.container.style.display = this.visible ? 'block' : 'none';
        if (this.visible) {
            this._handleResize();
            this.timer.reset();
            if (this.pendingOtherPlayers) {
                const { players, fallbackAvatarUrl } = this.pendingOtherPlayers;
                this.syncOtherPlayers(players, { fallbackAvatarUrl });
            }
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

    _startLoop() {
        if (this.rafId !== null || !this.visible || this.disposed) return;
        if (typeof document !== 'undefined' && document.hidden) return; // 分頁隱藏時不跑，visibilitychange 會再啟動
        const loop = (timestamp) => {
            if (!this.visible) {
                this.rafId = null;
                return;
            }
            this.rafId = requestAnimationFrame(loop);
            this.timer.update(timestamp);
            const dt = Math.min(0.05, this.timer.getDelta());
            const elapsed = this.timer.getElapsed();
            this._updateAnimations(dt, elapsed);
            this.controls.update();
            this.renderer.render(this.scene, this.camera);
        };
        this.rafId = requestAnimationFrame(loop);
    }

    _updateAnimations(dt, elapsed) {
        // 海浪在 GPU 計算 (見 _initSkyAndOcean)，這裡只推進時間
        this.oceanUniforms.uOceanTime.value = elapsed;

        if (this.particleSystem && this.particleConfig) {
            const pPos = this.particleSystem.geometry.attributes.position;
            const { type, seeds } = this.particleConfig;
            if (type === 'snow') {
                for (let i = 0; i < pPos.count; i++) {
                    let y = pPos.getY(i) - dt * 1.1;
                    if (y < 0.2) y = 7.2;
                    pPos.setY(i, y);
                    pPos.setX(i, pPos.getX(i) + Math.sin(elapsed + seeds[i]) * dt * 0.25);
                }
                pPos.needsUpdate = true;
            } else if (type === 'fireflies' || type === 'sparkles' || type === 'dust') {
                const speed = type === 'fireflies' ? 1.4 : 0.8;
                for (let i = 0; i < pPos.count; i++) {
                    const baseY = this.particleConfig.baseY[i * 3 + 1];
                    pPos.setY(i, baseY + Math.sin(elapsed * speed + seeds[i]) * 0.45);
                }
                pPos.needsUpdate = true;
            } else if (type === 'stars') {
                this.particleSystem.rotation.y = elapsed * 0.012;
            }
        }

        for (const item of this.floatingObjects) {
            item.obj.position.y = item.baseY + Math.sin(elapsed * item.speed + item.phase) * item.amp;
        }

        for (let i = 0; i < this.tileNodes.length; i++) {
            const node = this.tileNodes[i];
            if (!node.group.visible) continue;
            if (node.star.visible) {
                node.star.rotation.y = elapsed * 2.0;
                node.star.position.y = 0.44 + Math.sin(elapsed * 3.0 + i) * 0.05;
            }
        }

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
            this.selfPawn.headGroup.lookAt(
                this.camera.position.x,
                this.selfPawn.headGroup.getWorldPosition(_tmpVec3).y,
                this.camera.position.z
            );
            if (this.selfPawn.indicator) {
                this.selfPawn.indicator.rotation.y = elapsed * 2.4;
                this.selfPawn.indicator.position.y = 1.18 + Math.sin(elapsed * 3.5) * 0.07;
            }
        }

        for (const child of this.othersGroup.children) {
            const head = child.children[1];
            if (head) {
                const wy = head.getWorldPosition(_tmpVec3).y;
                head.lookAt(this.camera.position.x, wy, this.camera.position.z);
            }
        }

        if (this.cameraEaseTarget && !this.userInteracting) {
            this.controls.target.lerp(this.cameraEaseTarget, 0.06);
            if (this.controls.target.distanceTo(this.cameraEaseTarget) < 0.04) {
                this.cameraEaseTarget = null;
            }
        }
    }

    /** 偵錯/量測用：回傳 renderer.info 與場景統計 (index.html 只在 ?debug3d=1 時掛到 window) */
    getDebugInfo() {
        const info = this.renderer.info;
        let meshes = 0;
        this.scene.traverse((o) => { if (o.isMesh || o.isSprite || o.isPoints) meshes++; });
        return {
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
                visible: n.group.visible,
                key: n.lastKey,
                x: +n.group.position.x.toFixed(3),
                z: +n.group.position.z.toFixed(3),
            })),
            selfSquare: this.selfPawn ? this.selfSquareIndex : null,
            others: this.othersGroup.children.map((c) => c.userData.nickname),
        };
    }

    dispose() {
        this.setVisible(false);
        this.disposed = true;
        document.removeEventListener('visibilitychange', this._onVisibilityChange);
        this.timer.dispose();
        this.resizeObserver.disconnect();
        this.controls.dispose();
        for (const g of [this.islandGroup, this.tilesGroup, this.circuitsGroup, this.pawnsGroup, this.othersGroup, this.fxGroup, this.particlesGroup]) {
            this._clearGroup(g);
        }
        this.selfPawn = null;
        if (this._pawnGeoCache) {
            for (const geos of this._pawnGeoCache.values()) Object.values(geos).forEach((g) => g.dispose());
            this._pawnGeoCache.clear();
        }
        for (const tex of this.textureCache.values()) tex.dispose();
        this.textureCache.clear();
        this.renderer.dispose();
        this.dotTexture.dispose();
        if (this.renderer.domElement.parentElement === this.container) {
            this.container.removeChild(this.renderer.domElement);
        }
    }
}
