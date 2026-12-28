/**
 * 主題產生器 UI 小元件：取代原生 alert / confirm / prompt。
 * 純前端、無相依套件；樣式寫在 src/creator_ui.css。
 *
 * - toast(message, kind?)              → 非阻斷式提示 (kind: 'auto' | 'info' | 'success' | 'warn' | 'error')
 * - confirmDialog(message, opts?)      → Promise<boolean>   (取代 confirm)
 * - promptDialog(message, def, opts?)  → Promise<string|null> (取代 prompt；取消回傳 null，與原生行為相同)
 */

const ICONS = { info: 'ℹ️', success: '✅', warn: '⚠️', error: '⛔' };

/** 依訊息內容推測提示種類（只影響顏色與圖示） */
export function guessKind(message) {
    const s = String(message ?? '');
    if (/^\s*✅/.test(s) || /成功|完畢|已複製/.test(s)) return 'success';
    if (/❌|失敗|錯誤|無法|不正確/.test(s)) return 'error';
    if (/請先|至少|上限|尚未/.test(s)) return 'warn';
    return 'info';
}

function stack() {
    let el = document.getElementById('ui-toast-stack');
    if (!el) {
        el = document.createElement('div');
        el.id = 'ui-toast-stack';
        el.setAttribute('role', 'status');
        el.setAttribute('aria-live', 'polite');
        document.body.appendChild(el);
    }
    return el;
}

export function toast(message, kind = 'auto') {
    const k = kind === 'auto' ? guessKind(message) : (ICONS[kind] ? kind : 'info');
    const text = String(message ?? '').replace(/^\s*(✅|❌|⚠️)\s*/, '');
    const item = document.createElement('div');
    item.className = 'ui-toast';
    item.dataset.kind = k;
    const icon = document.createElement('span'); icon.className = 'ui-toast-icon'; icon.textContent = ICONS[k];
    const msg = document.createElement('span'); msg.className = 'ui-toast-msg'; msg.textContent = text;
    const close = document.createElement('button'); close.type = 'button'; close.className = 'ui-toast-close';
    close.setAttribute('aria-label', '關閉提示'); close.textContent = '✕';
    item.append(icon, msg, close);
    const box = stack();
    box.appendChild(item);
    while (box.children.length > 4) box.firstElementChild.remove();

    let timer = null;
    const dismiss = () => {
        clearTimeout(timer);
        item.classList.add('is-leaving');
        setTimeout(() => item.remove(), 200);
    };
    close.addEventListener('click', dismiss);
    timer = setTimeout(dismiss, k === 'error' ? 9000 : k === 'warn' ? 6000 : 4000);
    item.addEventListener('mouseenter', () => clearTimeout(timer));
    item.addEventListener('mouseleave', () => { timer = setTimeout(dismiss, 2500); });
    return item;
}

function openDialog({ title, message, okText, cancelText, danger, withInput, defaultValue }) {
    return new Promise(resolve => {
        const prevFocus = document.activeElement;
        const backdrop = document.createElement('div');
        backdrop.className = 'ui-dialog-backdrop';
        const dlg = document.createElement('div');
        dlg.className = 'ui-dialog';
        dlg.setAttribute('role', withInput ? 'dialog' : 'alertdialog');
        dlg.setAttribute('aria-modal', 'true');

        const h = document.createElement('h3'); h.textContent = title; h.id = 'ui-dialog-title';
        dlg.setAttribute('aria-labelledby', h.id);
        const p = document.createElement('p'); p.textContent = message;
        dlg.append(h, p);

        let input = null;
        if (withInput) {
            input = document.createElement('input');
            input.type = 'text';
            input.value = defaultValue ?? '';
            input.setAttribute('aria-label', title);
            dlg.appendChild(input);
        }

        const actions = document.createElement('div'); actions.className = 'ui-dialog-actions';
        const cancel = document.createElement('button'); cancel.type = 'button'; cancel.className = 'ui-btn-cancel'; cancel.textContent = cancelText;
        const ok = document.createElement('button'); ok.type = 'button'; ok.className = 'ui-btn-ok' + (danger ? ' is-danger' : ''); ok.textContent = okText;
        actions.append(cancel, ok);
        dlg.appendChild(actions);
        backdrop.appendChild(dlg);
        document.body.appendChild(backdrop);

        const finish = (val) => {
            document.removeEventListener('keydown', onKey, true);
            backdrop.remove();
            if (prevFocus && typeof prevFocus.focus === 'function') prevFocus.focus();
            resolve(val);
        };
        const onOk = () => finish(withInput ? input.value : true);
        const onCancel = () => finish(withInput ? null : false);
        const onKey = (e) => {
            if (e.key === 'Escape') { e.preventDefault(); onCancel(); }
            else if (e.key === 'Enter' && (e.target === input || (!withInput && e.target !== cancel))) { e.preventDefault(); onOk(); }
            else if (e.key === 'Tab') { // 簡易焦點循環
                const f = [input, cancel, ok].filter(Boolean);
                const i = f.indexOf(document.activeElement);
                e.preventDefault();
                f[(i + (e.shiftKey ? -1 : 1) + f.length) % f.length].focus();
            }
        };
        ok.addEventListener('click', onOk);
        cancel.addEventListener('click', onCancel);
        backdrop.addEventListener('click', (e) => { if (e.target === backdrop) onCancel(); });
        document.addEventListener('keydown', onKey, true);
        (input || (danger ? cancel : ok)).focus();
        if (input) input.select();
    });
}

export function confirmDialog(message, opts = {}) {
    return openDialog({
        title: opts.title || '請確認', message, okText: opts.okText || '確定', cancelText: opts.cancelText || '取消',
        danger: !!opts.danger, withInput: false,
    });
}

export function promptDialog(message, defaultValue = '', opts = {}) {
    return openDialog({
        title: opts.title || '請輸入', message, okText: opts.okText || '確定', cancelText: opts.cancelText || '取消',
        danger: false, withInput: true, defaultValue,
    });
}
