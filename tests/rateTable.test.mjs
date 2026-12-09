import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parseRateText, parseMonthsText, viToIso, isoToVi, rateRowStates, checkRateDraft, rowsAfterSave, rowsAfterDelete, rateDeleteNote } from '../js/lib/rateTable.js';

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
});

test('kiểm tra dòng nhập: ngày, 2 mức lãi, trùng ngày; thêm mức ngày cũ (trước mức đang áp dụng) được', () => {
  const ok = checkRateDraft({ from: '01/12/2026', secured: '11,2', unsecured: '13.1' }, ROWS);
  assert.deepEqual(ok, { ok: true, row: { from: '2026-12-01', secured: 11.2, unsecured: 13.1 } });
  assert.equal(checkRateDraft({ from: '', secured: '11', unsecured: '13' }, ROWS).field, 'from');
  assert.equal(checkRateDraft({ from: '01/12/2026', secured: '0', unsecured: '13' }, ROWS).field, 'secured');
  assert.equal(checkRateDraft({ from: '01/12/2026', secured: '11', unsecured: '' }, ROWS).field, 'unsecured');
  assert.match(checkRateDraft({ from: '01/04/2027', secured: '11', unsecured: '13' }, ROWS).error, /Đã có mức/);
  assert.equal(checkRateDraft({ from: '01/08/2026', secured: '11', unsecured: '13' }, ROWS).ok, true, 'thêm lại mức cũ sau khi xóa nhầm');
  assert.equal(checkRateDraft({ from: '01/09/2026', secured: '11.3', unsecured: '13' }, ROWS, { originalFrom: '2026-09-01' }).ok, true, 'sửa chính dòng đó không bị coi là trùng');
  assert.equal(checkRateDraft({ from: '01/04/2027', secured: '11', unsecured: '13' }, ROWS, { originalFrom: '2027-04-01' }).ok, true);
  assert.match(checkRateDraft({ from: '01/10/2025', secured: '11', unsecured: '13' }, ROWS, { originalFrom: '2026-09-01' }).error, /Đã có mức/, 'đổi ngày sang ngày của dòng khác vẫn báo trùng');
});

test('thêm / sửa / xóa dòng giữ thứ tự theo ngày', () => {
  const edited = rowsAfterSave(ROWS, '2027-04-01', { from: '2027-03-01', secured: 12, unsecured: 14 });
  assert.deepEqual(edited.map((r) => r.from), ['2025-10-01', '2026-09-01', '2027-03-01']);
  const added = rowsAfterSave(ROWS, '', { from: '2026-12-01', secured: 11.2, unsecured: 13.1 });
  assert.deepEqual(added.map((r) => r.from), ['2025-10-01', '2026-09-01', '2026-12-01', '2027-04-01']);
  assert.deepEqual(rowsAfterDelete(ROWS, '2027-04-01').map((r) => r.from), ['2025-10-01', '2026-09-01']);
  assert.deepEqual(rowsAfterDelete(ROWS, '2026-09-01').map((r) => r.from), ['2025-10-01', '2027-04-01'], 'xóa mức đang áp dụng');
  assert.deepEqual(rowsAfterDelete(ROWS, '2025-10-01').map((r) => r.from), ['2026-09-01', '2027-04-01'], 'xóa mức đã qua');
  assert.deepEqual(rowsAfterDelete([ROWS[0]], '2025-10-01'), [], 'xóa mức cuối cùng: bảng trống');
});

test('lời nhắc khi xóa: mức sắp tới và mức đã áp dụng nói khác nhau, đều nêu trường hợp không còn mức nào', () => {
  assert.match(rateDeleteNote('next'), /tới kỳ điều chỉnh sau ngày đó sẽ lấy mức trước đó/);
  for (const st of ['now', 'past']) {
    assert.match(rateDeleteNote(st), /đã tới ngày áp dụng/);
    assert.match(rateDeleteNote(st), /tính lại theo mức trước đó/);
    assert.match(rateDeleteNote(st), /tiền lãi chưa thanh toán sẽ đổi theo/);
  }
  for (const st of ['next', 'now', 'past']) assert.match(rateDeleteNote(st), /không còn mức nào thì giữ nguyên lãi suất hiện có của hợp đồng/);
});

test('ngày hôm sau (dùng cho "từ ngày … tính mức mới")', async () => {
  const { nextDayIso } = await import('../js/lib/rateTable.js');
  assert.equal(nextDayIso('2026-11-22'), '2026-11-23');
  assert.equal(nextDayIso('2026-11-30'), '2026-12-01');
  assert.equal(nextDayIso('2026-12-31'), '2027-01-01');
  assert.equal(nextDayIso('2028-02-28'), '2028-02-29');
});

// Bỏ ô "Chỉ điều chỉnh các mốc từ ngày" khỏi Cài đặt (docs mục 10.165): ngày đã lưu (01/12/2026) vẫn dùng như cũ, chỉ không còn sửa được từ màn hình.
test('thẻ Bảng lãi suất không còn ô ngày "Chỉ điều chỉnh các mốc từ ngày"; lưu mức lãi hay số tháng không gửi ngày nên ngày đã lưu giữ nguyên', () => {
  const card = readFileSync(new URL('../js/views/admin/rateTable.js', import.meta.url), 'utf8');
  assert.ok(!/rt-apply|rt-from|Chỉ điều chỉnh các mốc từ ngày|applyFrom|getRateApplyFrom/.test(card), 'giao diện không còn ô ngày');
  const css = readFileSync(new URL('../css/styles.css', import.meta.url), 'utf8');
  assert.ok(!/\.rt-from/.test(css), 'CSS của ô ngày đã bỏ');
  const state = readFileSync(new URL('../js/state.js', import.meta.url), 'utf8');
  assert.match(state, /\.\.\.\(applyFrom !== undefined \? \{ applyFrom: applyFrom \|\| '' \} : \{\}\)/, 'chỉ gửi ngày khi được truyền');
  const fn = readFileSync(new URL('../supabase/functions/create-account/index.ts', import.meta.url), 'utf8');
  assert.match(fn, /if \(hasApplyFrom && applyFrom !== undefined\) orgPatch\.rate_apply_from = applyFrom;/, 'máy chủ chỉ ghi ngày khi được gửi');
});
