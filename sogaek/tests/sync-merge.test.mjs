import test from 'node:test';
import assert from 'node:assert/strict';
import { mergeSettings, SYNC_FIELDS } from '../src/shared/sync-merge.js';

test('빈 PC가 연동 폴더 값을 그대로 받음', () => {
  const remote = { dept: 'A', ntsServiceKey: 'k1', vendors: { 1: { 상호: '갑' } }, _ts: { dept: '2026-01-01', 'vendors.1': '2026-01-01' } };
  const { local } = mergeSettings({ geminiModel: 'x' }, remote);
  assert.equal(local.dept, 'A');
  assert.equal(local.ntsServiceKey, 'k1');
  assert.deepEqual(local.vendors, { 1: { 상호: '갑' } });
  assert.equal(local.geminiModel, 'x'); // 연동 안 하는 항목은 그대로
});

test('항목마다 더 늦게 고친 쪽을 고르고, 지운 업체는 지워짐', () => {
  const local = {
    dept: '새부서', people: { 홍: '6급', 김: '7급' }, vendors: { 1: { 상호: '갑' } },
    _ts: { dept: '2026-03-01', 'people.홍': '2026-01-01', 'people.김': '2026-03-01', 'vendors.1': '2026-01-01' },
  };
  const remote = {
    dept: '옛부서', people: { 홍: '5급' }, vendors: { 2: { 상호: '을' } },
    _ts: { dept: '2026-02-01', 'people.홍': '2026-02-01', 'vendors.1': '2026-02-15', 'vendors.2': '2026-02-15' },
  };
  const { local: m, remote: r } = mergeSettings(local, remote);
  assert.equal(m.dept, '새부서');
  assert.deepEqual(m.people, { 홍: '5급', 김: '7급' });
  assert.deepEqual(m.vendors, { 2: { 상호: '을' } }); // 1번은 다른 PC에서 더 늦게 지움
  assert.deepEqual(r, mergeSettings(m, r).remote); // 다시 합쳐도 그대로
  assert.ok(!('geminiApiKey' in r));
});

test('인증키를 연동하지 않으면 연동 폴더 쪽에 쓰지 않음', () => {
  const { remote } = mergeSettings({ ntsServiceKey: 'secret', _ts: { ntsServiceKey: '2026-01-01' } }, {}, SYNC_FIELDS.filter((f) => f !== 'ntsServiceKey'));
  assert.ok(!('ntsServiceKey' in remote));
  assert.ok(!('ntsServiceKey' in remote._ts));
});
