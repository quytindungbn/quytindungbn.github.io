import test from 'node:test';
import assert from 'node:assert/strict';
import { parseBalanceSheetRows } from '../js/lib/balanceSheet.js';
import { capitalUseParts, capitalUseHtml } from '../js/lib/capitalUse.js';

const ty = (v) => Math.round(v * 1e9);
const figures = (over = {}) => ({ assets: ty(68.46), cash: ty(0.46), tctdDeposits: ty(21.73), grossLoans: ty(45.96), totalProvision: ty(0.36), accruedReceivables: ty(0.31), ...over });

test('cho vay đã trừ dự phòng; lãi phải thu đứng riêng, không tính vào đã sử dụng', () => {
  const p = capitalUseParts(figures());
  assert.equal(p.loans, ty(45.6));
  assert.equal(p.property, ty(0.36));
  assert.equal(p.used, ty(45.96));
  assert.equal(p.accrued, ty(0.31));
  assert.equal(p.left, ty(22.19));
  assert.equal(p.used + p.accrued + p.left, p.total);
});

test('hiển thị đúng tỷ lệ, số tiền tỷ; lãi nằm ngoài hai ngoặc', () => {
  const html = capitalUseHtml(figures());
  for (const text of ['67,1%', '32,4%', '66,6%', '31,7%', '45,60 tỷ', '45,96 tỷ', '22,19 tỷ', '68,46 tỷ đ']) assert.ok(html.includes(text), text);
  assert.doesNotMatch(html, /67,6%|46,27 tỷ/);
  // thứ tự trên thanh: tài sản (đã sử dụng) rồi mới tới lãi, hai ngoặc cách nhau đúng chỗ đoạn lãi
  assert.ok(html.indexOf('Tài sản, vốn góp') < html.indexOf('Lãi phải thu'));
  assert.ok(html.indexOf('class="is-used"') < html.indexOf('class="is-gap"'));
  assert.ok(html.indexOf('class="is-gap"') < html.indexOf('class="is-left"'));
  assert.doesNotMatch(html, /đã trừ/);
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
  const noAccrued = capitalUseHtml(figures({ accruedReceivables: 0 }));
  assert.doesNotMatch(noAccrued, /Lãi phải thu/);
  assert.match(noAccrued, /Tài sản, vốn góp/);
  assert.equal(capitalUseHtml(figures({ accruedReceivables: undefined })), '');
  assert.equal(capitalUseHtml(figures({ cash: ty(30) })), '');
  assert.equal(capitalUseHtml(undefined), '');
});
