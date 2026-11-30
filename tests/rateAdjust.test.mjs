import test from 'node:test';
import assert from 'node:assert/strict';
import {
  rateAddMonths, rateClassOf, rateConfigOf, rateTableAt, rateScheduleDates, rateAfter, rateSegments, rateInterest, rateNext, rateLast,
  ratePlanImport, interestAmount, interestSegments, currentRate, rateChip, legacyInterestDays,
} from '../js/lib/rateAdjust.js';

const cfgOf = (table, extra = {}) => rateConfigOf({ table, ...extra });
const ROW = (from, secured, unsecured) => ({ from, secured, unsecured });
const D = (iso) => { const [y, m, d] = iso.split('-').map(Number); return new Date(y, m - 1, d); };
const contract = (over = {}) => ({
  balance: 100e6, disbursedDate: '2026-05-22', dueDate: '2028-05-22', interestRate: 6.6, interestPaidUntil: '2026-10-22',
  hasCollateral: false, collateralType: null, rateInitial: null, rateOverrides: [], rateAdjustMonths: null, rateAdjustOff: false, ...over,
});

test('cộng tháng: giữ ngày, ngày cuối tháng thì lùi về cuối tháng', () => {
  assert.equal(rateAddMonths('2026-05-22', 6), '2026-11-22');
  assert.equal(rateAddMonths('2026-08-31', 6), '2027-02-28');
  assert.equal(rateAddMonths('2027-08-31', 6), '2028-02-29');
  assert.equal(rateAddMonths('2026-11-30', 3), '2027-02-28');
  assert.equal(rateAddMonths('2026-12-15', 12), '2027-12-15');
});

test('phân loại lãi: mã 01/02 = Có TSBĐ, mã 06 = giữ nguyên, còn lại = Không TSBĐ', () => {
  assert.equal(rateClassOf({ hasCollateral: true, collateralType: '01' }), 'secured');
  assert.equal(rateClassOf({ hasCollateral: true, collateralType: '02' }), 'secured');
  assert.equal(rateClassOf({ hasCollateral: true, collateralType: '06' }), 'fixed');
  assert.equal(rateClassOf({ hasCollateral: true, collateralType: '04' }), 'unsecured');
  assert.equal(rateClassOf({ hasCollateral: false, collateralType: null }), 'unsecured');
  assert.equal(rateClassOf({ hasCollateral: false, collateralType: '06' }), 'unsecured');
});

test('bảng lãi suất: lấy dòng có ngày áp dụng gần nhất không sau ngày cần xem', () => {
  const cfg = cfgOf([ROW('2026-09-01', 11, 13), ROW('2025-10-01', 10.5, 12.5), ROW('2027-04-01', 11.5, 13.5)]);
  assert.deepEqual(cfg.table.map((r) => r.from), ['2025-10-01', '2026-09-01', '2027-04-01']);
  assert.equal(rateTableAt(cfg, '2025-09-30', 'secured'), null);
  assert.equal(rateTableAt(cfg, '2025-10-01', 'secured'), 10.5);
  assert.equal(rateTableAt(cfg, '2026-08-31', 'unsecured'), 12.5);
  assert.equal(rateTableAt(cfg, '2026-09-01', 'unsecured'), 13);
  assert.equal(rateTableAt(cfg, '2027-02-22', 'secured'), 11);
  assert.equal(rateTableAt(cfg, '2027-04-01', 'secured'), 11.5);
  assert.equal(rateTableAt(cfg, '2027-04-01', 'fixed'), null);
});

test('dòng bảng sai (thiếu ngày, lãi ≤ 0) bị bỏ; trùng ngày lấy dòng sau', () => {
  const cfg = rateConfigOf({ table: [{ from: '', secured: 10, unsecured: 11 }, { from: '2026-01-01', secured: 0, unsecured: 11 }, { from: '2026-02-01', secured: 9, unsecured: 10 }, { from: '2026-02-01', secured: 9.5, unsecured: 10.5 }] });
  assert.deepEqual(cfg.table, [{ from: '2026-02-01', secured: 9.5, unsecured: 10.5 }]);
  assert.equal(cfg.defaultMonths, 6);
  assert.equal(cfg.enabled, true);
  assert.equal(rateConfigOf({ enabled: false, defaultMonths: 12, table: [] }).defaultMonths, 12);
  assert.equal(rateConfigOf({ defaultMonths: 0 }).defaultMonths, 6);
});

test('mốc điều chỉnh: mỗi 6 tháng từ ngày vay (mặc định), tùy hợp đồng đặt 12 tháng, không vượt ngày đến hạn', () => {
  const cfg = cfgOf([ROW('2026-01-01', 10, 10)]);
  assert.deepEqual(rateScheduleDates(contract(), cfg, '2027-12-31'), ['2026-11-22', '2027-05-22', '2027-11-22']);
  assert.deepEqual(rateScheduleDates(contract({ rateAdjustMonths: 12 }), cfg, '2028-12-31'), ['2027-05-22', '2028-05-22']);
  assert.deepEqual(rateScheduleDates(contract({ dueDate: '2027-01-01' }), cfg, '2028-12-31'), ['2026-11-22']);
  assert.deepEqual(rateScheduleDates(contract(), cfgOf([ROW('2026-01-01', 10, 10)], { defaultMonths: 3 }), '2026-12-31'), ['2026-08-22', '2026-11-22']);
});

test('ví dụ chủ quỹ: vay 22/05/2026 lãi 6,6%, sau 6 tháng (22/11/2026) lên 10,34%, file đến 28/11/2026 vẫn ghi 6,6%', () => {
  const cfg = cfgOf([ROW('2026-01-01', 10.34, 10.34)]);
  const ct = contract();
  assert.equal(rateAfter(ct, cfg, '2026-11-21'), 6.6);
  assert.equal(rateAfter(ct, cfg, '2026-11-22'), 10.34);
  const segs = rateSegments(ct, cfg, '2026-11-28');
  assert.deepEqual(segs, [{ days: 31, rate: 6.6 }, { days: 6, rate: 10.34 }]);
  assert.equal(rateInterest(100e6, segs), 731000);
  assert.equal(interestAmount(ct, cfg, D('2026-11-28')), 731000);
  assert.equal(interestAmount(ct, null, D('2026-11-28')), rateInterest(100e6, [{ days: 37, rate: 6.6 }]), 'chưa có bảng: tính như cũ theo lãi trong file');
});

test('ví dụ ở bản mẫu: đã trả đến 01/11, đổi lãi 22/11 từ 12,5% lên 13% → 21 ngày × 12,5% + 8 ngày × 13% = 1.004.000', () => {
  const cfg = cfgOf([ROW('2025-10-01', 10.5, 12.5), ROW('2026-09-01', 11, 13)]);
  const ct = contract({ disbursedDate: '2025-11-22', dueDate: '2028-11-22', interestRate: 12.5, interestPaidUntil: '2026-11-01', rateAdjustMonths: 12 });
  const segs = rateSegments(ct, cfg, '2026-11-30');
  assert.deepEqual(segs, [{ days: 21, rate: 12.5 }, { days: 8, rate: 13 }]);
  assert.equal(rateInterest(100e6, segs), 1004000);
  assert.equal(rateNext(ct, cfg, '2026-11-30').date, '2027-11-22');
  assert.equal(rateLast(ct, cfg, '2026-11-30').date, '2026-11-22');
});

test('hợp đồng Có TSBĐ lấy cột Có TSBĐ; sổ tiết kiệm (06) giữ nguyên lãi trong file', () => {
  const cfg = cfgOf([ROW('2026-01-01', 11, 13)]);
  assert.equal(rateAfter(contract({ hasCollateral: true, collateralType: '01' }), cfg, '2026-12-01'), 11);
  assert.equal(rateAfter(contract({ hasCollateral: true, collateralType: '04' }), cfg, '2026-12-01'), 13);
  const savings = contract({ hasCollateral: true, collateralType: '06' });
  assert.equal(rateAfter(savings, cfg, '2026-12-01'), 6.6);
  assert.deepEqual(rateSegments(savings, cfg, '2026-12-01'), [{ days: 40, rate: 6.6 }]);
  assert.equal(rateNext(savings, cfg, '2026-12-01'), null);
  assert.equal(rateChip(savings, cfg, D('2026-12-01')).kind, 'fixed');
});

test('tắt điều chỉnh (toàn quỹ, từng hợp đồng) hoặc bảng trống: tính y như cũ', () => {
  const table = [ROW('2026-01-01', 10.34, 10.34)];
  const expected = [{ days: 37, rate: 6.6 }];
  assert.deepEqual(rateSegments(contract(), cfgOf(table, { enabled: false }), '2026-11-28'), expected);
  assert.deepEqual(rateSegments(contract({ rateAdjustOff: true }), cfgOf(table), '2026-11-28'), expected);
  assert.deepEqual(rateSegments(contract(), cfgOf([]), '2026-11-28'), expected);
  assert.deepEqual(rateSegments(contract(), null, '2026-11-28'), expected);
  assert.equal(rateChip(contract({ rateAdjustOff: true }), cfgOf(table), D('2026-11-28')).kind, 'off');
});

test('ngày đã trả lãi sau mốc điều chỉnh: cả kỳ tính lãi mới; mốc sau ngày tính lãi: vẫn lãi cũ', () => {
  const cfg = cfgOf([ROW('2026-01-01', 10.34, 10.34)]);
  assert.deepEqual(rateSegments(contract({ interestPaidUntil: '2026-11-25' }), cfg, '2026-11-28'), [{ days: 3, rate: 10.34 }]);
  assert.deepEqual(rateSegments(contract(), cfg, '2026-11-22'), [{ days: 31, rate: 6.6 }]);
  assert.deepEqual(rateSegments(contract(), cfg, '2026-11-23'), [{ days: 31, rate: 6.6 }, { days: 1, rate: 10.34 }]);
  assert.deepEqual(rateSegments(contract(), cfg, '2026-10-22'), []);
});

test('hai mốc trong một kỳ tính lãi → ba giai đoạn; mức mới bằng mức cũ thì gộp thành một giai đoạn', () => {
  const cfg = cfgOf([ROW('2026-01-01', 8, 8), ROW('2026-10-01', 9, 9)]);
  const ct = contract({ interestRate: 7, interestPaidUntil: '2026-07-01', rateAdjustMonths: 3 });
  const segs = rateSegments(ct, cfg, '2026-12-10');
  assert.deepEqual(segs, [{ days: 52, rate: 7 }, { days: 92, rate: 8 }, { days: 18, rate: 9 }]);
  assert.equal(segs.reduce((s, x) => s + x.days, 0), 162);
  const flat = cfgOf([ROW('2026-01-01', 6.6, 6.6)]);
  assert.deepEqual(rateSegments(contract(), flat, '2026-11-28'), [{ days: 37, rate: 6.6 }]);
});

test('ngày đầu tiên tính lãi (vay → trả lãi đến hôm sau) được cộng thêm 1 ngày vào giai đoạn đầu', () => {
  const cfg = cfgOf([ROW('2026-01-01', 12, 12)]);
  const ct = contract({ disbursedDate: '2026-10-20', interestPaidUntil: '2026-10-21', rateAdjustMonths: 1, interestRate: 10 });
  const segs = rateSegments(ct, cfg, '2026-11-25');
  assert.deepEqual(segs, [{ days: 31, rate: 10 }, { days: 5, rate: 12 }]);
  assert.equal(segs.reduce((s, x) => s + x.days, 0), legacyInterestDays(ct, D('2026-11-25')));
});

test('lãi suất do file ghi đè thắng bảng cùng ngày; các mốc sau đó vẫn theo bảng', () => {
  const cfg = cfgOf([ROW('2026-01-01', 10.34, 10.34)]);
  const ct = contract({ rateOverrides: [{ from: '2026-11-22', rate: 10 }] });
  assert.equal(rateAfter(ct, cfg, '2026-11-22'), 10);
  assert.deepEqual(rateSegments(ct, cfg, '2026-11-28'), [{ days: 31, rate: 6.6 }, { days: 6, rate: 10 }]);
  assert.equal(rateAfter(ct, cfg, '2027-05-22'), 10.34, 'mốc 22/05/2027 lại theo bảng');
  assert.equal(rateAfter(contract({ rateInitial: 6.6, interestRate: 10.34 }), cfg, '2026-11-10'), 6.6, 'file đã đổi sang 10,34 nhưng trước mốc vẫn lãi đầu');
});

test('khớp cách tính cũ khi không có mốc nào trong kỳ (nhiều trường hợp ngẫu nhiên)', () => {
  const cfg = cfgOf([ROW('2026-01-01', 10.34, 11.2)]);
  let seed = 12345;
  const rnd = (n) => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed % n; };
  for (let i = 0; i < 300; i++) {
    const paid = new Date(2026, 5, 1 + rnd(150));
    const asOf = new Date(paid.getTime() + rnd(60) * 86400000);
    const iso = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    const ct = contract({ disbursedDate: '2026-05-22', interestPaidUntil: iso(paid), balance: 1e6 * (1 + rnd(900)), interestRate: [6.6, 8.5, 10.34, 13][rnd(4)], rateAdjustMonths: 120 });
    assert.equal(interestAmount(ct, cfg, asOf), rateInterest(ct.balance, [{ days: legacyInterestDays(ct, asOf), rate: ct.interestRate }]), JSON.stringify([ct, iso(asOf)]));
  }
  assert.equal(rateInterest(100e6, [{ days: 15, rate: 10.5 }]), 432000);
  assert.equal(rateInterest(0, [{ days: 15, rate: 10.5 }]), 0);
  assert.equal(rateInterest(100e6, []), 0);
  assert.throws(() => rateInterest(100e6, [{ days: 1.5, rate: 10 }]), /So ngay/);
  assert.throws(() => rateInterest(NaN, [{ days: 1, rate: 10 }]), /Du lieu/);
});

test('tổng tiền làm tròn đến nghìn MỘT lần cho cả hai giai đoạn', () => {
  assert.equal(rateInterest(100e6, [{ days: 7, rate: 6.6 }, { days: 6, rate: 10.34 }]), 297000);
  const a = rateInterest(50e6, [{ days: 1, rate: 6.6 }]);
  const b = rateInterest(50e6, [{ days: 3, rate: 10.34 }]);
  assert.equal(a + b, 51000);
  assert.equal(rateInterest(50e6, [{ days: 1, rate: 6.6 }, { days: 3, rate: 10.34 }]), 52000, 'không cộng từng đoạn đã làm tròn');
});

test('mốc tới / mốc vừa rồi / nhãn cạnh Lãi suất', () => {
  const cfg = cfgOf([ROW('2025-10-01', 10.5, 12.5), ROW('2026-09-01', 11, 13), ROW('2027-04-01', 11.5, 13.5)]);
  const soon = contract({ hasCollateral: true, collateralType: '01', disbursedDate: '2026-08-22', dueDate: '2028-08-22', interestRate: 10.5, interestPaidUntil: '2026-11-15' });
  const next = rateNext(soon, cfg, '2026-11-30');
  assert.deepEqual({ ...next }, { date: '2027-02-22', daysLeft: 84, months: 6, cls: 'secured', newRate: 11 });
  assert.equal(rateChip(soon, cfg, D('2026-11-30')).kind, 'soon');
  const after = contract({ disbursedDate: '2025-11-22', dueDate: '2028-11-22', interestRate: 12.5, rateAdjustMonths: 12 });
  const chip = rateChip(after, cfg, D('2026-11-30'));
  assert.equal(chip.kind, 'done');
  assert.deepEqual({ date: chip.last.date, oldRate: chip.last.oldRate, newRate: chip.last.newRate }, { date: '2026-11-22', oldRate: 12.5, newRate: 13 });
  assert.equal(rateChip(after, cfg, D('2027-02-10')).kind, 'soon', 'sau 30 ngày chuyển sang nhãn mốc tới');
  assert.equal(rateNext(contract({ dueDate: '2026-12-01' }), cfg, '2026-12-02'), null, 'quá hạn thì không còn mốc tới');
  assert.equal(currentRate(after, cfg, D('2026-11-30')), 13);
  assert.equal(currentRate(after, cfg, D('2026-11-21')), 12.5);
});

test('nhập file: lãi không đổi (file cũ) → không ghi đè, hệ thống vẫn tự điều chỉnh', () => {
  const cfg = cfgOf([ROW('2026-01-01', 10.34, 10.34)]);
  const plan = ratePlanImport(contract(), 6.6, cfg, '2026-11-30');
  assert.deepEqual(plan, { rateInitial: null, rateOverrides: [], warning: null });
});

test('nhập file: lãi đổi đúng bằng mức bảng → chỉ ghi nhớ lãi đầu, không cảnh báo', () => {
  const cfg = cfgOf([ROW('2026-01-01', 10.34, 10.34)]);
  const plan = ratePlanImport(contract(), 10.34, cfg, '2026-12-05');
  assert.deepEqual(plan, { rateInitial: 6.6, rateOverrides: [], warning: null });
  const stored = contract({ interestRate: 10.34, rateInitial: plan.rateInitial });
  assert.deepEqual(rateSegments({ ...stored, interestPaidUntil: '2026-11-15' }, cfg, '2026-12-05'), [{ days: 7, rate: 6.6 }, { days: 13, rate: 10.34 }]);
});

test('nhập file: lãi đổi khác bảng → lấy theo file (tính từ mốc điều chỉnh vừa qua) và cảnh báo', () => {
  const cfg = cfgOf([ROW('2026-01-01', 10.34, 10.34)]);
  const plan = ratePlanImport(contract(), 10, cfg, '2026-12-05');
  assert.deepEqual(plan, { rateInitial: 6.6, rateOverrides: [{ from: '2026-11-22', rate: 10 }], warning: { expected: 10.34, fileRate: 10 } });
  const stored = contract({ interestRate: 10, rateInitial: 6.6, rateOverrides: plan.rateOverrides, interestPaidUntil: '2026-11-15' });
  assert.deepEqual(rateSegments(stored, cfg, '2026-12-05'), [{ days: 7, rate: 6.6 }, { days: 13, rate: 10 }]);
  const again = ratePlanImport(stored, 10.2, cfg, '2027-01-10');
  assert.deepEqual(again.rateOverrides, [{ from: '2026-11-22', rate: 10 }, { from: '2027-01-10', rate: 10.2 }], 'lãi đổi giữa kỳ (không phải mốc) → tính từ ngày nhập');
  assert.deepEqual(again.warning, { expected: 10, fileRate: 10.2 });
});

test('nhập file: không cảnh báo khi hợp đồng không tự điều chỉnh (sổ tiết kiệm, tắt điều chỉnh, chưa có bảng) hoặc là hợp đồng mới', () => {
  const cfg = cfgOf([ROW('2026-01-01', 10.34, 10.34)]);
  const fixed = contract({ hasCollateral: true, collateralType: '06' });
  assert.equal(ratePlanImport(fixed, 7, cfg, '2026-12-05').warning, null);
  assert.deepEqual(ratePlanImport(fixed, 7, cfg, '2026-12-05').rateOverrides, []);
  assert.equal(ratePlanImport(contract({ rateAdjustOff: true }), 7, cfg, '2026-12-05').warning, null);
  assert.equal(ratePlanImport(contract(), 7, cfgOf([]), '2026-12-05').warning, null);
  assert.deepEqual(ratePlanImport(null, 7, cfg, '2026-12-05'), { rateInitial: null, rateOverrides: [], warning: null });
  assert.deepEqual(ratePlanImport(contract(), null, cfg, '2026-12-05'), { rateInitial: null, rateOverrides: [], warning: null });
});

test('interestSegments dùng ngày địa phương của asOf', () => {
  const cfg = cfgOf([ROW('2026-01-01', 10.34, 10.34)]);
  assert.deepEqual(interestSegments(contract(), cfg, new Date(2026, 10, 28, 23, 59)), [{ days: 31, rate: 6.6 }, { days: 6, rate: 10.34 }]);
});
