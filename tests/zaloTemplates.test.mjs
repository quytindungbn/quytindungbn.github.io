// Cấu hình Zalo OA: 3 mẫu (Báo lãi, Gần đến hạn + ngưỡng, Quá hạn), mẫu cũ dùng tạm, giới hạn ký tự số hợp đồng (docs mục 10.149).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { zaloTemplateStatus, joinVi, ZALO_TEMPLATE_PARAMS } from '../js/lib/zaloTemplates.js';

const read = (rel) => readFileSync(new URL(rel, import.meta.url), 'utf8');
const zaloOA = read('../js/views/admin/zaloOA.js');
const state = read('../js/state.js');

test('trạng thái mẫu: đủ 3 mẫu mới; thiếu thì liệt kê đúng tên; mẫu cũ thay được Gần đến hạn và Quá hạn', () => {
  assert.deepEqual(zaloTemplateStatus({ zaloTemplateInterestId: '1', zaloTemplateNearDueId: '2', zaloTemplateOverdueId: '3' }).missing, []);
  assert.equal(zaloTemplateStatus({ zaloTemplateInterestId: '1', zaloTemplateNearDueId: '2', zaloTemplateOverdueId: '3' }).legacyInUse, false);
  assert.deepEqual(zaloTemplateStatus({}).missing, ['Báo lãi', 'Gần đến hạn', 'Quá hạn']);
  assert.deepEqual(zaloTemplateStatus({ zaloTemplateInterestId: '1', zaloTemplateNearDueId: '2' }).missing, ['Quá hạn']);
  const legacy = zaloTemplateStatus({ zaloTemplateInterestId: '1', zaloTemplateDueId: '9' });
  assert.deepEqual([legacy.missing, legacy.nearDue, legacy.overdue, legacy.legacyInUse, legacy.complete], [[], true, true, true, true]);
  assert.equal(zaloTemplateStatus({ zaloTemplateInterestId: '1', zaloTemplateDueId: '9', zaloTemplateNearDueId: '2', zaloTemplateOverdueId: '3' }).legacyInUse, false, 'đã nhập đủ hai mẫu mới thì mẫu cũ không còn dùng');
  assert.deepEqual(zaloTemplateStatus({ zaloTemplateInterestId: '  ', zaloTemplateNearDueId: '   ' }).missing, ['Báo lãi', 'Gần đến hạn', 'Quá hạn']);
  assert.deepEqual(zaloTemplateStatus(null).missing, ['Báo lãi', 'Gần đến hạn', 'Quá hạn']);
});

test('nối tên mẫu thiếu thành câu tiếng Việt', () => {
  assert.equal(joinVi([]), '');
  assert.equal(joinVi(['“Báo lãi”']), '“Báo lãi”');
  assert.equal(joinVi(['“Báo lãi”', '“Quá hạn”']), '“Báo lãi” và “Quá hạn”');
  assert.equal(joinVi(['“Báo lãi”', '“Gần đến hạn”', '“Quá hạn”']), '“Báo lãi”, “Gần đến hạn” và “Quá hạn”');
});

test('tab Cấu hình có đủ 3 ô Template ID mới, ô ngưỡng ngay cạnh mẫu Gần đến hạn, mẫu cũ dùng tạm, giới hạn ký tự số hợp đồng', () => {
  for (const name of ['zaloTemplateInterestId', 'zaloTemplateNearDueId', 'zaloTemplateOverdueId', 'zaloTemplateDueId', 'zaloNearDueDays', 'zaloHdtdMaxLen']) {
    assert.ok(zaloOA.includes(`name="${name}"`), name);
  }
  const near = zaloOA.indexOf('name="zaloTemplateNearDueId"');
  const days = zaloOA.indexOf('name="zaloNearDueDays"');
  const over = zaloOA.indexOf('name="zaloTemplateOverdueId"');
  assert.ok(near < days && days < over, 'thứ tự: Gần đến hạn, ngưỡng, Quá hạn');
  assert.ok(zaloOA.includes('Mẫu "Báo lãi" (Template ID)') && zaloOA.includes('Mẫu "Gần đến hạn" (Template ID)') && zaloOA.includes('Mẫu "Quá hạn" (Template ID)'));
  assert.ok(zaloOA.includes('Mẫu cũ "Đến hạn/Quá hạn"'));
});

test('lưu cấu hình: cột mới chỉ gửi khi anh/chị đổi (chưa chạy SQL vẫn lưu được phần cũ); ngưỡng 1–90, giới hạn ký tự 10–200', () => {
  assert.ok(zaloOA.includes("if (text('zaloTemplateNearDueId') !== org.zaloTemplateNearDueId) patch.zaloTemplateNearDueId"));
  assert.ok(zaloOA.includes("if (text('zaloTemplateOverdueId') !== org.zaloTemplateOverdueId) patch.zaloTemplateOverdueId"));
  assert.ok(zaloOA.includes('if (hdtdMax !== org.zaloHdtdMaxLen) patch.zaloHdtdMaxLen = hdtdMax;'));
  assert.ok(zaloOA.includes('Math.max(1, Math.min(90, Number(fd.get(\'zaloNearDueDays\')) || 15))'));
  assert.ok(zaloOA.includes('Math.max(10, Math.min(200, Number(fd.get(\'zaloHdtdMaxLen\')) || 30))'));
});

test('state.js đọc và lưu 3 cột mới; chưa chạy SQL thì báo rõ lý do', () => {
  for (const [camel, col] of [['zaloTemplateNearDueId', 'zalo_template_near_due_id'], ['zaloTemplateOverdueId', 'zalo_template_overdue_id'], ['zaloHdtdMaxLen', 'zalo_hdtd_max_len']]) {
    assert.ok(state.includes(`${camel}: '${col}'`), `lưu ${col}`);
    assert.ok(state.includes(`${camel}: row.${col}`), `đọc ${col}`);
  }
  assert.ok(state.includes('zaloHdtdMaxLen: row.zalo_hdtd_max_len || 30'));
  assert.ok(state.includes('Chưa chạy SQL thêm cột cho mẫu Zalo mới (docs mục 10.149)'));
});

test('banner nhắc chưa nhập mẫu liệt kê đúng các mẫu còn thiếu', () => {
  assert.ok(zaloOA.includes('zaloTemplateStatus(org).missing.map((name) => `“${name}”`)'));
  assert.ok(zaloOA.includes('Chưa cấu hình mẫu tin ${joinVi(missing)}'));
});

test('danh sách tên ô dữ liệu trong màn hình đủ các ô hệ thống gửi cho Zalo, không trùng', () => {
  const names = ZALO_TEMPLATE_PARAMS.map(([name]) => name);
  assert.equal(new Set(names).size, names.length);
  for (const name of ['TEN_KHACH_HANG', 'SO_HDTD', 'SO_KHE_UOC', 'SO_DU', 'LAI_SUAT', 'KY_TINH_LAI', 'LAI_PHAI_TRA', 'LAI_TRONG_HAN', 'LAI_QUA_HAN', 'GOC_PHAI_TRA', 'SO_TIEN_CHUYEN_KHOAN', 'NOI_DUNG_CHUYEN_KHOAN', 'NGAY_DAO_HAN', 'NGAY_KE_HOACH', 'SO_NGAY']) {
    assert.ok(names.includes(name), name);
  }
  const fn = read('../supabase/functions/send-due-reminders/index.ts');
  for (const name of names.filter((n) => n !== 'SO_NGAY' && n !== 'SO_HDTD' && n !== 'SO_KHE_UOC' && n !== 'LAI_SUAT' && n !== 'KY_TINH_LAI')) assert.ok(fn.includes(`${name}:`), `send-due-reminders gửi ${name}`);
});

test('SQL thêm 3 cột mới cho orgs, chạy lại không sao', () => {
  const file = readdirSync(new URL('../supabase/migrations/', import.meta.url)).find((f) => /zalo_templates/.test(f));
  assert.ok(file, 'thiếu tệp migration zalo_templates');
  const sql = read(`../supabase/migrations/${file}`);
  for (const col of ['zalo_template_near_due_id text', 'zalo_template_overdue_id text', 'zalo_hdtd_max_len integer']) {
    assert.match(sql, new RegExp(`alter table (public\\.)?orgs add column if not exists ${col}`), col);
  }
});
