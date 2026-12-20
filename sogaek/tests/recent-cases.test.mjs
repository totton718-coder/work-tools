import test from 'node:test';
import assert from 'node:assert/strict';

// 브라우저 저장소 흉내
const store = new Map();
globalThis.localStorage = { getItem: (k) => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k) };
const { recordCase, listRecent, MAX_RECENT } = await import('../src/shared/recent-cases.js');
const { loadSettings } = await import('../src/shared/settings.js');

test('최근 건은 최대 5건만, 최신 순', async () => {
  for (let i = 1; i <= 7; i++) {
    recordCase(`2026.11.0${i}_건${i}`, { 건명: `건${i}`, 총계: i * 1000, 상태: '추산 완료' });
    await new Promise((r) => setTimeout(r, 2));
  }
  const list = listRecent();
  assert.equal(MAX_RECENT, 5);
  assert.equal(list.length, 5);
  assert.deepEqual(list.map((c) => c.건명), ['건7', '건6', '건5', '건4', '건3']);
  assert.equal(Object.keys(loadSettings().recentCases).length, 5); // 저장(연동)되는 것도 5건
});

test('같은 건은 합쳐서 상태만 바뀜', () => {
  recordCase('2026.11.05_건5', { 지급일: '2026-11-20', 상태: '지급결의 완료' });
  const c = listRecent()[0];
  assert.equal(c.건명, '건5');
  assert.equal(c.총계, 5000);
  assert.equal(c.상태, '지급결의 완료');
});
