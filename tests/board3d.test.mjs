// 3D 棋盤的純邏輯測試 + 「3D 與 2D 一致性」資料層檢查 (不需要 WebGL / 瀏覽器)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import { resolvePawnSquare, groupMergeableMeshes, otherPlayersSignature } from '../src/board3d.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

test('resolvePawnSquare: 與 2D drawShadows 一致，無效格子不顯示 (不夾到 0 / 最後一格)', () => {
    assert.equal(resolvePawnSquare(0, 20), 0);
    assert.equal(resolvePawnSquare(19, 20), 19);
    assert.equal(resolvePawnSquare('7', 20), 7, 'Firebase 偶爾存成字串；2D 的 coords["7"] 也取得到');
    assert.equal(resolvePawnSquare(20, 20), -1);
    assert.equal(resolvePawnSquare(-1, 20), -1);
    assert.equal(resolvePawnSquare(undefined, 20), -1);
    assert.equal(resolvePawnSquare(null, 20), -1);
    assert.equal(resolvePawnSquare(2.5, 20), -1);
    assert.equal(resolvePawnSquare('', 20), -1);
    assert.equal(resolvePawnSquare(0, 0), -1, '島嶼尚未載入 (0 格) 時不畫');
});

test('groupMergeableMeshes: 只合併同材質且屬性相同者，透明/無材質排除', () => {
    const groups = groupMergeableMeshes([
        { materialId: 'a', attributes: ['position', 'normal'], indexed: true, transparent: false },
        { materialId: 'a', attributes: ['normal', 'position'], indexed: true, transparent: false },
        { materialId: 'a', attributes: ['position', 'normal', 'uv'], indexed: true, transparent: false },
        { materialId: 'a', attributes: ['position', 'normal'], indexed: false, transparent: false },
        { materialId: 'b', attributes: ['position', 'normal'], indexed: true, transparent: false },
        { materialId: 'c', attributes: ['position'], indexed: true, transparent: true },
        { materialId: null, attributes: ['position'], indexed: true, transparent: false },
    ]);
    const lists = [...groups.values()].map(l => l.join(','));
    assert.ok(lists.includes('0,1'), '屬性順序不同仍視為同一組');
    assert.ok(lists.includes('2'));
    assert.ok(lists.includes('3'), 'indexed 與 non-indexed 不可混合');
    assert.ok(lists.includes('4'));
    assert.ok(!lists.some(l => l.split(',').includes('5')), '透明材質不合併 (會破壞排序)');
    assert.ok(!lists.some(l => l.split(',').includes('6')));
});

test('otherPlayersSignature: 只有格子/頭像/暱稱改變才重建，分數變動不重建', () => {
    const a = [{ currentSquare: 3, avatarUrl: 'x.png', nickname: 'A', currentScore: 1 }];
    const b = [{ currentSquare: 3, avatarUrl: 'x.png', nickname: 'A', currentScore: 9 }];
    const c = [{ currentSquare: 4, avatarUrl: 'x.png', nickname: 'A' }];
    assert.equal(otherPlayersSignature(a, 20), otherPlayersSignature(b, 20));
    assert.notEqual(otherPlayersSignature(a, 20), otherPlayersSignature(c, 20));
    assert.notEqual(otherPlayersSignature(a, 20), otherPlayersSignature(a, 0), '島嶼載入後 (格數改變) 需重建');
});

function loadThemeConfig(id) {
    const ctx = { window: {} };
    vm.runInNewContext(fs.readFileSync(path.join(root, 'public/modules', id, 'theme.js'), 'utf8'), ctx);
    return ctx.window.CURRENT_THEME_CONFIG;
}

function readGlbAnchors(file) {
    const buf = fs.readFileSync(file);
    assert.equal(buf.toString('ascii', 0, 4), 'glTF');
    const json = JSON.parse(buf.slice(20, 20 + buf.readUInt32LE(12)).toString('utf8'));
    const anchors = new Map();
    for (const n of json.nodes || []) {
        if (n.name && n.name.startsWith('Tile_')) anchors.set(parseInt(n.name.slice(5), 10), n.translation || [0, 0, 0]);
    }
    return anchors;
}

const themes = fs.readdirSync(path.join(root, 'public/modules'), { withFileTypes: true })
    .filter(d => d.isDirectory() && fs.existsSync(path.join(root, 'public/modules', d.name, 'theme.js')))
    .map(d => d.name);

for (const id of themes) {
    test(`主題 ${id}: 3D 模型的 Tile_ 錨點與 2D BOARD_COORDINATES 數量、順序、位置一致`, () => {
        const cfg = loadThemeConfig(id);
        const model = cfg.MODEL_3D || cfg.SCENE_3D?.model;
        if (!model) return; // 無 GLB 的主題由程式依座標生成，必然一致
        const anchors = readGlbAnchors(path.join(root, 'public/modules', id, model));
        const coords = cfg.BOARD_COORDINATES;
        assert.equal(anchors.size, coords.length, 'GLB 錨點數 = 2D 格數');
        coords.forEach((c, i) => {
            assert.ok(anchors.has(i), `缺少 Tile_${String(i).padStart(2, '0')}`);
            const [x, , z] = anchors.get(i);
            // 與 board3d 缺錨點時的 fallback 相同映射 (pct/100 - 0.5) * 20；現有三個 GLB 皆精確符合
            const ex = (parseFloat(c.left) / 100 - 0.5) * 20;
            const ez = (parseFloat(c.top) / 100 - 0.5) * 20;
            assert.ok(Math.hypot(x - ex, z - ez) < 0.05, `第 ${i} 格偏差 ${Math.hypot(x - ex, z - ez).toFixed(3)}`);
        });
    });
}
