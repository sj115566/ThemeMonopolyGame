// 執行：node --test tests/
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { escapeHtml, jsString } from '../src/security.js';

const PAYLOADS = [
    '<img src=x onerror=alert(1)>',
    '"><script>alert(1)</script>',
    "' onmouseover='alert(1)",
    '</textarea><svg onload=alert(1)>',
    '`${alert(1)}`',
    'a & b',
];

test('escapeHtml 跳脫所有 HTML 特殊字元', () => {
    assert.equal(escapeHtml('<img src=x onerror=alert(1)>'), '&lt;img src=x onerror=alert(1)&gt;');
    assert.equal(escapeHtml(`"'&<>\``), '&quot;&#39;&amp;&lt;&gt;&#96;');
    for (const p of PAYLOADS) {
        const out = escapeHtml(p);
        assert.ok(!/[<>"'`]/.test(out), `未跳脫: ${out}`);
    }
});

test('escapeHtml 處理 null / undefined / 數字', () => {
    assert.equal(escapeHtml(null), '');
    assert.equal(escapeHtml(undefined), '');
    assert.equal(escapeHtml(42), '42');
});

test('jsString 產生的 JS 字串常值無法跳出並注入程式碼', () => {
    globalThis.__pwned = false;
    const evil = [
        '"; globalThis.__pwned = true; "',
        "\\\"; globalThis.__pwned = true; //",
        'line1\nline2\u2028\u2029',
        '</script><script>globalThis.__pwned=true</script>',
        ...PAYLOADS,
    ];
    for (const v of evil) {
        const code = `return { name: ${jsString(v)} };`;
        const obj = new Function(code)();
        assert.equal(obj.name, v, 'round-trip 應完全相同');
        assert.ok(!/<\/script/i.test(jsString(v)), '不可出現 </script');
    }
    assert.equal(globalThis.__pwned, false);
});
