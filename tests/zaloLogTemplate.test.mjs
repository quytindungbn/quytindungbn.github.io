import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { logTemplateKind, logKindChip } from '../js/lib/zaloLogTemplate.js';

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

test('Lịch sử gửi: nhãn lấy từ logTemplateKind (cài đặt mẫu hiện tại) và logKindChip, không còn chỉ nhìn kind === "den_han"', () => {
  assert.ok(zaloOA.includes("import { logTemplateKind, logKindChip } from '../../lib/zaloLogTemplate.js';"));
  assert.ok(zaloOA.includes('const tplChip = logKindChip(logTemplateKind(first, S.getOrg()));'));
  assert.ok(zaloOA.includes('<span class="oa-chip ${tplChip.cls}">${tplChip.label}</span>'));
  assert.ok(!zaloOA.includes("first.kind === 'den_han'"));
});

test('Mẫu mới: dòng nhật ký ghi sẵn gan_den_han / qua_han thì tin cậy kind; dòng gửi tự động cũ nhận ra mẫu nhờ mã mẫu đã dùng', () => {
  const full = { zaloTemplateDueId: '1', zaloTemplateInterestId: '2', zaloTemplateNearDueId: '3', zaloTemplateOverdueId: '4' };
  assert.equal(logTemplateKind({ kind: 'gan_den_han', templateId: '2' }, full), 'gan_den_han');
  assert.equal(logTemplateKind({ kind: 'qua_han', templateId: null }, null), 'qua_han');
  assert.equal(logTemplateKind({ kind: 'lai_hang_thang_auto', templateId: '3' }, full), 'gan_den_han');
  assert.equal(logTemplateKind({ kind: 'lai_hang_thang_auto', templateId: '4' }, full), 'qua_han');
  assert.equal(logTemplateKind({ kind: 'lai_hang_thang_custom_day', templateId: '1' }, full), 'den_han');
  assert.equal(logTemplateKind({ kind: 'lai_hang_thang_auto', templateId: '2' }, full), 'lai_hang_thang');
});

test('Nhãn trong lịch sử: Báo lãi (xanh), Đến hạn và Gần đến hạn (vàng), Quá hạn (đỏ); loại lạ coi như Báo lãi', () => {
  assert.deepEqual(logKindChip('lai_hang_thang'), { cls: 'g', label: 'Báo lãi' });
  assert.deepEqual(logKindChip('den_han'), { cls: 'b', label: 'Đến hạn' });
  assert.deepEqual(logKindChip('gan_den_han'), { cls: 'b', label: 'Gần đến hạn' });
  assert.deepEqual(logKindChip('qua_han'), { cls: 'r', label: 'Quá hạn' });
  assert.deepEqual(logKindChip('khac'), { cls: 'g', label: 'Báo lãi' });
});
