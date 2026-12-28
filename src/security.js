/**
 * 共用安全工具 (Security helpers)
 *
 * 規則：任何來自 Firebase / AI 回應 / URL / 使用者輸入的字串，
 * 若必須放進 innerHTML 或 HTML 屬性字串中，一律先經過 escapeHtml()。
 * 能用 textContent / createElement / setAttribute 時優先使用 DOM API。
 */

const HTML_ESCAPE_MAP = {
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;',
    '`': '&#96;',
};

/** 將任意值轉為可安全放入 HTML 文字節點或「已加引號」屬性值的字串 */
export function escapeHtml(value) {
    return String(value ?? '').replace(/[&<>"'`]/g, ch => HTML_ESCAPE_MAP[ch]);
}

/**
 * 產生要寫入「可執行 JS 原始碼」中的字串常值 (例如匯出的 theme.js)。
 * JSON.stringify 會正確跳脫引號、反斜線與換行，避免字串被提前關閉而注入程式碼。
 */
export function jsString(value) {
    return JSON.stringify(String(value ?? ''))
        .replace(/\u2028/g, '\\u2028')
        .replace(/\u2029/g, '\\u2029')
        .replace(/<\/(script)/gi, '<\\/$1');
}

