// File ghi lãi MỚI (phần mềm quỹ đã đổi lãi hiển thị theo Bảng lãi suất mới) nhưng chưa tới mốc điều chỉnh:
// kỳ hiện tại vẫn tính lãi cũ, tới mốc mới đổi (docs mục 10.193). Ví dụ thật: HĐ 286/26 Huỳnh Ngọc Hoa.
import test from 'node:test';
import assert from 'node:assert/strict';
import * as RA from '../js/lib/rateAdjust.js';
import { ratePeriods } from '../js/lib/rateTable.js';

// Bảng lãi suất của quỹ (Có TSBĐ / Không TSBĐ); dòng 17/12/2026 là mức mới nhập.
const cfg = RA.rateConfigOf({ enabled: true, defaultMonths: 6, table: [
  ['2024-04-14', 9.61, 10.34], ['2024-07-16', 9.61, 10.83], ['2026-02-24', 10.34, 10.95], ['2026-06-10', 10.34, 10.95], ['2026-12-17', 10.59, 11.32],
].map(([from, secured, unsecured]) => ({ from, secured, unsecured })) });
const hoa = (rate, extra = {}) => ({ code: '286/26', balance: 47374000, interestRate: rate, disbursedDate: '2026-06-29', dueDate: '2027-06-29', interestPaidUntil: '2026-12-10', hasCollateral: false, ...extra });
const segs = (c, iso) => RA.rateSegments(c, cfg, iso);
const money = (c, iso) => RA.rateInterest(c.balance, segs(c, iso));

test('286/26: file vẫn 10.95% → như cũ, 8 ngày × 10.95% = 114.000 ₫', () => {
  assert.deepEqual(segs(hoa(10.95), '2026-12-18'), [{ days: 8, rate: 10.95 }]);
  assert.equal(money(hoa(10.95), '2026-12-18'), 114000);
});

test('286/26: file đã ghi lãi mới 11.32% nhưng chưa tới mốc 29/12/2026 → vẫn tính 10.95%; từ 29/12 mới tính 11.32%', () => {
  const c = hoa(11.32);
  assert.ok(RA.rateFollows(c, cfg, '2026-12-18'), 'lãi file khớp mức Bảng lãi suất mới');
  assert.deepEqual(segs(c, '2026-12-18'), [{ days: 8, rate: 10.95 }]);
  assert.equal(money(c, '2026-12-18'), 114000);
  assert.deepEqual(segs(c, '2027-01-10'), [{ days: 19, rate: 10.95 }, { days: 12, rate: 11.32 }]);
  assert.equal(RA.rateAfter(c, cfg, '2026-12-28'), 10.95);
  assert.equal(RA.rateAfter(c, cfg, '2026-12-29'), 11.32);
  const bar = ratePeriods(c, cfg, '2026-12-18');
  assert.deepEqual(bar.map((p) => [p.from, p.to, p.rate]), [['2026-06-29', '2026-12-29', 10.95], ['2026-12-30', '2027-06-29', null]], 'thanh thời hạn: 10.95% rồi "?"');
  assert.equal(RA.rateLateFileRate(c, cfg, '2026-12-18'), 0);
});

test('nhập file: hợp đồng đang 10.95% mà file ghi 11.32% (mức bảng mới) → giữ 10.95% tới mốc, không cảnh báo', () => {
  const plan = RA.ratePlanImport(hoa(10.95), 11.32, cfg, '2026-12-18', '2026-12-10');
  assert.deepEqual(plan, { rateInitial: 10.95, rateOverrides: [], warning: null });
  const after = hoa(11.32, { rateInitial: plan.rateInitial, rateOverrides: plan.rateOverrides });
  assert.deepEqual(segs(after, '2026-12-18'), [{ days: 8, rate: 10.95 }]);
  assert.deepEqual(segs(after, '2027-01-10'), [{ days: 19, rate: 10.95 }, { days: 12, rate: 11.32 }]);
});

test('nhập file: mốc điều chỉnh đã qua (kỳ đang chạy từ 10/12/2026) mà file ghi mức bảng mới → kỳ này giữ mức tại mốc, mốc sau mới đổi', () => {
  const c = { code: 'X', balance: 100000000, interestRate: 10.95, disbursedDate: '2026-06-10', dueDate: '2028-06-10', interestPaidUntil: '2026-12-10', hasCollateral: false, rateAdjustMonths: 3 };
  const plan = RA.ratePlanImport(c, 11.32, cfg, '2026-12-18', '2026-12-10');
  assert.equal(plan.warning, null);
  assert.ok(!plan.rateOverrides.some((o) => o.rate === 11.32), 'không ép 11.32% từ đầu kỳ');
  const after = { ...c, interestRate: 11.32, rateInitial: plan.rateInitial, rateOverrides: plan.rateOverrides };
  assert.deepEqual(segs(after, '2026-12-18'), [{ days: 8, rate: 10.95 }]);
  assert.deepEqual(segs(after, '2027-03-20'), [{ days: 90, rate: 10.95 }, { days: 10, rate: 11.32 }]);
});

test('lãi file khác cả bảng cũ lẫn bảng mới → vẫn như trước: tính theo file và cảnh báo', () => {
  assert.deepEqual(segs(hoa(12), '2026-12-18'), [{ days: 8, rate: 12 }]);
  const plan = RA.ratePlanImport(hoa(10.95), 12, cfg, '2026-12-18', '2026-12-10');
  assert.deepEqual(plan.warning, { expected: 10.95, fileRate: 12 });
});

test('hợp đồng vay sau ngày bảng mới có hiệu lực (14/12 Có TSBĐ, bảng mới 17/12): lãi file 10.34% khớp bảng lúc vay', () => {
  const c = { code: '553/26', balance: 120000000, interestRate: 10.34, disbursedDate: '2026-12-14', dueDate: '2028-12-14', interestPaidUntil: '2026-12-14', hasCollateral: true, collateralType: '01' };
  assert.deepEqual(segs(c, '2026-12-18'), [{ days: 4, rate: 10.34 }]);
  assert.equal(RA.rateAfter(c, cfg, '2027-06-14'), 10.59, 'mốc 14/06/2027 theo Bảng lãi suất');
});
