// 화면 오른쪽 아래 알림 메시지
let box = null;

/**
 * kind: ok | info | warn | error
 * action: { label, onClick } — 알림 안에 버튼(예: 되돌리기). 누르면 알림이 닫힘
 */
export function toast(message, kind = 'info', { action, ms } = {}) {
  if (!box) {
    box = document.createElement('div');
    box.className = 'toasts';
    box.setAttribute('aria-live', 'polite');
    document.body.append(box);
  }
  const el = document.createElement('div');
  el.className = `toast ${kind}`;
  el.textContent = message;
  if (action) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'toast-act';
    b.textContent = action.label;
    b.onclick = () => {
      el.remove();
      action.onClick();
    };
    el.append(' ', b);
  }
  const close = document.createElement('button');
  close.type = 'button';
  close.className = 'toast-x';
  close.textContent = '✕';
  close.title = '닫기';
  close.onclick = () => el.remove();
  el.append(close);
  box.append(el);
  if (kind !== 'error') setTimeout(() => el.remove(), ms || (kind === 'warn' ? 9000 : action ? 8000 : 5000));
  return el;
}
