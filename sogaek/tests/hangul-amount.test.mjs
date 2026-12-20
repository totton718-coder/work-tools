import test from 'node:test';
import assert from 'node:assert/strict';
import { hangulAmount, amountPhrase } from '../src/shared/hangul-amount.js';

test('지시서 예시', () => {
  assert.equal(hangulAmount(4107000), '사백일십만칠천');
  assert.equal(amountPhrase(4107000), '금사백일십만칠천원(금4,107,000원)');
});
test('예시 견적서 값 (엑셀 NUMBERSTRING 결과와 동일)', () => {
  assert.equal(hangulAmount(4488000), '사백사십팔만팔천'); // 효성 견적서 C6
  assert.equal(hangulAmount(4488000.33), '사백사십팔만팔천'); // 소수는 버림
});
test('자리 규칙', () => {
  const cases = { 0: '영', 1: '일', 10: '일십', 11: '일십일', 100: '일백', 1000: '일천', 10000: '일만', 10001: '일만일',
    100000: '일십만', 1000000: '일백만', 10000000: '일천만', 100000000: '일억', 100010000: '일억일만', 123456789: '일억이천삼백사십오만육천칠백팔십구',
    1000000000000: '일조', 20300: '이만삼백', 5000500: '오백만오백' };
  for (const [n, s] of Object.entries(cases)) assert.equal(hangulAmount(Number(n)), s, n);
});
