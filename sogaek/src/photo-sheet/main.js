// 사진대지 단독 페이지 (7단계에서 지급결의 화면에 합쳐질 예정)
import { mountPhotoSheet } from './editor.js';
import { ensureCanvasFont } from '../shared/fonts.js';
import { toast } from '../shared/toast.js';
import { initSync } from '../shared/sync.js';

initSync();

(async () => {
  // 미리보기 글자를 PDF 와 같은 폰트(Pretendard)로 표시
  await ensureCanvasFont().catch(() => {});
  try {
    window.__photoSheet = await mountPhotoSheet(document.getElementById('photo-sheet'), { toast });
    // 화면 제목을 도구 막대 맨 앞으로(시안)
    const h1 = document.querySelector('main > h1');
    if (h1) document.querySelector('.ps-toolbar')?.prepend(h1);
  } catch (e) {
    document.getElementById('photo-sheet').textContent = `화면을 시작하지 못했습니다: ${e.message}`;
  }
})();
