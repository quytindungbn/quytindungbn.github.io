import test from 'node:test';
import assert from 'node:assert/strict';
import { parseRateText, parseMonthsText, viToIso, isoToVi, rateRowStates, lockedFrom, checkRateDraft, rowsAfterSave, rowsAfterDelete, monthsToStore } from '../js/lib/rateTable.js';

const ROWS = [
  { from: '2025-10-01', secured: 10.5, unsecured: 12.5 },
  { from: '2026-09-01', secured: 11, unsecured: 13 },
  { from: '2027-04-01', secured: 11.5, unsecured: 13.5 },
];
const TODAY = '2026-11-30';

test('đọc lãi suất nhập tay: chấp nhận dấu phẩy hoặc chấm, tối đa 4 số lẻ, trong (0, 100)', () => {
  assert.equal(parseRateText('10,34'), 10.34);
  assert.equal(parseRateText(' 6.6 '), 6.6);
  assert.equal(parseRateText('11'), 11);
  assert.equal(parseRateText('99.9999'), 99.9999);
  for (const bad of ['', '0', '100', '-1', 'abc', '10.12345', '1.2.3', '10%', '1e2']) assert.equal(parseRateText(bad), null, bad);
});

test('đọc số tháng: nguyên từ 1 đến 120', () => {
  assert.equal(parseMonthsText('6'), 6);
  assert.equal(parseMonthsText('120'), 120);
  for (const bad of ['', '0', '121', '1.5', 'x', '-3']) assert.equal(parseMonthsText(bad), null, bad);
});

test('ngày dạng ngày/tháng/năm ⇄ ISO, ngày không có thật bị loại', () => {
  assert.equal(viToIso('01/04/2027'), '2027-04-01');
  assert.equal(viToIso('1/4/2027'), '2027-04-01');
  assert.equal(viToIso('31/04/2027'), '');
  assert.equal(viToIso('29/02/2027'), '');
  assert.equal(viToIso('29/02/2028'), '2028-02-29');
  assert.equal(viToIso('abc'), '');
  assert.equal(isoToVi('2027-04-01'), '01/04/2027');
  assert.equal(isoToVi(''), '');
});

test('trạng thái từng dòng: mới nhất trên cùng; đang áp dụng = dòng gần nhất không sau hôm nay; đã qua; sắp tới có số ngày', () => {
  const states = rateRowStates(ROWS, TODAY);
  assert.deepEqual(states.map((r) => [r.from, r.state, r.daysLeft]), [['2027-04-01', 'next', 122], ['2026-09-01', 'now', 0], ['2025-10-01', 'past', 0]]);
  assert.deepEqual(rateRowStates([ROWS[2]], TODAY).map((r) => r.state), ['next'], 'chỉ có mức tương lai: chưa có mức đang áp dụng');
  assert.deepEqual(rateRowStates(ROWS, '2026-09-01').map((r) => r.state), ['next', 'now', 'past'], 'đúng ngày áp dụng là đã đang áp dụng');
  assert.equal(lockedFrom(ROWS, TODAY), '2026-09-01');
  assert.equal(lockedFrom([ROWS[2]], TODAY), '');
  assert.equal(lockedFrom([], TODAY), '');
});

test('kiểm tra dòng nhập: ngày, 2 mức lãi, trùng ngày, không chèn trước mức đang áp dụng', () => {
  const ok = checkRateDraft({ from: '01/12/2026', secured: '11,2', unsecured: '13.1' }, ROWS, { todayIso: TODAY });
  assert.deepEqual(ok, { ok: true, row: { from: '2026-12-01', secured: 11.2, unsecured: 13.1 } });
  assert.equal(checkRateDraft({ from: '', secured: '11', unsecured: '13' }, ROWS, { todayIso: TODAY }).field, 'from');
  assert.equal(checkRateDraft({ from: '01/12/2026', secured: '0', unsecured: '13' }, ROWS, { todayIso: TODAY }).field, 'secured');
  assert.equal(checkRateDraft({ from: '01/12/2026', secured: '11', unsecured: '' }, ROWS, { todayIso: TODAY }).field, 'unsecured');
  assert.match(checkRateDraft({ from: '01/04/2027', secured: '11', unsecured: '13' }, ROWS, { todayIso: TODAY }).error, /Đã có mức/);
  assert.match(checkRateDraft({ from: '01/08/2026', secured: '11', unsecured: '13' }, ROWS, { todayIso: TODAY }).error, /trở đi/);
  assert.equal(checkRateDraft({ from: '01/09/2026', secured: '11.3', unsecured: '13' }, ROWS, { todayIso: TODAY, originalFrom: '2026-09-01' }).ok, true, 'sửa chính dòng đó không bị coi là trùng');
  assert.equal(checkRateDraft({ from: '01/04/2027', secured: '11', unsecured: '13' }, ROWS, { todayIso: TODAY, originalFrom: '2027-04-01' }).ok, true);
});

test('thêm / sửa / xóa dòng giữ thứ tự theo ngày', () => {
  const edited = rowsAfterSave(ROWS, '2027-04-01', { from: '2027-03-01', secured: 12, unsecured: 14 });
  assert.deepEqual(edited.map((r) => r.from), ['2025-10-01', '2026-09-01', '2027-03-01']);
  const added = rowsAfterSave(ROWS, '', { from: '2026-12-01', secured: 11.2, unsecured: 13.1 });
  assert.deepEqual(added.map((r) => r.from), ['2025-10-01', '2026-09-01', '2026-12-01', '2027-04-01']);
  assert.deepEqual(rowsAfterDelete(ROWS, '2027-04-01').map((r) => r.from), ['2025-10-01', '2026-09-01']);
});

test('số tháng lưu cho hợp đồng: bằng mặc định thì để trống (theo mặc định), khác thì lưu số', () => {
  assert.equal(monthsToStore(6, 6), null);
  assert.equal(monthsToStore(12, 6), 12);
  assert.equal(monthsToStore('3', 6), 3);
  assert.equal(monthsToStore(0, 6), null);
  assert.equal(monthsToStore(200, 6), null);
});

test('ngày hôm sau (dùng cho "từ ngày … tính mức mới")', async () => {
  const { nextDayIso } = await import('../js/lib/rateTable.js');
  assert.equal(nextDayIso('2026-11-22'), '2026-11-23');
  assert.equal(nextDayIso('2026-11-30'), '2026-12-01');
  assert.equal(nextDayIso('2026-12-31'), '2027-01-01');
  assert.equal(nextDayIso('2028-02-28'), '2028-02-29');
});
