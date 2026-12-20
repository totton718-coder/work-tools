// 처음 화면: 진행 중인 건(최근 5건) + 상단바 연동 상태·로그인 안내
import { initSync } from './shared/sync.js';
import { listRecent } from './shared/recent-cases.js';

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const won = (n) => (Number.isFinite(Number(n)) && n !== null && n !== '' ? Math.round(Number(n)).toLocaleString('ko-KR') : '');
const md = (d) => (/^\d{4}-(\d{2})-(\d{2})/.exec(d || '') || []).slice(1, 3).join('.');

function render() {
  const list = listRecent();
  const box = document.getElementById('recent-list');
  if (!list.length) {
    box.innerHTML = '<p class="empty">아직 저장한 건이 없습니다. 추산 서류를 저장하면 최근 5건이 여기에 보입니다.</p>';
    return;
  }
  box.innerHTML = list
    .map((c) => {
      const when = c.상태 === '지급결의 완료' ? `지급 ${md(c.지급일)}` : c.상태 === '계좌 미입력' ? '추산 작성 중' : `추산 ${md(c.추산일)}`;
      const sub = [c.업체, won(c.총계) && `${won(c.총계)}원`].filter(Boolean).join(' ');
      const act =
        c.상태 === '지급결의 완료'
          ? '<span class="chip done">지급결의 완료</span>'
          : c.상태 === '계좌 미입력'
            ? '<span class="chip warn">계좌 미입력</span>'
            : `<a class="btn" href="payment.html?case=${encodeURIComponent(c.폴더)}">지급결의 이어하기</a>`;
      return `<div class="rc"><b title="${esc(c.폴더)}">${esc(c.건명 || c.폴더)}</b><span class="sub tnum"><span>${esc(sub)}</span><span>${esc(when)}</span></span><span class="act">${act}</span></div>`;
    })
    .join('');
}

render();
initSync({ onChange: render });
