import test from 'node:test';
import assert from 'node:assert/strict';
import {
  rateAddMonths, rateClassOf, rateConfigOf, rateTableAt, rateScheduleDates, rateAfter, rateSegments, rateInterest, rateNext, rateLast,
  ratePlanImport, ratePlanPrev, rateFrameStart, rateFixedOf, rateMarkMonths, interestAmount, interestSegments, currentRate, rateChip, legacyInterestDays, rateChangeAhead,
} from '../js/lib/rateAdjust.js';
import { zaloInterestParts } from '../js/lib/zaloTemplateData.js';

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
  assert.deepEqual(rateScheduleDates(contract({ rateAdjustMonths: 12 }), cfg, '2028-12-31'), ['2027-05-22'], 'mốc 22/05/2028 trùng ngày đến hạn nên bỏ');
  assert.deepEqual(rateScheduleDates(contract({ dueDate: '2027-01-01' }), cfg, '2028-12-31'), ['2026-11-22']);
  assert.deepEqual(rateScheduleDates(contract({ dueDate: '2026-11-22' }), cfg, '2028-12-31'), [], 'mốc đúng ngày đến hạn thì bỏ');
  assert.deepEqual(rateScheduleDates(contract({ dueDate: '2026-11-23' }), cfg, '2028-12-31'), ['2026-11-22'], 'mốc trước ngày đến hạn 1 ngày vẫn giữ');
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
  assert.deepEqual({ ...next }, { date: '2027-02-22', daysLeft: 84, months: 6, fixed: false, cls: 'secured', newRate: 11 });
  assert.equal(rateChip(soon, cfg, D('2026-11-30')).kind, 'soon');
  const after = contract({ disbursedDate: '2025-11-22', dueDate: '2028-11-22', interestRate: 12.5, rateAdjustMonths: 12 });
  const chip = rateChip(after, cfg, D('2026-11-30'));
  assert.equal(chip.kind, 'done');
  assert.deepEqual({ date: chip.last.date, oldRate: chip.last.oldRate, newRate: chip.last.newRate }, { date: '2026-11-22', oldRate: 12.5, newRate: 13 });
  assert.equal(rateChip(after, cfg, D('2027-02-10')).kind, 'done', 'khách chưa trả lãi tới mốc 22/11/2026 (mới trả đến 22/10/2026): quá 30 ngày vẫn hiện "đã điều chỉnh"');
  const paidPast = { ...after, interestPaidUntil: '2026-12-10' };
  assert.equal(rateChip(paidPast, cfg, D('2027-02-10')).kind, 'soon', 'khách đã trả lãi qua mốc: sau 30 ngày chuyển sang nhãn mốc tới');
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
  assert.deepEqual(again.rateOverrides, [{ from: '2026-11-22', rate: 10.2 }], 'nhập lại giữa khung: thay mức của chính khung đó, không tính từ ngày nhập');
  assert.deepEqual(again.warning, { expected: 10, fileRate: 10.2 });
  const next = ratePlanImport(contract({ ...stored, interestRate: 10.2, rateOverrides: again.rateOverrides }), 9.9, cfg, '2027-05-23');
  assert.deepEqual(next.rateOverrides, [{ from: '2026-11-22', rate: 10.2 }, { from: '2027-05-22', rate: 9.9 }], 'sang khung mới (mốc 22/05/2027) thì thêm mức cho khung đó');
});

const bigLoan = (over = {}) => contract({ disbursedDate: '2025-12-22', dueDate: '2027-12-22', balance: 400e6, interestRate: 6.69, interestPaidUntil: '2026-11-10', hasCollateral: true, collateralType: '01', ...over });

test('đầu khung = mốc gần nhất không sau ngày xét; chưa tới mốc đầu thì là ngày vay', () => {
  const cfg = cfgOf([ROW('2026-01-01', 10, 10)]);
  assert.equal(rateFrameStart(contract(), cfg, '2026-11-21'), '2026-05-22');
  assert.equal(rateFrameStart(contract(), cfg, '2026-11-22'), '2026-11-22');
  assert.equal(rateFrameStart(contract(), cfg, '2027-02-01'), '2026-11-22');
  assert.equal(rateFrameStart(contract({ rateAdjustMonths: 12 }), cfg, '2027-05-21'), '2026-05-22');
  assert.equal(rateFrameStart(contract({ dueDate: '2027-01-01' }), cfg, '2030-01-01'), '2026-11-22', 'sau ngày đến hạn vẫn là mốc cuối trước hạn');
});

test('mức ghi đè theo file luôn tính từ ĐẦU KHUNG, không bao giờ từ ngày nhập: dữ liệu cũ lưu ngày giữa khung tự được sửa về mốc', () => {
  const cfg = cfgOf([ROW('2026-09-01', 10.34, 12)]);
  const clean = bigLoan();
  const stale = bigLoan({ rateInitial: 10.34, rateOverrides: [{ from: '2026-12-01', rate: 6.69 }] });
  assert.deepEqual(rateSegments(clean, cfg, '2026-12-01'), [{ days: 21, rate: 6.69 }]);
  assert.deepEqual(rateSegments(stale, cfg, '2026-12-01'), [{ days: 21, rate: 6.69 }], 'hai hợp đồng cùng điều kiện cho cùng kết quả');
  assert.equal(rateInterest(400e6, rateSegments(stale, cfg, '2026-12-01')), 1540000);
  assert.deepEqual(rateSegments(stale, cfg, '2026-11-25'), [{ days: 15, rate: 6.69 }], 'xem "tính đến" sớm hơn ngày đã lưu vẫn cùng lãi của khung');
  assert.deepEqual(rateSegments(stale, cfg, '2026-12-23'), [{ days: 42, rate: 6.69 }, { days: 1, rate: 10.34 }], 'đúng mốc 22/12/2026 mới sang mức bảng');
  assert.equal(rateLast(stale, cfg, '2026-12-01').date, '2026-06-22');
  const chip = rateChip(stale, cfg, D('2026-12-01'));
  assert.equal(chip.kind, 'soon');
  assert.equal(chip.next.date, '2026-12-22');
  assert.equal(chip.next.newRate, 10.34);
  assert.equal(rateAfter(stale, cfg, '2026-06-21'), 10.34, 'trước đầu khung vẫn lãi đầu');
});

test('nhiều lần nhập trong cùng khung: mọi mức ghi đè của khung gộp về một mốc, mức lưu sau cùng thắng', () => {
  const cfg = cfgOf([ROW('2026-09-01', 10.34, 12)]);
  const ct = bigLoan({ rateInitial: 6.69, rateOverrides: [{ from: '2026-11-29', rate: 10.34 }, { from: '2026-12-01', rate: 6.69 }] });
  assert.deepEqual(rateSegments(ct, cfg, '2026-12-01'), [{ days: 21, rate: 6.69 }]);
  const firstFrame = contract({ disbursedDate: '2026-10-20', rateInitial: 7, interestRate: 8, rateOverrides: [{ from: '2026-11-01', rate: 7.5 }] });
  assert.equal(rateAfter(firstFrame, cfgOf([ROW('2026-01-01', 12, 12)]), '2026-10-25'), 7.5, 'ngày lưu giữa khung đầu → tính từ ngày vay');
});

test('nhập file: lãi file đổi mà mốc vừa qua chưa có dòng bảng nào phủ → vẫn tính từ ĐẦU KHUNG (mốc vừa qua), không phải ngày nhập', () => {
  const cfg = cfgOf([ROW('2026-09-01', 10.34, 12)]);
  const plan = ratePlanImport(bigLoan({ interestRate: 10.34 }), 6.69, cfg, '2026-12-01');
  assert.deepEqual(plan, { rateInitial: 10.34, rateOverrides: [{ from: '2026-06-22', rate: 6.69 }], warning: { expected: 10.34, fileRate: 6.69 } });
  const stored = bigLoan({ interestRate: 6.69, rateInitial: plan.rateInitial, rateOverrides: plan.rateOverrides });
  assert.deepEqual(rateSegments(stored, cfg, '2026-12-01'), [{ days: 21, rate: 6.69 }]);
  const again = ratePlanImport(stored, 7, cfg, '2026-12-02');
  assert.deepEqual(again.rateOverrides, [{ from: '2026-06-22', rate: 7 }], 'nhập lần nữa trong cùng khung: thay mức của khung đó, không chồng thêm');
  const legacy = ratePlanImport(bigLoan({ interestRate: 6.69, rateInitial: 10.34, rateOverrides: [{ from: '2026-12-01', rate: 6.69 }] }), 7, cfg, '2026-12-02');
  assert.deepEqual(legacy.rateOverrides, [{ from: '2026-06-22', rate: 7 }], 'mức cũ lưu ngày nhập (01/12) cùng khung bị thay bằng mức dùng mốc');
});

test('nhập file khi hợp đồng còn trong khung đầu (chưa tới mốc nào): lấy lãi trong file cho cả khung, không ghi đè, CÓ cảnh báo vì khác mức đang dùng', () => {
  const cfg = cfgOf([ROW('2026-01-01', 12, 12)]);
  const young = contract({ disbursedDate: '2026-10-20', dueDate: '2028-10-20', interestRate: 8 });
  assert.deepEqual(ratePlanImport(young, 9, cfg, '2026-12-05'), { rateInitial: null, rateOverrides: [], warning: { expected: 8, fileRate: 9 } });
  const stale = contract({ ...young, rateInitial: 7, rateOverrides: [{ from: '2026-11-01', rate: 7.5 }] });
  assert.deepEqual(ratePlanImport(stale, 9, cfg, '2026-12-05'), { rateInitial: null, rateOverrides: [], warning: { expected: 7.5, fileRate: 9 } }, 'cảnh báo nói đúng mức app đang hiện');
  assert.deepEqual(ratePlanImport(stale, 7.5, cfg, '2026-12-05'), { rateInitial: null, rateOverrides: [], warning: null }, 'file khớp mức app đang hiện thì không cảnh báo');
  const stored = contract({ ...young, interestRate: 9, interestPaidUntil: '2026-11-05' });
  assert.deepEqual(rateSegments(stored, cfg, '2026-12-05'), [{ days: 30, rate: 9 }]);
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

test('ngày bắt đầu điều chỉnh: mốc đến hết ngày đó coi như đã nằm trong file, chỉ mốc sau đó mới đổi theo bảng', () => {
  const table = [ROW('2026-07-01', 10.34, 10.95)];
  const loan = (over = {}) => contract({ disbursedDate: '2026-02-25', dueDate: '2027-06-25', interestRate: 6.69, interestPaidUntil: '2026-11-25', balance: 100e6, ...over });
  const none = cfgOf(table);
  const cut = cfgOf(table, { applyFrom: '2026-12-01' });
  assert.equal(none.applyFrom, '');
  assert.equal(cut.applyFrom, '2026-12-01');
  assert.equal(cfgOf(table, { applyFrom: 'abc' }).applyFrom, '', 'ngày sai = không cắt mốc');
  assert.equal(rateAfter(loan(), none, '2026-12-01'), 10.95, 'không cắt mốc: như cũ, mốc 25/08/2026 đã áp dụng');
  assert.equal(rateAfter(loan(), cut, '2026-12-01'), 6.69, 'mốc 25/08/2026 trước ngày cắt: giữ đúng lãi trong file');
  assert.deepEqual(rateSegments(loan(), cut, '2026-12-01'), [{ days: 6, rate: 6.69 }]);
  assert.equal(rateInterest(100e6, rateSegments(loan(), cut, '2026-12-01')), 110000);
  const next = rateNext(loan(), cut, '2026-12-01');
  assert.equal(next.date, '2027-02-25');
  assert.equal(next.newRate, 10.95);
  assert.equal(rateChip(loan(), cut, D('2026-12-01')).kind, 'soon');
  assert.equal(rateLast(loan(), cut, '2026-12-01'), null, 'không còn nhãn "Đã điều chỉnh" cho mốc trước ngày cắt');
  assert.equal(rateNext(loan({ disbursedDate: '2026-06-22', dueDate: '2027-12-22' }), cfgOf(table, { applyFrom: '2027-01-01' }), '2026-12-01').date, '2027-06-22', 'ngày cắt ở tương lai: mốc 22/12/2026 cũng bị bỏ qua');
});

test('ví dụ chủ quỹ: vay 22/06/2026, 6 tháng, mốc 22/12/2026 — file vẫn lãi cũ nhưng app có lãi mới thì từ 23/12 tính lãi mới', () => {
  const cfg = cfgOf([ROW('2026-07-01', 10.34, 10.34)], { applyFrom: '2026-12-01' });
  const ex = (paid) => contract({ disbursedDate: '2026-06-22', dueDate: '2027-12-22', interestRate: 6.69, interestPaidUntil: paid, balance: 100e6 });
  assert.equal(rateAfter(ex('2026-11-22'), cfg, '2026-12-01'), 6.69, 'mới 01/12, chưa tới 22/12: vẫn lãi trong file');
  assert.equal(rateAfter(ex('2026-11-22'), cfg, '2026-12-21'), 6.69);
  assert.deepEqual(rateSegments(ex('2026-11-22'), cfg, '2026-12-25'), [{ days: 30, rate: 6.69 }, { days: 3, rate: 10.34 }], 'đến hết 22/12 lãi cũ, từ 23/12 lãi mới dù file chưa đổi');
  assert.deepEqual(rateSegments(ex('2026-12-30'), cfg, '2027-01-05'), [{ days: 6, rate: 10.34 }], 'khách đã trả qua ngày điều chỉnh: chỉ tính lãi mới từ ngày đã trả trở đi');
  const later = cfgOf([ROW('2026-07-01', 10.34, 10.34), ROW('2027-05-01', 11, 11)], { applyFrom: '2026-12-01' });
  assert.deepEqual(rateSegments(ex('2026-11-22'), later, '2027-06-25'), [{ days: 30, rate: 6.69 }, { days: 182, rate: 10.34 }, { days: 3, rate: 11 }], 'chưa trả lãi qua 6 tháng kế tiếp: mốc 22/06/2027 lại cập nhật theo bảng mới (file chưa đổi)');
  assert.equal(rateInterest(100e6, rateSegments(ex('2026-11-22'), cfg, '2026-12-25')), rateInterest(100e6, [{ days: 30, rate: 6.69 }, { days: 3, rate: 10.34 }]));
});

test('nhập file khi khung hiện tại bắt đầu trước ngày bắt đầu điều chỉnh: lãi cũ dùng đến hết mốc, mức trong file từ ngày sau mốc; cảnh báo nếu khác Bảng lãi suất; sau ngày đó tính như thường', () => {
  const cfg = cfgOf([ROW('2026-07-01', 10.34, 10.34)], { applyFrom: '2026-12-01' });
  const old = contract({ disbursedDate: '2025-12-22', dueDate: '2027-12-22', interestRate: 10.34 });
  assert.deepEqual(ratePlanImport(old, 6.69, cfg, '2026-12-05'), { rateInitial: 10.34, rateOverrides: [{ from: '2026-06-22', rate: 6.69 }], warning: { expected: 10.34, fileRate: 6.69 } }, 'file đổi khác Bảng lãi suất: lấy theo file từ đầu khung (mốc 22/06/2026) + cảnh báo; lãi cũ vẫn dùng cho các ngày trước mốc');
  const junk = contract({ ...old, rateInitial: 9, rateOverrides: [{ from: '2026-11-01', rate: 8 }] });
  assert.deepEqual(ratePlanImport(junk, 6.69, cfg, '2026-12-05'), { rateInitial: 9, rateOverrides: [{ from: '2026-06-22', rate: 6.69 }], warning: { expected: 8, fileRate: 6.69 } }, 'đổi mức của chính khung đó, không chồng');
  const after = ratePlanImport(contract({ disbursedDate: '2026-06-22', dueDate: '2027-12-22', interestRate: 6.69 }), 9, cfg, '2026-12-28');
  assert.deepEqual(after, { rateInitial: 6.69, rateOverrides: [{ from: '2026-12-22', rate: 9 }], warning: { expected: 10.34, fileRate: 9 } });
});

test('nhập file: hợp đồng không còn hiệu lực (công tắc tổng tắt, tắt riêng, sổ tiết kiệm) → coi file là sự thật, dọn lãi đầu và mức ghi đè cũ', () => {
  const stale = { rateInitial: 10.34, rateOverrides: [{ from: '2026-11-22', rate: 9 }], interestRate: 10.34 };
  const clean = { rateInitial: null, rateOverrides: [], warning: null };
  assert.deepEqual(ratePlanImport(contract(stale), 6.69, cfgOf([ROW('2026-07-01', 10.34, 10.34)], { enabled: false }), '2026-12-01'), clean);
  assert.deepEqual(ratePlanImport(contract({ ...stale, rateAdjustOff: true }), 6.69, cfgOf([ROW('2026-07-01', 10.34, 10.34)]), '2026-12-01'), clean);
  assert.deepEqual(ratePlanImport(contract({ ...stale, hasCollateral: true, collateralType: '06' }), 6.69, cfgOf([ROW('2026-07-01', 10.34, 10.34)]), '2026-12-01'), clean);
});

test('file đổi lãi khác mức app đang dùng: lấy theo file và cảnh báo, rồi đến mốc kế tiếp vẫn đổi theo bảng (tính từng mốc)', () => {
  const cfg = cfgOf([ROW('2026-07-01', 10.34, 10.34), ROW('2027-05-01', 11, 11)], { applyFrom: '2026-12-01' });
  const base = contract({ disbursedDate: '2026-06-22', dueDate: '2028-06-22', interestRate: 6.69, balance: 100e6 });
  const plan = ratePlanImport(base, 9, cfg, '2026-12-28');
  assert.deepEqual(plan, { rateInitial: 6.69, rateOverrides: [{ from: '2026-12-22', rate: 9 }], warning: { expected: 10.34, fileRate: 9 } });
  const stored = contract({ ...base, interestRate: 9, rateInitial: plan.rateInitial, rateOverrides: plan.rateOverrides, interestPaidUntil: '2026-11-22' });
  assert.deepEqual(rateSegments(stored, cfg, '2026-12-28'), [{ days: 30, rate: 6.69 }, { days: 6, rate: 9 }], 'từ 23/12 tính theo lãi trong file đã tải lên');
  assert.deepEqual(rateSegments(stored, cfg, '2027-06-25'), [{ days: 30, rate: 6.69 }, { days: 182, rate: 9 }, { days: 3, rate: 11 }], 'mốc 22/06/2027 lại đổi theo bảng dù file vẫn ghi 9');
});


test('hợp đồng 243/26: mốc 29/11/2026 đã qua mà khách mới trả lãi đến 12/10/2026 → lãi đến hết 29/11 tính mức cũ, từ 30/11 tính mức mới; file đúng mức bảng thì không cảnh báo', () => {
  const cfg = cfgOf([ROW('2026-07-01', 10.34, 10.95)], { applyFrom: '2026-12-01' });
  const before = contract({ disbursedDate: '2026-05-29', dueDate: '2028-05-29', interestRate: 6.69, interestPaidUntil: '2026-10-12', hasCollateral: true, collateralType: '01' });
  const plan = ratePlanImport(before, 10.34, cfg, '2026-12-01');
  assert.deepEqual(plan, { rateInitial: 6.69, rateOverrides: [{ from: '2026-11-29', rate: 10.34 }], warning: null }, 'mốc trước ngày bắt đầu điều chỉnh nên mức mới được ghi rõ, không dựa vào dòng bảng');
  const stored = contract({ ...before, interestRate: 10.34, rateInitial: plan.rateInitial, rateOverrides: plan.rateOverrides });
  assert.deepEqual(rateSegments(stored, cfg, '2026-12-01'), [{ days: 48, rate: 6.69 }, { days: 2, rate: 10.34 }]);
  const last = rateLast(stored, cfg, '2026-12-01');
  assert.deepEqual({ date: last.date, oldRate: last.oldRate, newRate: last.newRate }, { date: '2026-11-29', oldRate: 6.69, newRate: 10.34 });
  assert.equal(rateAfter(stored, cfg, '2026-12-01'), 10.34);
  assert.deepEqual(rateSegments({ ...stored, interestPaidUntil: '2026-11-30' }, cfg, '2026-12-01'), [{ days: 1, rate: 10.34 }], 'khách đã trả lãi qua mốc: chỉ tính lãi mới');
  assert.deepEqual(rateSegments({ ...stored, interestPaidUntil: '2026-11-29' }, cfg, '2026-12-01'), [{ days: 2, rate: 10.34 }], 'trả đến đúng ngày mốc: từ 30/11 là mức mới');
  assert.equal(rateChip(stored, cfg, D('2027-02-20')).kind, 'done', 'quá 30 ngày nhưng khách chưa trả lãi tới mốc: vẫn hiện đã điều chỉnh');
  const stale = ratePlanImport(stored, 10.34, cfg, '2026-12-20');
  assert.deepEqual(stale, { rateInitial: 6.69, rateOverrides: [{ from: '2026-11-29', rate: 10.34 }], warning: null }, 'nhập lại file cùng lãi: giữ nguyên, không đổi gì');
  const differs = ratePlanImport(before, 9.5, cfg, '2026-12-01');
  assert.deepEqual(differs, { rateInitial: 6.69, rateOverrides: [{ from: '2026-11-29', rate: 9.5 }], warning: { expected: 10.34, fileRate: 9.5 } }, 'file khác Bảng lãi suất: lấy theo file nhưng cảnh báo');
});

test('lãi trước mốc nhập tay (hợp đồng đã mất lịch sử lãi): lãi hiện tại vẫn là lãi trong file, các ngày đến hết mốc tính mức đã nhập', () => {
  const cfg = cfgOf([ROW('2026-07-01', 10.34, 10.95)], { applyFrom: '2026-12-01' });
  const lost = contract({ disbursedDate: '2026-05-29', dueDate: '2028-05-29', interestRate: 10.34, interestPaidUntil: '2026-10-12', hasCollateral: true, collateralType: '01' });
  const plan = ratePlanPrev(lost, cfg, '2026-12-01', 6.69, 10.34);
  assert.deepEqual(plan, { rateInitial: 6.69, rateOverrides: [{ from: '2026-11-29', rate: 10.34 }] });
  const after = { ...lost, ...plan };
  assert.equal(rateAfter(after, cfg, '2026-12-01'), 10.34);
  assert.deepEqual(rateSegments(after, cfg, '2026-12-01'), [{ days: 48, rate: 6.69 }, { days: 2, rate: 10.34 }]);
  assert.deepEqual(rateSegments(lost, cfg, '2026-12-01'), [{ days: 50, rate: 10.34 }], 'chưa nhập: tính cả 50 ngày theo lãi trong file như trước');

  const late = contract({ disbursedDate: '2026-06-10', dueDate: '2028-06-10', interestRate: 10.34, interestPaidUntil: '2026-11-20', hasCollateral: true, collateralType: '01' });
  const viaTable = ratePlanPrev(late, cfg, '2026-12-15', 6.69, 10.34);
  assert.deepEqual(viaTable, { rateInitial: 6.69, rateOverrides: [] }, 'mốc sau ngày bắt đầu điều chỉnh: dòng bảng đã cho đúng mức mới nên không cần ghi đè');
  assert.deepEqual(rateSegments({ ...late, ...viaTable }, cfg, '2026-12-15'), [{ days: 20, rate: 6.69 }, { days: 5, rate: 10.34 }]);
  const other = ratePlanPrev({ ...late, interestRate: 10.1 }, cfg, '2026-12-15', 6.69, 10.1);
  assert.deepEqual(other, { rateInitial: 6.69, rateOverrides: [{ from: '2026-12-10', rate: 10.1 }] }, 'file khác dòng bảng: lấy theo file');

  assert.equal(ratePlanPrev(contract({ disbursedDate: '2026-10-01' }), cfg, '2026-12-01', 6.69, 10.34), null, 'chưa qua mốc nào');
  assert.equal(ratePlanPrev(lost, cfgOf([]), '2026-12-01', 6.69, 10.34), null, 'chưa có Bảng lãi suất');
  assert.equal(ratePlanPrev(lost, cfg, '2026-12-01', 0, 10.34), null);
  assert.equal(ratePlanPrev({ ...lost, hasCollateral: true, collateralType: '06' }, cfg, '2026-12-01', 6.69, 10.34), null, 'lãi cố định (mã 06) không tự điều chỉnh');
});

test('kỳ cố định lãi ưu đãi: mốc đầu = ngày vay + N tháng, sau đó mỗi M tháng; lãi ưu đãi giữ đến hết kỳ', () => {
  const cfg = cfgOf([ROW('2026-01-01', 10.34, 10.95)]);
  const base = contract({ disbursedDate: '2026-01-15', dueDate: '2029-01-15', interestRate: 5, interestPaidUntil: '2027-01-10', rateAdjustMonths: 6 });
  assert.deepEqual(rateScheduleDates(base, cfg, '2028-12-31'), ['2026-07-15', '2027-01-15', '2027-07-15', '2028-01-15', '2028-07-15']);
  const fixed = { ...base, rateFixedMonths: 12 };
  assert.deepEqual(rateScheduleDates(fixed, cfg, '2028-12-31'), ['2027-01-15', '2027-07-15', '2028-01-15', '2028-07-15'], 'cố định 12 tháng rồi mỗi 6 tháng');
  assert.deepEqual(rateScheduleDates({ ...fixed, rateAdjustMonths: 3 }, cfg, '2027-12-31'), ['2027-01-15', '2027-04-15', '2027-07-15', '2027-10-15'], 'cố định 12 tháng rồi mỗi 3 tháng');
  assert.equal(rateAfter(fixed, cfg, '2027-01-14'), 5, 'còn trong kỳ cố định: giữ lãi ưu đãi');
  assert.equal(rateAfter(fixed, cfg, '2027-01-15'), 10.95, 'hết kỳ cố định: theo Bảng lãi suất');
  assert.equal(rateAfter(base, cfg, '2026-12-01'), 10.95, 'không đặt kỳ cố định: đổi từ mốc 6 tháng như cũ');
  assert.deepEqual(rateSegments(fixed, cfg, '2027-01-20'), [{ days: 5, rate: 5 }, { days: 5, rate: 10.95 }], 'qua mốc hết kỳ cố định: đến hết mốc tính 5%, từ ngày sau tính mức mới');
  const n1 = rateNext(fixed, cfg, '2026-12-01');
  assert.deepEqual({ date: n1.date, months: n1.months, fixed: n1.fixed, newRate: n1.newRate }, { date: '2027-01-15', months: 12, fixed: true, newRate: 10.95 });
  const n2 = rateNext(fixed, cfg, '2027-02-01');
  assert.deepEqual({ date: n2.date, months: n2.months, fixed: n2.fixed }, { date: '2027-07-15', months: 6, fixed: false }, 'sau mốc đầu: quay về chu kỳ định kỳ');
  assert.equal(rateFrameStart(fixed, cfg, '2026-12-01'), '2026-01-15', 'chưa hết kỳ cố định: đầu khung là ngày vay');
  assert.equal(rateFrameStart(fixed, cfg, '2027-02-01'), '2027-01-15');
  assert.equal(rateAddMonths('2026-08-31', rateMarkMonths({ rateFixedMonths: 6, rateAdjustMonths: 6 }, cfg, 1)), '2027-02-28', 'ngày cuối tháng lùi về cuối tháng');
  assert.equal(rateAddMonths('2026-08-31', rateMarkMonths({ rateFixedMonths: 6, rateAdjustMonths: 6 }, cfg, 2)), '2027-08-31');
});

test('kỳ cố định: giá trị không hợp lệ coi như không đặt; kết hợp ngày bắt đầu điều chỉnh', () => {
  for (const bad of [0, -1, 1.5, 121, null, undefined, 'abc']) assert.equal(rateFixedOf({ rateFixedMonths: bad }), 0, String(bad));
  assert.equal(rateFixedOf({ rateFixedMonths: 12 }), 12);
  assert.equal(rateFixedOf({ rateFixedMonths: '18' }), 18);
  const cfg = cfgOf([ROW('2026-07-01', 10.34, 10.95)], { applyFrom: '2026-12-01' });
  const promo = contract({ disbursedDate: '2025-06-01', dueDate: '2028-06-01', interestRate: 6.69, interestPaidUntil: '2026-11-15', rateFixedMonths: 12, rateAdjustMonths: 6 });
  const next = rateNext(promo, cfg, '2026-12-01');
  assert.deepEqual({ date: next.date, fixed: next.fixed }, { date: '2027-06-01', fixed: false }, 'mốc hết kỳ cố định 01/06/2026 và 01/12/2026 đều trước/bằng ngày bắt đầu điều chỉnh nên đã nằm trong file');
  assert.equal(rateAfter(promo, cfg, '2026-12-01'), 6.69);
  const fresh = contract({ disbursedDate: '2026-02-10', dueDate: '2028-02-10', interestRate: 6.69, interestPaidUntil: '2026-11-15', rateFixedMonths: 12 });
  assert.equal(rateAfter(fresh, cfg, '2027-02-10'), 10.95, 'cố định 12 tháng: hết kỳ cố định 10/02/2027 mới đổi theo bảng');
  assert.equal(rateAfter({ ...fresh, rateFixedMonths: null }, cfg, '2027-02-10'), 10.95);
  assert.equal(rateAfter({ ...fresh, rateFixedMonths: null }, cfg, '2026-12-10'), 6.69, 'mốc 10/08/2026 trước ngày bắt đầu điều chỉnh nên giữ lãi file');
  const plan = ratePlanImport({ ...fresh, rateOverrides: [] }, 7, cfg, '2027-03-01');
  assert.deepEqual(plan, { rateInitial: 6.69, rateOverrides: [{ from: '2027-02-10', rate: 7 }], warning: { expected: 10.95, fileRate: 7 } }, 'đầu khung tính theo kỳ cố định (mốc 10/02/2027)');
});

test('mốc trùng ngày đến hạn thì bỏ hẳn: không hiện, không tính; mốc trước ngày đến hạn vẫn giữ', () => {
  const cfg = cfgOf([ROW('2026-07-01', 10.34, 10.95)], { applyFrom: '2026-12-01' });
  const loan = (over = {}) => contract({ disbursedDate: '2026-02-25', dueDate: '2027-02-25', interestRate: 6.69, interestPaidUntil: '2026-11-25', ...over });
  assert.deepEqual(rateScheduleDates(loan(), cfg, '2028-01-01'), ['2026-08-25'], 'mốc 25/02/2027 trùng ngày đến hạn nên bỏ');
  assert.equal(rateNext(loan(), cfg, '2026-12-01'), null, 'không còn mốc tới');
  assert.equal(rateChip(loan(), cfg, D('2026-12-01')).kind, 'off', 'không còn nhãn "Điều chỉnh 25/02/2027"');
  assert.equal(rateAfter(loan(), cfg, '2027-02-25'), 6.69, 'đến hạn: lãi không đổi');
  assert.equal(rateAfter(loan(), cfg, '2027-03-10'), 6.69, 'quá hạn: vẫn lãi cũ, không nhảy sang mức bảng');
  assert.deepEqual(rateSegments(loan({ interestPaidUntil: '2027-02-20' }), cfg, '2027-03-05'), [{ days: 13, rate: 6.69 }], 'lãi quá hạn tính một mức');
  assert.deepEqual(rateScheduleDates(loan({ dueDate: '2027-02-26' }), cfg, '2028-01-01'), ['2026-08-25', '2027-02-25'], 'đến hạn muộn hơn 1 ngày thì mốc 25/02/2027 vẫn là mốc');
  const sameTerm = contract({ disbursedDate: '2026-02-25', dueDate: '2027-02-25', rateFixedMonths: 12 });
  assert.deepEqual(rateScheduleDates(sameTerm, cfg, '2028-01-01'), [], 'kỳ cố định bằng đúng kỳ hạn vay: không có mốc nào');
  assert.equal(rateNext(sameTerm, cfg, '2026-12-01'), null);
  const plan = ratePlanImport(loan(), 7, cfg, '2027-03-10');
  assert.equal(plan.rateOverrides[0].from, '2026-08-25', 'đầu khung là mốc trước đó, không phải mốc trùng ngày đến hạn');
});

test('danh sách sắp điều chỉnh: chỉ hợp đồng có lãi suất đổi (VD 6 → 10, cả tăng lẫn giảm); mức mới bằng mức hiện tại thì không hiện', () => {
  const cfg = cfgOf([ROW('2026-01-01', 9, 10)], { applyFrom: '2026-12-01' });
  const base = { disbursedDate: '2026-06-20', dueDate: '2028-06-20', interestPaidUntil: '2026-11-20' };
  const today = '2026-12-04';
  const up = rateChangeAhead(contract({ ...base, interestRate: 6 }), cfg, today, 30);
  assert.deepEqual([up.rate, up.next.newRate, up.next.date, up.next.daysLeft], [6, 10, '2026-12-20', 16]);
  assert.equal(rateChangeAhead(contract({ ...base, interestRate: 10 }), cfg, today, 30), null, 'lãi giữ nguyên 10 → 10');
  const down = rateChangeAhead(contract({ ...base, interestRate: 12 }), cfg, today, 30);
  assert.deepEqual([down.rate, down.next.newRate], [12, 10]);
  const secured = { ...base, hasCollateral: true, collateralType: '01' };
  assert.equal(rateChangeAhead(contract({ ...secured, interestRate: 9 }), cfg, today, 30), null, 'có TSBĐ dùng cột Có TSBĐ: 9 → 9 giữ nguyên');
  assert.equal(rateChangeAhead(contract({ ...secured, interestRate: 7.5 }), cfg, today, 30).next.newRate, 9);
  assert.equal(rateChangeAhead(contract({ ...base, disbursedDate: '2026-08-20', interestRate: 6 }), cfg, today, 30), null, 'mốc ngoài 30 ngày thì chưa hiện dù lãi sẽ đổi');
});

test('danh sách sắp điều chỉnh: mốc đầu giữ nguyên nhưng mốc sau (vẫn trong 30 ngày) đổi lãi thì hiện, số ngày tính từ hôm nay', () => {
  const cfg = cfgOf([ROW('2026-01-01', 10, 10), ROW('2027-02-20', 12, 12)], { applyFrom: '2026-12-01' });
  const loan = contract({ disbursedDate: '2026-12-31', dueDate: '2028-12-31', interestRate: 10, rateAdjustMonths: 1, interestPaidUntil: '2026-12-31' });
  const hit = rateChangeAhead(loan, cfg, '2027-01-30', 30);
  assert.deepEqual([hit.rate, hit.next.date, hit.next.newRate, hit.next.daysLeft], [10, '2027-02-28', 12, 29]);
  assert.equal(rateChangeAhead(loan, cfg, '2027-01-30', 20), null, 'cửa sổ hẹp hơn thì chưa tới mốc có đổi lãi');
});

test('danh sách sắp điều chỉnh: sổ tiết kiệm, tắt điều chỉnh, công tắc tổng tắt, mốc trùng ngày đến hạn, bảng chưa có mức tại mốc đều không hiện', () => {
  const cfg = cfgOf([ROW('2026-01-01', 9, 10)], { applyFrom: '2026-12-01' });
  const base = { disbursedDate: '2026-06-20', dueDate: '2028-06-20', interestRate: 6 };
  const today = '2026-12-04';
  assert.ok(rateChangeAhead(contract(base), cfg, today, 30));
  assert.equal(rateChangeAhead(contract({ ...base, hasCollateral: true, collateralType: '06' }), cfg, today, 30), null);
  assert.equal(rateChangeAhead(contract({ ...base, rateAdjustOff: true }), cfg, today, 30), null);
  assert.equal(rateChangeAhead(contract(base), cfgOf([ROW('2026-01-01', 9, 10)], { enabled: false }), today, 30), null);
  assert.equal(rateChangeAhead(contract({ ...base, dueDate: '2026-12-20' }), cfg, today, 30), null);
  assert.equal(rateChangeAhead(contract(base), cfgOf([ROW('2027-01-01', 9, 10)], { applyFrom: '2026-12-01' }), today, 30), null);
});

test('vay 3 năm, kỳ 6 tháng, 2 năm mới đóng lãi một lần: tách đủ từng mốc theo bảng; đã đóng một phần thì chỉ tính các kỳ còn lại', () => {
  const cfg = cfgOf([ROW('2026-01-01', 6, 6), ROW('2027-01-01', 10, 10), ROW('2027-07-01', 11, 11), ROW('2028-01-01', 12, 12), ROW('2028-07-01', 13, 13)], { applyFrom: '2026-12-01' });
  const c = contract({ disbursedDate: '2026-07-01', dueDate: '2029-07-01', interestRate: 6, interestPaidUntil: '2026-07-01' });
  assert.deepEqual(rateScheduleDates(c, cfg, '2029-07-01'), ['2027-01-01', '2027-07-01', '2028-01-01', '2028-07-01', '2029-01-01']);
  assert.deepEqual(rateSegments(c, cfg, '2028-07-01'), [{ days: 184, rate: 6 }, { days: 181, rate: 10 }, { days: 184, rate: 11 }, { days: 182, rate: 12 }]);
  assert.equal(rateInterest(c.balance, rateSegments(c, cfg, '2028-07-01')), 19512000);
  assert.deepEqual(rateSegments(c, cfg, '2028-07-15').at(-1), { days: 14, rate: 13 });
  assert.equal(rateInterest(c.balance, rateSegments(c, cfg, '2028-07-15')), 20011000);
  const part = { ...c, interestPaidUntil: '2028-01-01' };
  assert.deepEqual(rateSegments(part, cfg, '2028-07-01'), [{ days: 182, rate: 12 }]);
  assert.equal(rateInterest(part.balance, rateSegments(part, cfg, '2028-07-01')), 5984000);
});

test('mốc đầu trước ngày bắt đầu điều chỉnh (file 10% đúng bảng), các mốc sau theo bảng: chưa đóng lãi lần nào vẫn tách đủ mọi mốc', () => {
  const cfg = cfgOf([ROW('2026-01-01', 6, 6), ROW('2026-07-01', 10, 10), ROW('2027-01-01', 11, 11), ROW('2027-07-01', 12, 12), ROW('2028-01-01', 13, 13)], { applyFrom: '2026-12-01' });
  const base = contract({ disbursedDate: '2026-01-01', dueDate: '2029-01-01', interestRate: 6, interestPaidUntil: '2026-01-01' });
  const plan = ratePlanImport(base, 10, cfg, '2026-12-08');
  assert.equal(plan.warning, null);
  const c = { ...base, interestRate: 10, rateInitial: plan.rateInitial, rateOverrides: plan.rateOverrides };
  assert.deepEqual(rateSegments(c, cfg, '2028-01-15'), [{ days: 181, rate: 6 }, { days: 184, rate: 10 }, { days: 181, rate: 11 }, { days: 184, rate: 12 }, { days: 14, rate: 13 }]);
  assert.equal(rateInterest(c.balance, rateSegments(c, cfg, '2028-01-15')), 20019000);
});

test('chủ quỹ chọn giữ nguyên: mốc trước ngày bắt đầu điều chỉnh mà file khác bảng thì tin file; file đúng bảng thì tách 2 mức, đã trả qua mốc thì chỉ mức mới', () => {
  const cfg = cfgOf([ROW('2026-01-01', 6, 6), ROW('2026-07-01', 10, 10)], { applyFrom: '2026-12-01' });
  const base = contract({ disbursedDate: '2026-01-01', dueDate: '2027-01-01', interestRate: 6, interestPaidUntil: '2026-01-01' });
  assert.deepEqual(rateSegments(base, cfg, '2026-08-01'), [{ days: 212, rate: 6 }]);
  const plan = ratePlanImport(base, 10, cfg, '2026-12-08');
  const c = { ...base, interestRate: 10, rateInitial: plan.rateInitial, rateOverrides: plan.rateOverrides };
  assert.deepEqual(rateSegments(c, cfg, '2026-08-01'), [{ days: 181, rate: 6 }, { days: 31, rate: 10 }]);
  assert.equal(rateInterest(c.balance, rateSegments(c, cfg, '2026-08-01')), 3825000);
  const paid = { ...c, interestPaidUntil: '2026-08-01' };
  assert.deepEqual(rateSegments(paid, cfg, '2026-09-01'), [{ days: 31, rate: 10 }]);
  assert.equal(rateInterest(paid.balance, rateSegments(paid, cfg, '2026-09-01')), 849000);
  assert.equal(rateInterest(paid.balance, rateSegments(paid, cfg, '2026-12-08')), 3534000);
});

// ───────── Ghi nhớ mức của các mốc cũ (trước ngày bắt đầu điều chỉnh) khi nhập file đổi lãi ─────────
// Tính tay độc lập với lõi: lãi = dư nợ × Σ(ngày × %) / 36500, làm tròn đến nghìn.
const handInterest = (balance, parts) => Math.round((balance * parts.reduce((s, [days, rate]) => s + days * rate, 0)) / 36500 / 1000) * 1000;
const memoCfg = () => cfgOf([ROW('2026-01-01', 6, 6), ROW('2026-07-01', 10, 10), ROW('2027-01-01', 11, 11), ROW('2027-07-01', 12, 12), ROW('2028-01-01', 13, 13), ROW('2028-07-01', 14, 14)], { applyFrom: '2026-12-01' });
const memoLoan = (over = {}) => contract({ disbursedDate: '2026-01-01', dueDate: '2029-01-01', interestRate: 6, interestPaidUntil: '2026-01-01', ...over });
const SIX_MARKS = [[181, 6], [184, 10], [181, 11], [184, 12], [182, 13]];

test('ví dụ chủ quỹ (vay 3 năm 6%, chưa đóng lãi lần nào, file hiện 15%): nhập file đều đặn qua từng mốc thì nhớ và tính đủ mọi mốc', () => {
  const cfg = memoCfg();
  let stored = memoLoan();
  const run = (iso, fileRate, paid = '2026-01-01') => {
    const plan = ratePlanImport(stored, fileRate, cfg, iso, paid);
    stored = { ...stored, interestRate: fileRate, interestPaidUntil: paid, rateInitial: plan.rateInitial, rateOverrides: plan.rateOverrides };
    return plan;
  };
  assert.equal(run('2026-12-08', 10).warning, null);
  assert.equal(run('2027-02-01', 11).warning, null);
  assert.equal(run('2027-08-02', 12).warning, null);
  assert.equal(run('2028-02-01', 13).warning, null);
  const last = run('2028-08-01', 15);
  assert.deepEqual(last.warning, { expected: 14, fileRate: 15 }, 'file 15% khác bảng 14%: lấy theo file nhưng cảnh báo');
  assert.deepEqual(stored.rateOverrides, [{ from: '2026-07-01', rate: 10 }, { from: '2028-07-01', rate: 15 }]);
  assert.equal(stored.rateInitial, 6);
  const segs = rateSegments(stored, cfg, '2028-08-15');
  assert.deepEqual(segs, [...SIX_MARKS.map(([days, rate]) => ({ days, rate })), { days: 45, rate: 15 }]);
  assert.equal(rateInterest(stored.balance, segs), handInterest(stored.balance, [...SIX_MARKS, [45, 15]]));
  assert.equal(rateInterest(stored.balance, segs), 27852000);
});

test('nhập file lần đầu rất muộn (đã qua nhiều mốc, chưa đóng lãi lần nào): mốc cũ trước ngày bắt đầu điều chỉnh vẫn theo Bảng lãi suất, file chỉ đổi mức khung gần nhất', () => {
  const cfg = memoCfg();
  const base = memoLoan();
  const same = ratePlanImport(base, 14, cfg, '2028-08-01', '2026-01-01');
  assert.deepEqual(same, { rateInitial: 6, rateOverrides: [{ from: '2026-07-01', rate: 10 }], warning: null }, 'file đúng bảng: nhớ mốc 01/07/2026 (10%), các mốc sau tự theo bảng');
  const a = { ...base, interestRate: 14, rateInitial: same.rateInitial, rateOverrides: same.rateOverrides };
  assert.deepEqual(rateSegments(a, cfg, '2028-08-15'), [...SIX_MARKS.map(([days, rate]) => ({ days, rate })), { days: 45, rate: 14 }]);
  assert.equal(rateInterest(a.balance, rateSegments(a, cfg, '2028-08-15')), handInterest(100e6, [...SIX_MARKS, [45, 14]]));
  assert.equal(rateInterest(a.balance, rateSegments(a, cfg, '2028-08-15')), 27729000, 'trước đây chỉ 25.712.000 vì mốc 01/07/2026 bị bỏ');

  const other = ratePlanImport(base, 15, cfg, '2028-08-01', '2026-01-01');
  assert.deepEqual(other.rateOverrides, [{ from: '2026-07-01', rate: 10 }, { from: '2028-07-01', rate: 15 }]);
  assert.deepEqual(other.warning, { expected: 14, fileRate: 15 });
  const b = { ...base, interestRate: 15, rateInitial: other.rateInitial, rateOverrides: other.rateOverrides };
  assert.equal(rateInterest(b.balance, rateSegments(b, cfg, '2028-08-15')), handInterest(100e6, [...SIX_MARKS, [45, 15]]));
  assert.equal(rateInterest(b.balance, rateSegments(b, cfg, '2028-08-15')), 27852000);
});

test('giới hạn của việc ghi nhớ: file không đổi, khách đã trả gần đây, khung đang tính lãi, mức file đã ghi, bảng chưa có dòng → không ghi đè thứ app đã biết', () => {
  const cfg = memoCfg();
  const base = memoLoan();
  assert.deepEqual(ratePlanImport(base, 6, cfg, '2028-08-01', '2026-01-01'), { rateInitial: null, rateOverrides: [], warning: null }, 'file vẫn 6% như app: giữ nguyên, tin file');
  const recent = memoLoan({ interestPaidUntil: '2028-02-01' });
  assert.deepEqual(ratePlanImport(recent, 14, cfg, '2028-08-01', '2028-02-01').rateOverrides, [], 'khách đã trả đến 01/02/2028: không còn mốc cũ nào cần nhớ');
  const mid = memoLoan({ interestPaidUntil: '2026-08-15' });
  assert.deepEqual(ratePlanImport(mid, 14, cfg, '2028-08-01', '2026-08-15').rateOverrides, [], 'khung đang tính lãi của ngày đã trả giữ mức app đang lưu, không ghi đè bằng bảng');
  const kept = memoLoan({ rateInitial: 6, rateOverrides: [{ from: '2026-07-01', rate: 9.5 }] });
  assert.deepEqual(ratePlanImport(kept, 14, cfg, '2028-08-01', '2026-01-01').rateOverrides, [{ from: '2026-07-01', rate: 9.5 }], 'mốc đã có mức ghi sẵn thì giữ nguyên, không đè bằng bảng');
  const late = cfgOf([ROW('2027-01-01', 11, 11), ROW('2027-07-01', 12, 12), ROW('2028-01-01', 13, 13), ROW('2028-07-01', 14, 14)], { applyFrom: '2026-12-01' });
  assert.deepEqual(ratePlanImport(base, 14, late, '2028-08-01', '2026-01-01').rateOverrides, [], 'bảng chưa có dòng phủ mốc 01/07/2026: không đoán');
  const noCut = cfgOf([ROW('2026-01-01', 6, 6), ROW('2026-07-01', 10, 10), ROW('2027-01-01', 11, 11)]);
  assert.deepEqual(ratePlanImport(base, 11, noCut, '2027-02-01', '2026-01-01').rateOverrides, [], 'không đặt ngày bắt đầu điều chỉnh: mọi mốc đã tự theo bảng, không cần ghi nhớ');
  const lost = ratePlanImport(memoLoan({ interestRate: 6 }), 14, memoCfg(), '2028-08-01', '2026-01-01');
  assert.equal(lost.rateInitial, 6, 'mức đầu vẫn là lãi lúc vay');
});

test('ví dụ cũ vay 01/01/2025 chưa đóng lãi, 3 mốc cũ trước ngày bắt đầu điều chỉnh, file 10% đúng bảng: giờ tính đủ 8% → 9% → 10% (15.855.000 ₫)', () => {
  const cfg = cfgOf([ROW('2025-01-01', 6, 6), ROW('2025-07-01', 8, 8), ROW('2026-01-01', 9, 9), ROW('2026-07-01', 10, 10)], { applyFrom: '2026-12-01' });
  const base = contract({ disbursedDate: '2025-01-01', dueDate: '2028-01-01', interestRate: 6, interestPaidUntil: '2025-01-01' });
  const plan = ratePlanImport(base, 10, cfg, '2026-12-08', '2025-01-01');
  assert.deepEqual(plan, { rateInitial: 6, rateOverrides: [{ from: '2025-07-01', rate: 8 }, { from: '2026-01-01', rate: 9 }, { from: '2026-07-01', rate: 10 }], warning: null });
  const c = { ...base, interestRate: 10, rateInitial: plan.rateInitial, rateOverrides: plan.rateOverrides };
  const segs = rateSegments(c, cfg, '2026-12-08');
  assert.deepEqual(segs, [{ days: 181, rate: 6 }, { days: 184, rate: 8 }, { days: 181, rate: 9 }, { days: 160, rate: 10 }]);
  assert.equal(rateInterest(c.balance, segs), handInterest(100e6, [[181, 6], [184, 8], [181, 9], [160, 10]]));
  assert.equal(rateInterest(c.balance, segs), 15855000);
});

test('hợp đồng rất cũ (kỳ 3 tháng từ 2010): chỉ nhớ 24 mốc gần nhất, xếp theo ngày, mốc gần nhất luôn được giữ', () => {
  const cfg = cfgOf([ROW('2010-01-01', 5, 5), ROW('2020-01-01', 7, 7)], { applyFrom: '2026-12-01' });
  const base = contract({ disbursedDate: '2010-01-01', dueDate: '2040-01-01', interestRate: 5, interestPaidUntil: '2010-01-01', rateAdjustMonths: 3 });
  const plan = ratePlanImport(base, 7, cfg, '2026-12-08', '2010-01-01');
  const froms = plan.rateOverrides.map((o) => o.from);
  assert.equal(froms.length, 24);
  assert.equal(froms[0], '2021-01-01');
  assert.equal(froms.at(-1), '2026-10-01', 'mốc gần nhất luôn được giữ');
  assert.deepEqual(froms, [...froms].sort(), 'xếp theo ngày');
  assert.ok(plan.rateOverrides.every((o) => o.rate === 7), 'mọi mốc từ 2021 theo dòng bảng 01/01/2020 (7%)');
});

// ───────── Tự lấy lãi các kỳ trước mốc từ Bảng lãi suất khi lãi trong file khớp bảng (docs mục 10.156) ─────────
// HĐTD 525/25 của chủ quỹ: vay 20/11/2025 (hạn 20/11/2026) 22 triệu, lãi hiện tại 10,95%, khách mới trả lãi đến 02/04/2026,
// mốc 6 tháng 20/05/2026 (trước ngày bắt đầu điều chỉnh 01/12/2026): lãi cũ 10,83% đến hết 20/05, lãi mới 10,95% từ 21/05.
const c525 = (over = {}) => contract({ disbursedDate: '2025-11-20', dueDate: '2026-11-20', balance: 22e6, interestRate: 10.95, interestPaidUntil: '2026-04-02', ...over });
const cfg525 = (rows = [ROW('2025-06-01', 10.83, 10.83), ROW('2026-05-01', 10.95, 10.95)], extra = { applyFrom: '2026-12-01' }) => cfgOf(rows, extra);

test('HĐTD 525/25: khách mới trả lãi đến 02/04/2026, mốc 20/05/2026 đã qua → tự tính 48 ngày × 10,83% rồi 203 ngày × 10,95% theo Bảng lãi suất, không cần nhập tay', () => {
  const cfg = cfg525();
  const segs = rateSegments(c525(), cfg, '2026-12-09');
  assert.deepEqual(segs, [{ days: 48, rate: 10.83 }, { days: 203, rate: 10.95 }]);
  assert.equal(rateInterest(22e6, segs), handInterest(22e6, [[48, 10.83], [203, 10.95]]));
  assert.equal(rateInterest(22e6, segs), 1653000);
  assert.equal(rateAfter(c525(), cfg, '2026-12-09'), 10.95, 'lãi hiện tại vẫn là lãi trong file');
  assert.equal(rateAfter(c525(), cfg, '2026-04-02', '2026-12-09'), 10.83, 'lãi của kỳ chứa ngày đã trả lãi lấy theo bảng tại ngày vay');
  const last = rateLast(c525(), cfg, '2026-12-09');
  assert.deepEqual({ date: last.date, oldRate: last.oldRate, newRate: last.newRate }, { date: '2026-05-20', oldRate: 10.83, newRate: 10.95 });
  assert.equal(rateChip(c525(), cfg, D('2026-12-09')).kind, 'done', 'khách chưa trả lãi tới mốc: vẫn hiện "Đã điều chỉnh"');
  assert.deepEqual(rateSegments(c525({ interestPaidUntil: '2026-06-01' }), cfg, '2026-12-09'), [{ days: 191, rate: 10.95 }], 'đã trả qua mốc thì chỉ tính lãi mới');
});

test('HĐTD 525/25 cho tin Zalo Quá hạn: lãi trong hạn 48 × 10,83% + 184 × 10,95% và lãi quá hạn 19 ngày × 16,425% khớp bảng tính của phần mềm (tổng 1.716.000)', () => {
  const cfg = cfg525();
  const segs = rateSegments(c525(), cfg, '2026-12-09');
  const parts = zaloInterestParts({ balance: 22e6, goc: 22e6, segments: segs, overdueDays: 19 });
  assert.deepEqual(parts.segments, [{ days: 48, rate: 10.83 }, { days: 184, rate: 10.95 }, { days: 19, rate: 16.425 }]);
  assert.equal(parts.inTermInterest, handInterest(22e6, [[48, 10.83], [184, 10.95]]));
  assert.equal(parts.overdueInterest, handInterest(22e6, [[19, 16.425]]));
  assert.deepEqual([parts.inTermInterest, parts.overdueInterest, parts.interest], [1528000, 188000, 1716000]);
});

test('Bảng lãi suất thiếu dòng cho ngày vay, hoặc lãi trong file khác bảng tại mốc: vẫn tin lãi trong file như trước (chủ quỹ đã chọn "giữ nguyên"); riêng lãi file là mức bảng mới hơn thì giữ mức tại mốc', () => {
  const noOld = cfg525([ROW('2026-05-01', 10.95, 10.95)]);
  assert.deepEqual(rateSegments(c525(), noOld, '2026-12-09'), [{ days: 251, rate: 10.95 }], 'không có dòng bảng lúc vay: không đoán lãi cũ');
  assert.equal(rateLast(c525(), noOld, '2026-12-09'), null);
  const differs = cfg525([ROW('2025-06-01', 10.83, 10.83), ROW('2026-05-01', 11.2, 11.2)]);
  assert.deepEqual(rateSegments(c525(), differs, '2026-12-09'), [{ days: 251, rate: 10.95 }], 'file 10,95% khác bảng 11,2% tại mốc: tin file cả kỳ');
  const after = cfg525([ROW('2025-06-01', 10.83, 10.83), ROW('2026-05-21', 10.95, 10.95)]);
  assert.deepEqual(rateSegments(c525(), after, '2026-12-09'), [{ days: 251, rate: 10.83 }], 'bảng đặt 10,95% có hiệu lực sau ngày mốc: file ghi mức bảng mới nhưng tại mốc bảng vẫn 10,83% → cả kỳ 10,83%, mốc sau mới đổi (mục 10.193)');
  const early = contract({ disbursedDate: '2026-01-01', dueDate: '2027-01-01', interestRate: 6, interestPaidUntil: '2026-01-01' });
  assert.deepEqual(rateSegments(early, cfgOf([ROW('2026-01-01', 6, 6), ROW('2026-07-01', 10, 10)], { applyFrom: '2026-12-01' }), '2026-08-01'), [{ days: 212, rate: 6 }], 'ví dụ chọn A: file 6% bảng 10% tại mốc → giữ 6%');
});

test('lãi ghi rõ thắng bảng: nhập tay lãi cũ, kỳ cố định lãi ưu đãi, hợp đồng chưa qua mốc nào vẫn dùng lãi trong file', () => {
  const cfg = cfg525();
  assert.deepEqual(rateSegments(c525({ rateInitial: 10.8 }), cfg, '2026-12-09'), [{ days: 48, rate: 10.8 }, { days: 203, rate: 10.95 }], 'lãi cũ đã nhập thắng bảng');
  assert.deepEqual(rateSegments(c525({ rateFixedMonths: 6 }), cfg, '2026-12-09'), [{ days: 251, rate: 10.95 }], 'kỳ cố định: lãi ưu đãi của kỳ đầu không lấy theo bảng');
  const young = contract({ disbursedDate: '2026-11-01', dueDate: '2027-11-01', interestRate: 9, interestPaidUntil: '2026-11-01' });
  assert.deepEqual(rateSegments(young, cfg, '2026-12-09'), [{ days: 38, rate: 9 }], 'chưa qua mốc nào: lãi trong file');
  assert.deepEqual(rateSegments(c525({ rateAdjustOff: true }), cfg, '2026-12-09'), [{ days: 251, rate: 10.95 }], 'tắt điều chỉnh: đúng như file');
  const secured = c525({ hasCollateral: true, collateralType: '01' });
  const table = cfg525([ROW('2025-06-01', 9, 10.83), ROW('2026-05-01', 9.5, 10.95)]);
  assert.deepEqual(rateSegments(secured, table, '2026-12-09'), [{ days: 251, rate: 10.95 }], 'có TSBĐ lấy cột có TSBĐ: file 10,95% khác 9,5% nên tin file');
  assert.deepEqual(rateSegments(c525(), table, '2026-12-09'), [{ days: 48, rate: 10.83 }, { days: 203, rate: 10.95 }], 'không TSBĐ lấy cột không TSBĐ');
});

test('file chưa kịp cập nhật sau mốc mới (sau ngày bắt đầu điều chỉnh) vẫn tính đủ: lãi trước mốc theo bảng, mốc cũ theo bảng, mốc mới theo bảng', () => {
  const cfg = cfg525([ROW('2025-06-01', 10.83, 10.83), ROW('2026-05-01', 10.95, 10.95), ROW('2026-11-01', 11.2, 11.2)], { applyFrom: '2026-10-01' });
  const stale = c525({ dueDate: '2027-11-20' });
  assert.deepEqual(rateSegments(stale, cfg, '2026-12-10'), [{ days: 48, rate: 10.83 }, { days: 184, rate: 10.95 }, { days: 20, rate: 11.2 }]);
  assert.equal(rateInterest(22e6, rateSegments(stale, cfg, '2026-12-10')), handInterest(22e6, [[48, 10.83], [184, 10.95], [20, 11.2]]));
  const updated = c525({ dueDate: '2027-11-20', interestRate: 11.2 });
  assert.deepEqual(rateSegments(updated, cfg, '2026-12-10'), [{ days: 48, rate: 10.83 }, { days: 184, rate: 10.95 }, { days: 20, rate: 11.2 }], 'file đã cập nhật lên 11,2% cho kết quả y hệt');
});

test('không đặt ngày bắt đầu điều chỉnh: mọi mốc đã theo bảng, lãi kỳ đầu lấy theo bảng khi lãi trong file khớp bảng', () => {
  const cfg = cfg525(undefined, {});
  assert.deepEqual(rateSegments(c525(), cfg, '2026-12-09'), [{ days: 48, rate: 10.83 }, { days: 203, rate: 10.95 }]);
});

test('nhiều mốc cũ trước ngày bắt đầu điều chỉnh, file khớp bảng: tính đủ từng mốc chỉ bằng Bảng lãi suất (ví dụ vay 01/01/2025 → 15.855.000 ₫, không cần nhập file giữa chừng)', () => {
  const cfg = cfgOf([ROW('2025-01-01', 6, 6), ROW('2025-07-01', 8, 8), ROW('2026-01-01', 9, 9), ROW('2026-07-01', 10, 10)], { applyFrom: '2026-12-01' });
  const c = contract({ disbursedDate: '2025-01-01', dueDate: '2028-01-01', interestRate: 10, interestPaidUntil: '2025-01-01' });
  const segs = rateSegments(c, cfg, '2026-12-08');
  assert.deepEqual(segs, [{ days: 181, rate: 6 }, { days: 184, rate: 8 }, { days: 181, rate: 9 }, { days: 160, rate: 10 }]);
  assert.equal(rateInterest(c.balance, segs), handInterest(100e6, [[181, 6], [184, 8], [181, 9], [160, 10]]));
  assert.equal(rateInterest(c.balance, segs), 15855000);
});

// HĐ vay 11/02/2026 (100 triệu, hạn 11/02/2027), lãi file 6,69% (lãi riêng, không khớp Bảng lãi suất), trả lãi đến 12/02/2026. Chủ quỹ xác nhận (docs mục 10.167):
// mốc 6 tháng 11/08/2026 đã qua phải đổi theo Bảng lãi suất (10,95%), không còn luật "ngày bắt đầu điều chỉnh" giữ lãi file cho mọi mốc cũ.
test('lãi file khác Bảng lãi suất: mốc 6 tháng đã qua vẫn đổi theo bảng — 6,69% đến mốc rồi 10,95% (không còn luật ngày bắt đầu)', () => {
  const table = [ROW('2024-07-16', 10.83, 10.83), ROW('2026-02-24', 10.95, 10.95), ROW('2026-06-10', 10.95, 10.95)];
  const cfg = cfgOf(table);
  const hd = contract({ balance: 100e6, disbursedDate: '2026-02-11', dueDate: '2027-02-11', interestRate: 6.69, interestPaidUntil: '2026-02-12' });
  assert.deepEqual(rateScheduleDates(hd, cfg, '2026-12-09'), ['2026-08-11']);
  const segs = rateSegments(hd, cfg, '2026-12-09');
  assert.deepEqual(segs.map((x) => [x.days, x.rate]), [[181, 6.69], [120, 10.95]], '6,69% đến hết mốc 11/08/2026, từ 12/08 theo bảng 10,95%');
  assert.equal(rateInterest(100e6, segs), 6918000, '100.000.000 × (181 ngày × 6,69% + 120 ngày × 10,95%) ÷ 365 = 6.917.507, làm tròn nghìn');
  assert.equal(rateAfter(hd, cfg, '2026-12-09'), 10.95, 'lãi hiện tại sau mốc là mức bảng');
  const last = rateLast(hd, cfg, '2026-12-09');
  assert.deepEqual([last.date, last.oldRate, last.newRate], ['2026-08-11', 6.69, 10.95]);
  assert.equal(rateChip(hd, cfg, D('2026-12-09')).kind, 'done', 'khách chưa trả lãi tới mốc: hiện "Đã điều chỉnh"');
  // ngày bắt đầu (nếu ai còn truyền vào cấu hình) chỉ là cơ chế cũ của lõi, ứng dụng và máy chủ không còn truyền
  const legacy = rateSegments(hd, cfgOf(table, { applyFrom: '2026-12-01' }), '2026-12-09');
  assert.deepEqual(legacy.map((x) => [x.days, x.rate]), [[301, 6.69]], 'cơ chế cũ (không còn dùng trong ứng dụng): giữ lãi file');
});
