// pdf-lib 용 fontkit 어댑터
// 이유(1단계 검증): pdf-lib 기본 @pdf-lib/fontkit 의 서브셋 기능이 Pretendard 한글 글리프를 깨뜨림
//  → 원본 fontkit 2.x 의 서브셋을 사용. fontkit 2 는 encodeStream() 대신 encode() 를 제공하므로 감싸서 맞춘다.
import * as fontkit2 from 'fontkit';

function onceStream(bytes) {
  const handlers = {};
  const s = {
    on(evt, cb) {
      handlers[evt] = cb;
      return s;
    },
  };
  queueMicrotask(() => {
    try {
      handlers.data?.(bytes);
      handlers.end?.();
    } catch (e) {
      handlers.error?.(e);
    }
  });
  return s;
}

export const fontkitAdapter = {
  create(data) {
    const font = fontkit2.create(data instanceof Uint8Array ? data : new Uint8Array(data));
    const createSubset = font.createSubset.bind(font);
    font.createSubset = () => {
      const subset = createSubset();
      subset.encodeStream = () => onceStream(subset.encode());
      return subset;
    };
    return font;
  },
};
