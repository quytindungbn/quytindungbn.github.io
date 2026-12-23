import test from 'node:test';
import assert from 'node:assert/strict';
import { parseBalanceSheetRows } from '../js/lib/balanceSheet.js';
import { capitalUseParts, capitalUseHtml } from '../js/lib/capitalUse.js';

const ty = (v) => Math.round(v * 1e9);
const figures = (over = {}) => ({ assets: ty(68.46), cash: ty(0.46), tctdDeposits: ty(21.73), grossLoans: ty(45.96), totalProvision: ty(0.36), accruedReceivables: ty(0.31), ...over });

test('cho vay đã trừ dự phòng; lãi phải thu không nằm trong thanh lẫn tổng', () => {
  const p = capitalUseParts(figures());
  assert.equal(p.loans, ty(45.6));
  assert.equal(p.property, ty(0.36));
  assert.equal(p.used, ty(45.96));
  assert.equal(p.left, ty(22.19));
  assert.equal(p.total, ty(68.15));
  assert.equal(p.used + p.left, p.total);
});

test('hiển thị đúng tỷ lệ, số tiền tỷ; không còn lãi phải thu', () => {
  const html = capitalUseHtml(figures());
  for (const text of ['67,4%', '32,6%', '66,9%', '31,9%', '45,60 tỷ', '45,96 tỷ', '22,19 tỷ', '68,15 tỷ đ']) assert.ok(html.includes(text), text);
  assert.doesNotMatch(html, /Lãi phải thu|68,46|đã trừ/);
});

test('chạy được với số liệu đọc từ file bảng cân đối', () => {
  const rows = Array.from({ length: 30 }, () => []);
  rows[4][0] = 'Từ ngày 01/09/2026 đến ngày 30/09/2026';
  const account = (index, code, dr, cr) => { rows[index] = ['', code, dr, cr, 0, 0, dr, cr]; };
  [['1', 100, 0], ['101', 100, 0], ['13', 0, 0], ['2', 200, 20], ['211', 200, 0], ['212', 0, 0], ['219', 0, 20], ['2191', 0, 5], ['2192', 0, 15], ['3', 0, 0], ['4', 0, 200], ['423', 0, 200], ['6', 0, 80], ['7', 0, 0], ['8', 0, 0]]
    .forEach(([code, dr, cr], i) => account(11 + i, code, dr * 1e7, cr * 1e7));
  const p = capitalUseParts(parseBalanceSheetRows(rows).end);
  assert.equal(p.total, 280e7);
  assert.equal(p.loans, 180e7);
  assert.equal(p.cash, 100e7);
  assert.equal(p.property, 0);
});

test('khoản bằng 0 thì không vẽ; thiếu hoặc vô lý thì ẩn cả khối', () => {
  const noProperty = capitalUseHtml(figures({ assets: ty(68.1), accruedReceivables: ty(0.31) }));
  assert.doesNotMatch(noProperty, /Tài sản, vốn góp/);
  assert.match(noProperty, /Tiền mặt/);
  assert.equal(capitalUseHtml(figures({ accruedReceivables: undefined })), '');
  assert.equal(capitalUseHtml(figures({ cash: ty(30) })), '');
  assert.equal(capitalUseHtml(undefined), '');
});

test('phí phải thu khác không tính là đã sử dụng; tiền gửi NHNN nằm ở phần còn lại', () => {
  const rows = Array.from({ length: 30 }, () => []);
  rows[4][0] = 'Từ ngày 01/09/2026 đến ngày 30/09/2026';
  const account = (index, code, dr, cr) => { rows[index] = ['', code, dr, cr, 0, 0, dr, cr]; };
  [['1', 150, 0], ['101', 100, 0], ['11', 50, 0], ['13', 0, 0], ['2', 200, 20], ['211', 200, 0], ['212', 0, 0], ['219', 0, 20], ['2191', 0, 5], ['2192', 0, 15], ['3', 40, 0], ['31', 10, 0], ['397', 30, 0], ['4', 0, 290], ['423', 0, 290], ['6', 0, 80], ['7', 0, 0], ['8', 0, 0]]
    .forEach(([code, dr, cr], i) => account(11 + i, code, dr * 1e7, cr * 1e7));
  const end = parseBalanceSheetRows(rows).end;
  assert.equal(end.accruedAll, 30e7);
  assert.equal(end.accruedReceivables, 0);
  assert.equal(end.otherFunds, 50e7);
  const p = capitalUseParts(end);
  assert.equal(p.property, 10e7);
  assert.equal(p.used, 190e7);
  assert.equal(p.left, 150e7);
  assert.equal(p.total, 340e7);
  assert.match(capitalUseHtml(end), /Tiền mặt, gửi NHNN/);
});

test('phải thu nội bộ có dòng riêng, vẫn nằm trong đã sử dụng', () => {
  const f = figures({ internalReceivables: ty(0.02) });
  const p = capitalUseParts(f);
  assert.equal(p.internal, ty(0.02));
  assert.equal(p.property, ty(0.34));
  assert.equal(p.used, ty(45.96));
  const html = capitalUseHtml(f);
  for (const text of ['Phải thu nội bộ', '0,02 tỷ', '&lt;0,1%']) assert.ok(html.includes(text), text);
  assert.ok(html.indexOf('Phải thu nội bộ') < html.indexOf('Tài sản, vốn góp'));
  assert.match(capitalUseHtml(figures({ internalReceivables: 2_500_000 })), /2,5 triệu/);
  assert.doesNotMatch(capitalUseHtml(figures({ internalReceivables: 0 })), /Phải thu nội bộ/);
});
