import test from 'node:test';
import assert from 'node:assert/strict';
import { formatCellValue as f } from '../src/shared/numfmt.js';

const ACC = '_-* #,##0_-;\\-* #,##0_-;_-* "-"_-;_-@_-'; // 양식에서 쓰는 회계 서식
test('회계 서식(양식)', () => {
  assert.deepEqual(f(361000, ACC), { text: '361,000', fillAlign: true });
  assert.equal(f(467100.00000000006, ACC).text, '467,100');
  assert.equal(f(0, ACC).text, '-');
  assert.equal(f(-438, ACC).text, '-438');
  assert.equal(f(4106999.6, ACC).text, '4,107,000'); // 반올림 표시
  assert.equal(f('STS 유도판', ACC).text, 'STS 유도판');
});
test('일반·기타', () => {
  assert.equal(f(2.7, 'General').text, '2.7');
  assert.equal(f(467100.00000000006, undefined).text, '467100');
  assert.equal(f(1234.5, '#,##0.00').text, '1,234.50');
  assert.equal(f(0.0101, '0.00%').text, '1.01%');
  assert.equal(f(4107000, '###,##0').text, '4,107,000');
  assert.equal(f(-5, '#,##0').text, '-5');
});
