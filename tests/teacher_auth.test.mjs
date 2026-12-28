// 執行：node --test tests/
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isGoogleVerified, toTeacherUser, baseRole } from '../src/teacher_auth.js';

const ADMIN = 'admin-uid';
const anon = { uid: 'anon-1', isAnonymous: true, emailVerified: false, providerData: [] };
const google = (uid, extra = {}) => ({
    uid, isAnonymous: false, emailVerified: true, email: `${uid}@example.com`,
    displayName: 'T', providerData: [{ providerId: 'google.com' }], ...extra,
});

test('學生端匿名 session 在教師頁視為訪客 (不是帳號不符)', () => {
    assert.equal(toTeacherUser(anon), null);
    assert.equal(baseRole(anon, ADMIN), 'guest');
    assert.equal(isGoogleVerified(anon), false);
});

test('未登入為訪客', () => {
    assert.equal(toTeacherUser(null), null);
    assert.equal(toTeacherUser(undefined), null);
    assert.equal(baseRole(null, ADMIN), 'guest');
});

test('管理員 UID 的 Google 帳號為 admin', () => {
    const u = google(ADMIN);
    assert.equal(toTeacherUser(u), u);
    assert.equal(baseRole(u, ADMIN), 'admin');
});

test('一般 Google 帳號需查白名單 (回傳 null)', () => {
    assert.equal(baseRole(google('t1'), ADMIN), null);
    assert.equal(isGoogleVerified(google('t1')), true);
});

test('非 Google 或未驗證 Email 的非匿名帳號為帳號不符', () => {
    assert.equal(baseRole(google('t2', { emailVerified: false }), ADMIN), 'unverified');
    assert.equal(baseRole(google('t3', { providerData: [{ providerId: 'password' }] }), ADMIN), 'unverified');
});

test('即使匿名帳號 uid 等於管理員 UID 也不給 admin', () => {
    assert.equal(baseRole({ ...anon, uid: ADMIN }, ADMIN), 'guest');
});
