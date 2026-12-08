// Chạy THẬT create-account: Bảng lãi suất (lưu, xóa/sửa mọi mức, chỉ toàn quyền), kỳ điều chỉnh từng hợp đồng, nhập file (lấy theo file + cảnh báo).
import test, { mock } from 'node:test';
import assert from 'node:assert/strict';
import { createAccountSim, canStrip } from './helpers/accountSim.mjs';
import { rateConfigOf, rateSegments, rateInterest } from '../js/lib/rateAdjust.js';

const skip = canStrip ? false : 'Cần Node 22.13 trở lên (module.stripTypeScriptTypes)';
const TODAY = new Date();
const iso = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const addDays = (n) => { const d = new Date(TODAY); d.setDate(d.getDate() + n); return iso(d); };

async function newSim(t) {
  const sim = await createAccountSim();
  t.after(() => sim.teardown());
  return sim;
}
const row = (from, secured, unsecured) => ({ from, secured, unsecured });
const rateRows = (sim) => sim.tables.interest_rate_table.map((r) => [String(r.effective_from).slice(0, 10), r.rate_secured, r.rate_unsecured]).sort((a, b) => (a[0] < b[0] ? -1 : 1));

test('Bảng lãi suất: chỉ quản trị viên toàn quyền lưu được; lưu cả cài đặt chung', { skip }, async (t) => {
  const sim = await newSim(t);
  const payload = { type: 'save-rate-table', enabled: false, defaultMonths: 12, rows: [row('2026-09-01', 11, 13), row('2025-10-01', 10.5, 12.5)] };
  const denied = await sim.call(payload, 'a_staff');
  assert.equal(denied.status, 403);
  assert.deepEqual(sim.tables.interest_rate_table, []);

  const ok = await sim.call(payload);
  assert.equal(ok.status, 200);
  assert.deepEqual(ok.body, { ok: true, enabled: false, defaultMonths: 12, frozenMonths: 6, applyFrom: null, rows: [row('2025-10-01', 10.5, 12.5), row('2026-09-01', 11, 13)] });
  assert.deepEqual(rateRows(sim), [['2025-10-01', 10.5, 12.5], ['2026-09-01', 11, 13]]);
  assert.equal(sim.tables.orgs[0].rate_auto_adjust, false);
  assert.equal(sim.tables.orgs[0].rate_default_months, 12);
  assert.equal(sim.tables.interest_rate_table[0].updated_by, 'a_super');
  assert.ok(sim.tables.activity_log.length === 0 || sim.tables.activity_log.every((r) => r.action), 'tài khoản "chuquy" không bị ghi nhật ký hay có ghi thì đủ hành động');
});

test('Bảng lãi suất: kiểm tra dữ liệu nhập', { skip }, async (t) => {
  const sim = await newSim(t);
  const send = (rows, extra = {}) => sim.call({ type: 'save-rate-table', enabled: true, defaultMonths: 6, rows, ...extra });
  assert.equal((await send([row('', 11, 13)])).status, 400);
  assert.equal((await send([row('2026-09-01', 0, 13)])).status, 400);
  assert.equal((await send([row('2026-09-01', 11, 100)])).status, 400);
  assert.equal((await send([row('2026-09-01', 11, 13), row('2026-09-01', 12, 14)])).status, 400, 'trùng ngày');
  assert.equal((await send([row('2026-09-01', 11, 13)], { defaultMonths: 0 })).status, 400);
  assert.equal((await send([row('2026-09-01', 11, 13)], { defaultMonths: 121 })).status, 400);
  assert.equal((await send(Array.from({ length: 61 }, (_, i) => row(`2020-01-${String((i % 28) + 1).padStart(2, '0')}`, 1, 1)))).status, 400);
  assert.deepEqual(sim.tables.interest_rate_table, []);
  const rounded = await send([row('2026-09-01', 10.123456, 13)]);
  assert.equal(rounded.body.rows[0].secured, 10.1235, 'lưu đến 4 số lẻ');
});

test('Bảng lãi suất: Toàn quyền xóa / sửa / thêm được mọi mức (kể cả đang áp dụng và đã qua); Nhật ký ghi rõ thay đổi', { skip }, async (t) => {
  const sim = await newSim(t);
  const past = addDays(-400), current = addDays(-30), future = addDays(60);
  const vi = (d) => d.split('-').reverse().join('/');
  const all = [row(past, 10.5, 12.5), row(current, 11, 13), row(future, 11.5, 13.5)];
  const seed = () => {
    sim.tables.interest_rate_table = all.map((r) => ({ effective_from: r.from, rate_secured: r.secured, rate_unsecured: r.unsecured }));
    sim.tables.activity_log = [];
  };
  const send = (rows) => sim.call({ type: 'save-rate-table', enabled: true, defaultMonths: 6, rows });
  const lastLog = () => sim.tables.activity_log[sim.tables.activity_log.length - 1].description;

  seed();
  assert.equal((await send([all[0], all[1]])).status, 200, 'xóa mức sắp tới');
  assert.deepEqual(rateRows(sim).map((r) => r[0]), [past, current]);
  assert.ok(lastLog().includes(`xóa mức **${vi(future)}** (11.5% / 13.5%)`), lastLog());

  seed();
  const delCurrent = await send([all[0], all[2]]);
  assert.equal(delCurrent.status, 200, 'xóa mức đang áp dụng');
  assert.deepEqual(delCurrent.body.rows.map((r) => r.from), [past, future]);
  assert.deepEqual(rateRows(sim).map((r) => r[0]), [past, future]);
  assert.ok(lastLog().includes(`xóa mức **${vi(current)}** (11% / 13%)`), lastLog());
  assert.ok(lastLog().includes('còn **2 mức**'), lastLog());

  seed();
  assert.equal((await send([all[1], all[2]])).status, 200, 'xóa mức đã qua');
  assert.deepEqual(rateRows(sim).map((r) => r[0]), [current, future]);
  assert.ok(lastLog().includes(`xóa mức **${vi(past)}** (10.5% / 12.5%)`), lastLog());

  seed();
  assert.equal((await send([row(past, 10.6, 12.5), all[1], all[2]])).status, 200, 'sửa lãi mức đã qua');
  assert.ok(lastLog().includes(`sửa mức **${vi(past)}** (10.5% / 12.5% → 10.6% / 12.5%)`), lastLog());
  assert.equal(rateRows(sim)[0][1], 10.6);

  seed();
  assert.equal((await send([all[0], row(addDays(-20), 11, 13), all[2]])).status, 200, 'đổi ngày mức đang áp dụng');
  assert.deepEqual(rateRows(sim).map((r) => r[0]), [past, addDays(-20), future]);
  assert.ok(lastLog().includes(`xóa mức **${vi(current)}**`) && lastLog().includes(`thêm mức **${vi(addDays(-20))}**`), lastLog());

  seed();
  assert.equal((await send([...all, row(addDays(-200), 10, 12)])).status, 200, 'thêm lại mức có ngày trước mức đang áp dụng');
  assert.deepEqual(rateRows(sim).map((r) => r[0]), [past, addDays(-200), current, future].sort());

  seed();
  const same = await send(all);
  assert.equal(same.status, 200);
  assert.ok(lastLog().includes('không đổi mức nào'), lastLog());

  seed();
  const empty = await send([]);
  assert.equal(empty.status, 200, 'xóa hết các mức');
  assert.deepEqual(empty.body.rows, []);
  assert.deepEqual(sim.tables.interest_rate_table, []);
  assert.ok(lastLog().includes('còn **0 mức**'), lastLog());
  assert.equal(sim.tables.activity_log.length, 1);

  seed();
  assert.equal((await sim.call({ type: 'save-rate-table', enabled: true, defaultMonths: 6, rows: [all[0]] }, 'a_staff')).status, 403, 'nhân viên không xóa được');
  assert.deepEqual(rateRows(sim).map((r) => r[0]), [past, current, future]);
});

test('Bảng lãi suất: chưa chạy SQL thì báo rõ, không làm hỏng', { skip }, async (t) => {
  const sim = await newSim(t);
  delete sim.tables.interest_rate_table;
  const res = await sim.call({ type: 'save-rate-table', enabled: true, defaultMonths: 6, rows: [row('2026-09-01', 11, 13)] });
  assert.equal(res.status, 500);
  assert.match(res.body.reason, /SQL/);
});

test('Bảng lãi suất: ngày bắt đầu điều chỉnh — chỉ toàn quyền, kiểm tra ngày, ghi nhật ký; chưa chạy SQL cột mới thì bỏ qua', { skip }, async (t) => {
  const sim = await newSim(t);
  const send = (extra, who) => sim.call({ type: 'save-rate-table', enabled: true, defaultMonths: 6, rows: [row('2026-07-01', 10.34, 10.95)], ...extra }, who);
  const lastLog = () => sim.tables.activity_log[sim.tables.activity_log.length - 1].description;
  assert.equal((await send({ applyFrom: '2026-12-01' }, 'a_staff')).status, 403);
  assert.equal(sim.tables.orgs[0].rate_apply_from, null);
  assert.equal((await send({ applyFrom: '31/12/2026' })).status, 400, 'đúng dạng năm-tháng-ngày mới nhận');
  const ok = await send({ applyFrom: '2026-12-01' });
  assert.equal(ok.status, 200, JSON.stringify(ok.body));
  assert.equal(ok.body.applyFrom, '2026-12-01');
  assert.equal(sim.tables.orgs[0].rate_apply_from, '2026-12-01');
  assert.ok(lastLog().includes('đổi ngày bắt đầu điều chỉnh từ **không giới hạn** sang **01/12/2026**'), lastLog());
  const keep = await send({});
  assert.equal(keep.body.applyFrom, '2026-12-01', 'lưu bảng mà không gửi ngày: giữ nguyên');
  assert.equal(sim.tables.orgs[0].rate_apply_from, '2026-12-01');
  const cleared = await send({ applyFrom: '' });
  assert.equal(cleared.body.applyFrom, null);
  assert.equal(sim.tables.orgs[0].rate_apply_from, null, 'để trống = không giới hạn');

  const old = await newSim(t);
  delete old.tables.orgs[0].rate_apply_from;
  const res = await old.call({ type: 'save-rate-table', enabled: true, defaultMonths: 6, applyFrom: '2026-12-01', rows: [row('2026-07-01', 10.34, 10.95)] });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.equal('applyFrom' in res.body, false, 'chưa có cột thì không báo ngày');
  assert.equal('rate_apply_from' in old.tables.orgs[0], false);
});

test('kỳ điều chỉnh từng hợp đồng: chỉ toàn quyền; số tháng 1–120 hoặc để trống = mặc định; bật/tắt thì dọn lịch sử lãi cũ', { skip }, async (t) => {
  const sim = await newSim(t);
  sim.addCustomer({ id: 'c1', cccd: '051174000101', name: 'Khách 1' });
  const ct = sim.addContract({ id: 'k1', customer_id: 'c1', code: '455/26', disbursed_date: '2026-05-22', rate_initial: 10.34, rate_overrides: [{ from: '2026-06-22', rate: 6.69 }] });
  const save = (payload, who) => sim.call({ type: 'save-contract-rate', contractId: 'k1', ...payload }, who);
  const lastLog = () => sim.tables.activity_log[sim.tables.activity_log.length - 1].description;
  assert.equal((await save({ months: 12, off: false }, 'a_staff')).status, 403);
  assert.equal((await save({ months: 0, off: false })).status, 400);
  assert.equal((await save({ months: 3.5, off: false })).status, 400);
  assert.equal((await save({ months: 121, off: false })).status, 400);
  assert.equal((await sim.call({ type: 'save-contract-rate', contractId: 'khong-co', months: 6, off: false })).status, 404);
  assert.equal(ct.rate_adjust_months, null, 'các lần bị từ chối không ghi gì');

  const chosen = await save({ months: 12, off: false });
  assert.deepEqual(chosen.body, { ok: true, contract: { id: 'k1', rateAdjustMonths: 12, rateAdjustOff: false, rateFixedMonths: null, rateInitial: 10.34, rateOverrides: [{ from: '2026-06-22', rate: 6.69 }] } });
  assert.equal(ct.rate_adjust_months, 12);
  assert.match(lastLog(), /tự điều chỉnh mỗi \*\*12 tháng\*\*/);
  assert.equal(ct.rate_initial, 10.34, 'đổi số tháng, vẫn bật: giữ lịch sử');

  const def = await save({ months: null, off: false });
  assert.equal(def.status, 200);
  assert.equal(ct.rate_adjust_months, null);
  assert.match(lastLog(), /tự điều chỉnh mỗi \*\*mặc định\*\*/);

  const off = await save({ months: null, off: true });
  assert.deepEqual(off.body.contract, { id: 'k1', rateAdjustMonths: null, rateAdjustOff: true, rateFixedMonths: null, rateInitial: null, rateOverrides: [] });
  assert.equal(ct.rate_adjust_off, true);
  assert.equal(ct.rate_initial, null, 'tắt: dọn lịch sử, lấy đúng lãi trong file');
  assert.deepEqual(ct.rate_overrides, []);
  assert.match(lastLog(), /tắt tự điều chỉnh, dùng đúng lãi suất trong file/);

  Object.assign(ct, { rate_initial: 7, rate_overrides: [{ from: '2026-11-22', rate: 8 }] });
  const on = await save({ months: 6, off: false });
  assert.deepEqual(on.body.contract, { id: 'k1', rateAdjustMonths: 6, rateAdjustOff: false, rateFixedMonths: null, rateInitial: null, rateOverrides: [] });
  assert.equal(ct.rate_initial, null, 'bật lại: bắt đầu từ lãi hiện có trong file');
});

// ───────── Nhập file ─────────
const fileRow = (over = {}) => ({
  cccd: '051174000101', name: 'Khách 1', address: 'Xóm 1, Thôn 1', phone: '0912345678', code: '455/26', disbursedDate: '2026-05-22', dueDate: '2028-05-22',
  interestPaidUntil: '2026-10-22', principal: 100e6, balance: 100e6, interestRate: 6.6, ...over,
});
function seedContract(sim, over = {}) {
  sim.addCustomer({ id: 'c1', cccd: '051174000101', name: 'Khách 1', phone: '0912345678' });
  return sim.addContract({ id: 'k1', customer_id: 'c1', code: '455/26', disbursed_date: '2026-05-22', due_date: '2028-05-22', interest_rate: 6.6, interest_paid_until: '2026-10-22', ...over });
}
const TABLE = [{ effective_from: '2026-01-01', rate_secured: 10.34, rate_unsecured: 10.34 }];

test('nhập file: lãi file không đổi (file chưa cập nhật) → không cảnh báo, không ghi đè', { skip }, async (t) => {
  const sim = await newSim(t);
  sim.tables.interest_rate_table = TABLE;
  const ct = seedContract(sim);
  const res = await sim.call({ type: 'import-preview', rows: [fileRow()], fullSync: false });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.deepEqual(res.body.details.rateWarnings, []);
  assert.equal(res.body.summary.rateWarnings, 0);
  const done = await sim.call({ type: 'import', rows: [fileRow({ interestPaidUntil: '2026-11-28' })], fullSync: false, fileName: 'file.xlsx' });
  assert.equal(done.status, 200, JSON.stringify(done.body));
  assert.equal(ct.interest_rate, 6.6, 'lãi trong file giữ nguyên 6,6');
  assert.equal(ct.rate_initial, null);
  assert.deepEqual(ct.rate_overrides, []);
  assert.equal(ct.interest_paid_until, '2026-11-28');
});

test('nhập file: lãi file đổi đúng bằng mức bảng → không cảnh báo, ghi nhớ lãi đầu 6,6', { skip }, async (t) => {
  const sim = await newSim(t);
  sim.tables.interest_rate_table = TABLE;
  const ct = seedContract(sim);
  const done = await sim.call({ type: 'import', rows: [fileRow({ interestRate: 10.34, interestPaidUntil: '2026-11-28' })], fullSync: false, fileName: 'f.xlsx' });
  assert.equal(done.status, 200, JSON.stringify(done.body));
  assert.deepEqual(done.body.details.rateWarnings, []);
  assert.equal(ct.interest_rate, 10.34);
  assert.equal(ct.rate_initial, 6.6);
  assert.deepEqual(ct.rate_overrides, []);
});

test('nhập file: lãi file đổi khác bảng → lấy theo file, ghi đè từ mốc điều chỉnh và CẢNH BÁO (cả xem trước lẫn khi nhập)', { skip }, async (t) => {
  const sim = await newSim(t);
  sim.tables.interest_rate_table = TABLE;
  const ct = seedContract(sim);
  const rows = [fileRow({ interestRate: 10, interestPaidUntil: '2026-11-28' })];
  const preview = await sim.call({ type: 'import-preview', rows, fullSync: false });
  assert.equal(preview.status, 200, JSON.stringify(preview.body));
  const warning = { code: '455/26', name: 'Khách 1', cccd: '051174000101', fileRate: 10, expectedRate: 10.34, oldRate: 6.6 };
  assert.deepEqual(preview.body.details.rateWarnings, [warning]);
  assert.equal(preview.body.summary.rateWarnings, 1);
  assert.equal(ct.interest_rate, 6.6, 'xem trước không ghi gì');

  const done = await sim.call({ type: 'import', rows, fullSync: false, fileName: 'f.xlsx' });
  assert.equal(done.status, 200, JSON.stringify(done.body));
  assert.deepEqual(done.body.details.rateWarnings, [warning]);
  assert.equal(ct.interest_rate, 10);
  assert.equal(ct.rate_initial, 6.6);
  assert.deepEqual(ct.rate_overrides, [{ from: '2026-11-22', rate: 10 }]);

  const again = await sim.call({ type: 'import-preview', rows, fullSync: false });
  assert.deepEqual(again.body.details.rateWarnings, [], 'nhập lại cùng file: lãi không đổi nên không cảnh báo nữa');
});

test('nhập file: mốc vừa qua chưa có dòng bảng phủ → ghi đè tính từ ĐẦU KHUNG (mốc vừa qua), không bao giờ từ ngày nhập; nhập lại cùng khung thì thay, không chồng', { skip }, async (t) => {
  const sim = await newSim(t);
  const day15 = (monthsBack) => iso(new Date(TODAY.getFullYear(), TODAY.getMonth() - monthsBack, 15));
  const disbursed = day15(8), mark = day15(2), due = day15(-28), tableFrom = day15(1);
  sim.tables.interest_rate_table = [{ effective_from: tableFrom, rate_secured: 10.34, rate_unsecured: 10.34 }];
  const ct = seedContract(sim, { disbursed_date: disbursed, due_date: due, interest_rate: 10.34, interest_paid_until: day15(1) });
  const rows = (rate) => [fileRow({ disbursedDate: disbursed, dueDate: due, interestPaidUntil: day15(1), interestRate: rate })];
  const done = await sim.call({ type: 'import', rows: rows(6.69), fullSync: false, fileName: 'f.xlsx' });
  assert.equal(done.status, 200, JSON.stringify(done.body));
  assert.equal(done.body.details.rateWarnings.length, 1);
  assert.equal(ct.interest_rate, 6.69);
  assert.equal(ct.rate_initial, 10.34);
  assert.deepEqual(ct.rate_overrides, [{ from: mark, rate: 6.69 }]);
  const again = await sim.call({ type: 'import', rows: rows(7), fullSync: false, fileName: 'g.xlsx' });
  assert.equal(again.status, 200, JSON.stringify(again.body));
  assert.deepEqual(ct.rate_overrides, [{ from: mark, rate: 7 }]);
});

test('nhập file khi hợp đồng còn trong khung đầu: lấy lãi trong file cho cả khung, không ghi đè, CẢNH BÁO vì file đổi khác mức app đang dùng', { skip }, async (t) => {
  const sim = await newSim(t);
  const day15 = (monthsBack) => iso(new Date(TODAY.getFullYear(), TODAY.getMonth() - monthsBack, 15));
  const disbursed = day15(2), due = day15(-34);
  sim.tables.interest_rate_table = [{ effective_from: day15(5), rate_secured: 10.34, rate_unsecured: 10.34 }];
  const ct = seedContract(sim, { disbursed_date: disbursed, due_date: due, interest_rate: 8, interest_paid_until: day15(1) });
  const done = await sim.call({ type: 'import', rows: [fileRow({ disbursedDate: disbursed, dueDate: due, interestPaidUntil: day15(1), interestRate: 9 })], fullSync: false, fileName: 'f.xlsx' });
  assert.equal(done.status, 200, JSON.stringify(done.body));
  assert.deepEqual(done.body.details.rateWarnings, [{ code: '455/26', name: 'Khách 1', cccd: '051174000101', fileRate: 9, expectedRate: 8, oldRate: 8 }]);
  assert.equal(ct.interest_rate, 9);
  assert.equal(ct.rate_initial, null);
  assert.deepEqual(ct.rate_overrides, []);
});

test('nhập file: khung hiện tại bắt đầu trước ngày bắt đầu điều chỉnh → lãi cũ tính đến hết mốc, mức trong file từ ngày sau mốc; chỉ cảnh báo khi file khác Bảng lãi suất', { skip }, async (t) => {
  const day15 = (monthsBack) => iso(new Date(TODAY.getFullYear(), TODAY.getMonth() - monthsBack, 15));
  const disbursed = day15(7), mark = day15(1), due = day15(-29), paid = day15(3);
  const setup = async (fileRate) => {
    const sim = await newSim(t);
    sim.tables.interest_rate_table = [{ effective_from: day15(9), rate_secured: 10.34, rate_unsecured: 10.34 }];
    sim.tables.orgs[0].rate_apply_from = addDays(30);
    const ct = seedContract(sim, { disbursed_date: disbursed, due_date: due, interest_rate: 6.69, interest_paid_until: paid });
    const rows = [fileRow({ disbursedDate: disbursed, dueDate: due, interestPaidUntil: paid, interestRate: fileRate })];
    return { sim, ct, rows };
  };

  const same = await setup(10.34);
  const preview = await same.sim.call({ type: 'import-preview', rows: same.rows, fullSync: false });
  assert.deepEqual(preview.body.details.rateWarnings, [], 'file đổi đúng mức Bảng lãi suất tại mốc: không cảnh báo');
  assert.ok(preview.body.details.changedContracts[0].changes.some((c) => c.field === 'interest_rate' && c.from === 6.69 && c.to === 10.34));
  const done = await same.sim.call({ type: 'import', rows: same.rows, fullSync: false, fileName: 'f.xlsx' });
  assert.equal(done.status, 200, JSON.stringify(done.body));
  assert.equal(same.ct.interest_rate, 10.34);
  assert.equal(same.ct.rate_initial, 6.69, 'nhớ lãi cũ để tính các ngày trước mốc');
  assert.deepEqual(same.ct.rate_overrides, [{ from: mark, rate: 10.34 }], 'mốc nằm trước ngày bắt đầu điều chỉnh: mức mới được ghi rõ từ mốc');
  const again = await same.sim.call({ type: 'import-preview', rows: same.rows, fullSync: false });
  assert.deepEqual(again.body.details.rateWarnings, []);
  assert.equal(again.body.summary.unchangedContracts, 1, 'nhập lại cùng file: không đổi gì');

  const other = await setup(9.5);
  const warning = { code: '455/26', name: 'Khách 1', cccd: '051174000101', fileRate: 9.5, expectedRate: 10.34, oldRate: 6.69 };
  const p2 = await other.sim.call({ type: 'import-preview', rows: other.rows, fullSync: false });
  assert.deepEqual(p2.body.details.rateWarnings, [warning], 'file khác Bảng lãi suất: lấy theo file nhưng cảnh báo');
  const d2 = await other.sim.call({ type: 'import', rows: other.rows, fullSync: false, fileName: 'g.xlsx' });
  assert.equal(d2.status, 200, JSON.stringify(d2.body));
  assert.equal(other.ct.rate_initial, 6.69);
  assert.deepEqual(other.ct.rate_overrides, [{ from: mark, rate: 9.5 }]);
});

test('nhập file: sổ tiết kiệm, hợp đồng tắt điều chỉnh, chưa có bảng, hợp đồng mới → lấy theo file, không cảnh báo', { skip }, async (t) => {
  const sim = await newSim(t);
  sim.tables.interest_rate_table = TABLE;
  seedContract(sim, { has_collateral: true, collateral_type: '06' });
  let res = await sim.call({ type: 'import-preview', rows: [fileRow({ interestRate: 7, collateralType: '06', collateralValue: 1e8, loanTerm: 'NH', loanPurpose: '01', heirName: '' })], fullSync: false });
  assert.deepEqual(res.body.details.rateWarnings, []);

  const off = await newSim(t);
  off.tables.interest_rate_table = TABLE;
  seedContract(off, { rate_adjust_off: true });
  res = await off.call({ type: 'import-preview', rows: [fileRow({ interestRate: 7 })], fullSync: false });
  assert.deepEqual(res.body.details.rateWarnings, []);

  const empty = await newSim(t);
  seedContract(empty);
  res = await empty.call({ type: 'import-preview', rows: [fileRow({ interestRate: 7 })], fullSync: false });
  assert.deepEqual(res.body.details.rateWarnings, []);

  const fresh = await newSim(t);
  fresh.tables.interest_rate_table = TABLE;
  res = await fresh.call({ type: 'import-preview', rows: [fileRow({ interestRate: 7 })], fullSync: false });
  assert.deepEqual(res.body.details.rateWarnings, []);
});

test('nhập file: chưa chạy SQL cột lãi (bản cũ) vẫn nhập bình thường, không ghi cột mới', { skip }, async (t) => {
  const sim = await newSim(t);
  sim.tables.interest_rate_table = TABLE;
  const ct = seedContract(sim);
  for (const col of ['rate_initial', 'rate_overrides', 'rate_adjust_months', 'rate_adjust_off']) delete ct[col];
  sim.failure = (table, op, query) => (table === 'contracts' && op === 'select' && /rate_initial/.test(query.columns || '') ? 'column contracts.rate_initial does not exist' : null);
  const done = await sim.call({ type: 'import', rows: [fileRow({ interestRate: 10 })], fullSync: false, fileName: 'f.xlsx' });
  assert.equal(done.status, 200, JSON.stringify(done.body));
  assert.equal(ct.interest_rate, 10);
  assert.equal('rate_overrides' in ct, false);
});

test('cố định lãi suất N tháng đầu từng hợp đồng: chỉ toàn quyền; 1–120 hoặc để trống; không gửi thì giữ nguyên; Nhật ký ghi rõ', { skip }, async (t) => {
  const sim = await newSim(t);
  sim.addCustomer({ id: 'c1', cccd: '051174000101', name: 'Khách 1' });
  const ct = sim.addContract({ id: 'k1', customer_id: 'c1', code: '455/26', disbursed_date: '2026-05-22' });
  const save = (payload, who) => sim.call({ type: 'save-contract-rate', contractId: 'k1', months: 6, off: false, ...payload }, who);
  const lastLog = () => sim.tables.activity_log[sim.tables.activity_log.length - 1].description;
  assert.equal((await save({ fixedMonths: 12 }, 'a_staff')).status, 403);
  for (const bad of [0, 121, 3.5, -2, 'abc']) assert.equal((await save({ fixedMonths: bad })).status, 400, String(bad));
  assert.equal(ct.rate_fixed_months, null, 'các lần bị từ chối không ghi gì');

  const ok = await save({ fixedMonths: 12 });
  assert.equal(ok.status, 200, JSON.stringify(ok.body));
  assert.equal(ok.body.contract.rateFixedMonths, 12);
  assert.equal(ct.rate_fixed_months, 12);
  assert.match(lastLog(), /cố định lãi suất \*\*12 tháng\*\* đầu rồi tự điều chỉnh mỗi \*\*6 tháng\*\*/);

  const keep = await sim.call({ type: 'save-contract-rate', contractId: 'k1', months: 3, off: false });
  assert.equal(keep.status, 200);
  assert.equal(ct.rate_fixed_months, 12, 'không gửi fixedMonths: giữ nguyên');
  assert.equal(keep.body.contract.rateFixedMonths, 12);

  Object.assign(ct, { rate_initial: 7, rate_overrides: [{ from: '2026-11-22', rate: 8 }] });
  assert.equal((await save({ fixedMonths: 18 })).status, 200);
  assert.equal(ct.rate_initial, 7, 'đổi kỳ cố định không xóa lịch sử lãi');
  assert.deepEqual(ct.rate_overrides, [{ from: '2026-11-22', rate: 8 }]);

  const clear = await save({ fixedMonths: null });
  assert.equal(clear.status, 200);
  assert.equal(ct.rate_fixed_months, null);
  assert.doesNotMatch(lastLog(), /cố định lãi suất/);

  delete ct.rate_fixed_months;
  const noColumn = await save({ fixedMonths: 12 });
  assert.equal(noColumn.status, 500, 'chưa chạy SQL cột mới mà đòi đặt kỳ cố định thì báo rõ');
  assert.match(noColumn.body.reason, /SQL/);
  const harmless = await save({ fixedMonths: null });
  assert.equal(harmless.status, 200, 'không đặt kỳ cố định thì vẫn lưu được kỳ điều chỉnh như cũ');
  assert.equal('rate_fixed_months' in ct, false);
  assert.equal(harmless.body.contract.rateFixedMonths, null);
});

test('lãi các ngày trước mốc nhập tay: lưu lãi cũ + mức file từ đầu khung, lãi hiện tại không đổi; bỏ được; từ chối khi chưa qua mốc', { skip }, async (t) => {
  const sim = await newSim(t);
  const day15 = (monthsBack) => iso(new Date(TODAY.getFullYear(), TODAY.getMonth() - monthsBack, 15));
  const disbursed = day15(7), mark = day15(1), due = day15(-29);
  sim.tables.interest_rate_table = [{ effective_from: day15(9), rate_secured: 10.34, rate_unsecured: 10.34 }];
  sim.tables.orgs[0].rate_apply_from = addDays(30);
  sim.addCustomer({ id: 'c1', cccd: '051174000101', name: 'Khách 1' });
  const ct = sim.addContract({ id: 'k1', customer_id: 'c1', code: '243/26', disbursed_date: disbursed, due_date: due, interest_rate: 10.34, interest_paid_until: day15(3) });
  const save = (id, extra) => sim.call({ type: 'save-contract-rate', contractId: id, months: 6, off: false, ...extra });
  const lastLog = () => sim.tables.activity_log[sim.tables.activity_log.length - 1].description;

  for (const bad of [0, 100, -3, 'abc']) assert.equal((await save('k1', { prevRate: bad })).status, 400, String(bad));
  assert.equal(ct.rate_initial, null);

  const ok = await save('k1', { prevRate: 6.69 });
  assert.equal(ok.status, 200, JSON.stringify(ok.body));
  assert.equal(ct.rate_initial, 6.69);
  assert.deepEqual(ct.rate_overrides, [{ from: mark, rate: 10.34 }]);
  assert.equal(ct.interest_rate, 10.34, 'lãi trong file không đổi');
  assert.equal(ok.body.contract.rateInitial, 6.69);
  assert.deepEqual(ok.body.contract.rateOverrides, [{ from: mark, rate: 10.34 }]);
  assert.match(lastLog(), /lãi các ngày trước mốc gần nhất tính \*\*6.69%\*\*/);

  const again = await save('k1', { prevRate: 7 });
  assert.equal(again.status, 200);
  assert.deepEqual(ct.rate_overrides, [{ from: mark, rate: 10.34 }], 'đặt lại mức cũ: không chồng thêm dòng ghi đè');
  assert.equal(ct.rate_initial, 7);

  const cleared = await save('k1', { prevRate: null });
  assert.equal(cleared.status, 200);
  assert.equal(ct.rate_initial, null);
  assert.deepEqual(ct.rate_overrides, []);
  assert.match(lastLog(), /bỏ lãi riêng trước mốc/);

  const young = sim.addContract({ id: 'k2', customer_id: 'c1', code: '9/26', disbursed_date: day15(2), due_date: due });
  const early = await save('k2', { prevRate: 6.69 });
  assert.equal(early.status, 409, 'chưa qua mốc nào');
  assert.equal(young.rate_initial, null);

  const off = await save('k1', { off: true, prevRate: 6.69 });
  assert.equal(off.status, 200);
  assert.equal(ct.rate_initial, null, 'đang tắt tự điều chỉnh: không nhận lãi trước mốc');
});

test('đổi "mặc định điều chỉnh mỗi N tháng": hợp đồng đã có giữ nguyên kỳ cũ, chỉ hợp đồng nhập MỚI theo mặc định mới', { skip }, async (t) => {
  const sim = await newSim(t);
  sim.tables.orgs[0].rate_default_months = 6;
  sim.addCustomer({ id: 'c1', cccd: '051174000101', name: 'Khách 1', phone: '0912345678' });
  const a = sim.addContract({ id: 'a', customer_id: 'c1', code: 'A/26', rate_adjust_months: null });
  const b = sim.addContract({ id: 'b', customer_id: 'c1', code: 'B/26', rate_adjust_months: 3 });
  const c = sim.addContract({ id: 'c', customer_id: 'c1', code: 'C/26', rate_adjust_months: null });
  const send = (defaultMonths) => sim.call({ type: 'save-rate-table', enabled: true, defaultMonths, rows: [row('2026-01-01', 10, 11)] });
  const lastLog = () => sim.tables.activity_log[sim.tables.activity_log.length - 1].description;
  const months = () => [a, b, c].map((x) => x.rate_adjust_months);

  const same = await send(6);
  assert.equal(same.status, 200, JSON.stringify(same.body));
  assert.equal(same.body.frozenMonths, null);
  assert.deepEqual(months(), [null, 3, null], 'không đổi mặc định thì chưa cần cố định kỳ');

  const changed = await send(3);
  assert.equal(changed.status, 200, JSON.stringify(changed.body));
  assert.equal(changed.body.frozenMonths, 6);
  assert.deepEqual(months(), [6, 3, 6], 'hợp đồng đang theo mặc định cũ giữ 6 tháng; hợp đồng có kỳ riêng giữ nguyên');
  assert.equal(sim.tables.orgs[0].rate_default_months, 3);
  assert.match(lastLog(), /đổi mặc định từ \*\*6\*\* sang \*\*3\*\* tháng \(chỉ áp cho hợp đồng nhập mới, hợp đồng đã có giữ nguyên \*\*6 tháng\*\*\)/);

  const imported = await sim.call({ type: 'import', rows: [fileRow({ code: '999/26' })], fullSync: false, fileName: 'f.xlsx' });
  assert.equal(imported.status, 200, JSON.stringify(imported.body));
  const fresh = sim.tables.contracts.find((x) => x.code === '999/26');
  assert.equal(fresh.rate_adjust_months, 3, 'hợp đồng nhập mới theo mặc định hiện tại');
  assert.equal(fresh.rate_fixed_months, null);

  const again = await send(12);
  assert.equal(again.body.frozenMonths, 3);
  assert.deepEqual([...months(), fresh.rate_adjust_months], [6, 3, 6, 3], 'đổi mặc định lần nữa: hợp đồng nhập trước đó vẫn giữ 3 tháng');

  sim.failure = (table, op) => (table === 'contracts' && op === 'update' ? 'boom' : null);
  const failed = await send(4);
  assert.equal(failed.status, 500);
  assert.equal(sim.tables.orgs[0].rate_default_months, 12, 'không cố định được kỳ cũ thì không đổi mặc định');
  sim.failure = null;
});

test('nhập file: hợp đồng đã có giữ kỳ điều chỉnh và kỳ cố định riêng; chưa chạy SQL kỳ cố định vẫn nhập bình thường', { skip }, async (t) => {
  const sim = await newSim(t);
  sim.tables.interest_rate_table = TABLE;
  const ct = seedContract(sim, { rate_adjust_months: 4, rate_fixed_months: 12 });
  const done = await sim.call({ type: 'import', rows: [fileRow({ balance: 90e6 })], fullSync: false, fileName: 'f.xlsx' });
  assert.equal(done.status, 200, JSON.stringify(done.body));
  assert.equal(ct.balance, 90e6);
  assert.equal(ct.rate_adjust_months, 4, 'giữ kỳ riêng');
  assert.equal(ct.rate_fixed_months, 12, 'giữ kỳ cố định');

  const old = await newSim(t);
  old.tables.interest_rate_table = TABLE;
  const oldCt = seedContract(old);
  delete oldCt.rate_fixed_months;
  old.failure = (table, op, query) => (table === 'contracts' && op === 'select' && query.columns === 'rate_fixed_months' ? 'column contracts.rate_fixed_months does not exist' : null);
  const ok = await old.call({ type: 'import', rows: [fileRow({ balance: 80e6 }), fileRow({ code: '777/26', balance: 70e6 })], fullSync: false, fileName: 'g.xlsx' });
  assert.equal(ok.status, 200, JSON.stringify(ok.body));
  assert.equal(oldCt.balance, 80e6);
  assert.equal('rate_fixed_months' in oldCt, false, 'chưa có cột thì không ghi cột mới');
  const added = old.tables.contracts.find((x) => x.code === '777/26');
  assert.equal(added.rate_adjust_months, 6, 'hợp đồng mới vẫn được ghi kỳ mặc định');
  assert.equal('rate_fixed_months' in added, false);
});

// ───────── Nhập file THẬT qua nhiều mốc (đồng hồ giả 2026 → 2028): mỗi mốc lãi suất được nhớ để tính từng kỳ ─────────
const LATE_TABLE = [['2026-01-01', 6], ['2026-07-01', 10], ['2027-01-01', 11], ['2027-07-01', 12], ['2028-01-01', 13], ['2028-07-01', 14]]
  .map(([effective_from, r]) => ({ effective_from, rate_secured: r, rate_unsecured: r }));
const noonOf = (day) => Date.parse(`${day}T05:00:00Z`);
const rateViewOf = (row) => ({
  balance: row.balance, disbursedDate: row.disbursed_date, dueDate: row.due_date, interestRate: Number(row.interest_rate), interestPaidUntil: row.interest_paid_until,
  hasCollateral: !!row.has_collateral, collateralType: row.collateral_type, rateInitial: Number(row.rate_initial) > 0 ? Number(row.rate_initial) : null,
  rateOverrides: row.rate_overrides || [], rateAdjustMonths: row.rate_adjust_months, rateAdjustOff: !!row.rate_adjust_off, rateFixedMonths: row.rate_fixed_months,
});

async function lateWorld(t, table = LATE_TABLE) {
  mock.timers.enable({ apis: ['Date'], now: noonOf('2026-12-08') });
  t.after(() => mock.timers.reset());
  const sim = await newSim(t);
  sim.tables.interest_rate_table = table;
  sim.tables.orgs[0].rate_apply_from = '2026-12-01';
  const ct = seedContract(sim, { disbursed_date: '2026-01-01', due_date: '2029-01-01', interest_rate: 6, interest_paid_until: '2026-01-01' });
  const cfg = rateConfigOf({ enabled: true, defaultMonths: 6, applyFrom: '2026-12-01', table: table.map((r) => ({ from: r.effective_from, secured: r.rate_secured, unsecured: r.rate_unsecured })) });
  const importOn = async (day, interestRate, interestPaidUntil) => {
    mock.timers.setTime(noonOf(day));
    const rows = [fileRow({ disbursedDate: '2026-01-01', dueDate: '2029-01-01', interestPaidUntil, interestRate })];
    const done = await sim.call({ type: 'import', rows, fullSync: false, fileName: `f-${day}.xlsx` });
    assert.equal(done.status, 200, JSON.stringify(done.body));
    return done.body.details.rateWarnings.map((w) => ({ fileRate: w.fileRate, expectedRate: w.expectedRate }));
  };
  const owed = (asOf) => {
    const view = rateViewOf(ct);
    const segs = rateSegments(view, cfg, asOf);
    return { segs: segs.map((s) => [s.days, s.rate]), money: rateInterest(view.balance, segs) };
  };
  return { ct, importOn, owed };
}

test('nhập file thật qua từng mốc: vay 01/01/2026 (3 năm), chưa đóng lãi lần nào, file cuối ghi 15% (bảng 14%) → vẫn tính đủ 6 → 10 → 11 → 12 → 13 → 15', { skip }, async (t) => {
  const w = await lateWorld(t);
  assert.deepEqual(await w.importOn('2026-12-08', 10, '2026-01-01'), []);
  assert.deepEqual(await w.importOn('2027-02-01', 11, '2026-01-01'), []);
  assert.deepEqual(await w.importOn('2027-08-02', 12, '2026-01-01'), []);
  assert.deepEqual(await w.importOn('2028-02-01', 13, '2026-01-01'), []);
  assert.deepEqual(await w.importOn('2028-08-01', 15, '2026-01-01'), [{ fileRate: 15, expectedRate: 14 }], 'file khác bảng: lấy theo file và cảnh báo');
  assert.equal(w.ct.rate_initial, 6);
  assert.deepEqual(w.ct.rate_overrides, [{ from: '2026-07-01', rate: 10 }, { from: '2028-07-01', rate: 15 }]);
  const r = w.owed('2028-08-15');
  assert.deepEqual(r.segs, [[181, 6], [184, 10], [181, 11], [184, 12], [182, 13], [45, 15]]);
  assert.equal(r.money, 27852000);
});

test('nhập file thật MỘT LẦN muộn (không nhập giữa chừng): mốc cũ trước 01/12/2026 được ghi nhớ theo Bảng lãi suất, file chỉ đổi khung gần nhất', { skip }, async (t) => {
  const exact = await lateWorld(t);
  assert.deepEqual(await exact.importOn('2028-08-01', 14, '2026-01-01'), [], 'file đúng bảng: không cảnh báo');
  assert.equal(exact.ct.rate_initial, 6);
  assert.deepEqual(exact.ct.rate_overrides, [{ from: '2026-07-01', rate: 10 }], 'nhớ mốc 01/07/2026 (trước ngày bắt đầu điều chỉnh); các mốc sau tự theo bảng');
  const a = exact.owed('2028-08-15');
  assert.deepEqual(a.segs, [[181, 6], [184, 10], [181, 11], [184, 12], [182, 13], [45, 14]]);
  assert.equal(a.money, 27729000);
  mock.timers.reset();

  const differs = await lateWorld(t);
  assert.deepEqual(await differs.importOn('2028-08-01', 15, '2026-01-01'), [{ fileRate: 15, expectedRate: 14 }]);
  assert.deepEqual(differs.ct.rate_overrides, [{ from: '2026-07-01', rate: 10 }, { from: '2028-07-01', rate: 15 }]);
  const b = differs.owed('2028-08-15');
  assert.deepEqual(b.segs, [[181, 6], [184, 10], [181, 11], [184, 12], [182, 13], [45, 15]]);
  assert.equal(b.money, 27852000);
});

test('khách đã trả lãi đến 01/08/2027, file ghi 13% (mốc cuối): từ 02/08/2027 vẫn 12% theo bảng, sang mốc 01/01/2028 mới 13%, không áp 13% cho cả kỳ', { skip }, async (t) => {
  const regular = await lateWorld(t);
  await regular.importOn('2026-12-08', 10, '2026-01-01');
  assert.deepEqual(await regular.importOn('2027-08-02', 12, '2027-08-01'), []);
  const first = regular.owed('2027-09-01');
  assert.deepEqual(first.segs, [[31, 12]]);
  assert.equal(first.money, 1019000);
  assert.deepEqual(await regular.importOn('2028-02-01', 13, '2027-08-01'), [], 'file 13% đúng bảng tại mốc 01/01/2028: không cảnh báo');
  const second = regular.owed('2028-02-01');
  assert.deepEqual(second.segs, [[153, 12], [31, 13]]);
  assert.equal(second.money, 6134000);
  assert.equal(regular.ct.interest_rate, 13, 'lãi hiện tại là mức mốc cuối');
  mock.timers.reset();

  const once = await lateWorld(t);
  assert.deepEqual(await once.importOn('2028-02-01', 13, '2027-08-01'), []);
  assert.deepEqual(once.owed('2028-02-01').segs, [[153, 12], [31, 13]], 'lần nhập đầu tiên muộn cũng vậy');
  mock.timers.reset();

  const ahead = await lateWorld(t, LATE_TABLE.slice(0, 4));
  assert.deepEqual(await ahead.importOn('2028-02-01', 13, '2027-08-01'), [{ fileRate: 13, expectedRate: 12 }], 'bảng chưa có dòng 01/2028: file 13% đi trước bảng, cảnh báo');
  assert.deepEqual(ahead.owed('2028-02-01').segs, [[153, 12], [31, 13]], 'mức 13% của file chỉ tính từ đầu khung 01/01/2028');
});
