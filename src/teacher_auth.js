// 教師頁 (tool_theme_creator.html) 的登入身分判斷：純函式，方便測試。
// 學生端 (index.html) 會以匿名方式登入 Firebase；同一瀏覽器再開教師頁時，
// auth.currentUser 會是該匿名帳號。教師頁必須把匿名帳號視為「訪客」，
// 而不是「已登入但帳號不符」，否則會隱藏「以 Google 登入」按鈕。
// 注意：這裡不會登出匿名帳號，以免影響學生端的排行榜/進度。

/** 是否為已驗證 Email 的 Google 帳號 (非匿名) */
export function isGoogleVerified(u) {
    return !!u && !u.isAnonymous && u.emailVerified === true
        && (u.providerData || []).some(p => p && p.providerId === 'google.com');
}

/** 教師頁視角下的使用者：未登入或匿名 (學生端 session) 一律回傳 null (訪客) */
export function toTeacherUser(u) {
    if (!u || u.isAnonymous) return null;
    return u;
}

/**
 * 不需查詢資料庫即可決定的角色；回傳 null 表示需再查 RTDB 白名單 (teachers / teacher_requests)。
 * @returns {'guest'|'unverified'|'admin'|null}
 */
export function baseRole(u, adminUid) {
    const tu = toTeacherUser(u);
    if (!tu) return 'guest';
    if (!isGoogleVerified(tu)) return 'unverified';
    if (adminUid && tu.uid === adminUid) return 'admin';
    return null;
}
