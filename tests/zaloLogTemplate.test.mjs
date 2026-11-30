import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { logTemplateKind } from '../js/lib/zaloLogTemplate.js';

const org = { zaloTemplateDueId: '519351', zaloTemplateInterestId: '519352' };
const zaloOA = readFileSync(new URL('../js/views/admin/zaloOA.js', import.meta.url), 'utf8');

test('Dòng nhật ký đã ghi kind theo mẫu (gửi tay, và gửi tự động từ bản mới): tin cậy kind, không cần so mã mẫu', () => {
  assert.equal(logTemplateKind({ kind: 'den_han', templateId: '519352' }, org), 'den_han');
  assert.equal(logTemplateKind({ kind: 'lai_hang_thang', templateId: '519351' }, org), 'lai_hang_thang');
  assert.equal(logTemplateKind({ kind: 'den_han', templateId: null }, null), 'den_han');
});

test('Dòng gửi tự động cũ (kind là cách kích hoạt): nhận ra mẫu Đến hạn nhờ mã mẫu đã dùng', () => {
  for (const kind of ['lai_hang_thang_auto', 'lai_hang_thang_custom_day']) {
    assert.equal(logTemplateKind({ kind, templateId: '519351' }, org), 'den_han', kind);
    assert.equal(logTemplateKind({ kind, templateId: '519352' }, org), 'lai_hang_thang', kind);
  }
});

test('Không đoán được thì ghi "Báo lãi" như trước: mã mẫu lạ/trống, chưa có cài đặt, hai mẫu trùng mã', () => {
  assert.equal(logTemplateKind({ kind: 'lai_hang_thang_auto', templateId: '999' }, org), 'lai_hang_thang');
  assert.equal(logTemplateKind({ kind: 'lai_hang_thang_auto', templateId: null }, org), 'lai_hang_thang');
  assert.equal(logTemplateKind({ kind: 'lai_hang_thang_auto', templateId: '519351' }, null), 'lai_hang_thang');
  assert.equal(logTemplateKind({ kind: 'lai_hang_thang_auto', templateId: '7' }, { zaloTemplateDueId: '7', zaloTemplateInterestId: '7' }), 'lai_hang_thang');
  assert.equal(logTemplateKind(null, org), 'lai_hang_thang');
});

test('Lịch sử gửi: nhãn Đến hạn / Báo lãi lấy từ logTemplateKind (cài đặt mẫu hiện tại), không còn chỉ nhìn kind === "den_han"', () => {
  assert.ok(zaloOA.includes("import { logTemplateKind } from '../../lib/zaloLogTemplate.js';"));
  assert.ok(zaloOA.includes("const dueTpl = logTemplateKind(first, S.getOrg()) === 'den_han';"));
  assert.ok(zaloOA.includes("<span class=\"oa-chip ${dueTpl ? 'b' : 'g'}\">${dueTpl ? 'Đến hạn' : 'Báo lãi'}</span>"));
  assert.ok(!zaloOA.includes("first.kind === 'den_han'"));
});
