import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { icon } from '../js/icons.js';
import { escapeHtml, formatVND } from '../js/utils.js';
import { sendDayDecision, SEND_DAY_MIN, SEND_DAY_MAX } from '../js/lib/sendDay.js';

const view = readFileSync(new URL('../js/views/admin/zaloOA.js', import.meta.url), 'utf8');
const css = readFileSync(new URL('../css/styles.css', import.meta.url), 'utf8');
const slice = (from, to) => view.slice(view.indexOf(from), view.indexOf(to));

const S = { customerAreaText: (c) => `Xóm ${c.xom}, thôn Bình Nguyên` };
const rcvChipsHtml = () => '<div class="oa-rcv is-mini"></div>';
const rowSrc = slice('function intervalSelectHtml', 'function bindAutoRowHandlers');
const { autoSendRowHtml } = new Function('S', 'escapeHtml', 'formatVND', 'icon', 'rcvChipsHtml', `${rowSrc}\nreturn { autoSendRowHtml };`)(S, escapeHtml, formatVND, icon, rcvChipsHtml);

const customer = { id: 'c2', name: 'Nguyễn Thanh Sơn', xom: '10' };
const contract = { id: 'k466', code: '466/26', balance: 6e6 };
const customRow = (customDay) => autoSendRowHtml('lai_hang_thang_custom_day', { id: 'r2', customDay, intervalMonths: 1 }, customer, contract);
const autoRow = autoSendRowHtml('lai_hang_thang_auto', { id: 'r1', customDay: null, intervalMonths: 2 }, customer, contract);

test('sendDayDecision: ngày 1-30 hợp lệ thì lưu', () => {
  assert.deepEqual([SEND_DAY_MIN, SEND_DAY_MAX], [1, 30]);
  assert.deepEqual(sendDayDecision('15', '10'), { action: 'save', day: 15 });
  assert.deepEqual(sendDayDecision(' 1 ', '10'), { action: 'save', day: 1 });
  assert.deepEqual(sendDayDecision('30', '10'), { action: 'save', day: 30 });
  assert.deepEqual(sendDayDecision(12, ''), { action: 'save', day: 12 });
});

test('sendDayDecision: ngày không đổi thì không lưu lại', () => {
  assert.deepEqual(sendDayDecision('10', '10'), { action: 'same', day: 10 });
  assert.deepEqual(sendDayDecision('010', '10'), { action: 'same', day: 10 });
});

test('sendDayDecision: trống, ngoài 1-30, số lẻ hay chữ thì trả về ngày cũ', () => {
  for (const bad of ['', '   ', null, undefined, '0', '31', '45', '-3', '1.5', 'abc', '1e1x']) {
    assert.deepEqual(sendDayDecision(bad, '10'), { action: 'revert' }, `giá trị ${JSON.stringify(bad)}`);
  }
});

test('hàng Gửi theo ngày cụ thể có ô Ngày sửa trực tiếp, không còn chữ "· Ngày N" nhỏ', () => {
  const html = customRow(10);
  assert.match(html, /<label class="oa-dayedit"[^>]*><span>Ngày<\/span><input type="number" inputmode="numeric" min="1" max="30" value="10" data-day="r2" data-saved="10"/);
  assert.match(html, /aria-label="Ngày gửi hàng tháng của hợp đồng 466\/26"/);
  assert.ok(!/· Ngày \d/.test(html), 'chữ ngày cũ không còn');
  assert.match(html, /Nguyễn Thanh Sơn · 466\/26/);
});

test('ô Ngày và ô định kỳ nằm chung một cụm để xuống dòng cùng nhau trên điện thoại', () => {
  const html = customRow(10);
  const group = /<span class="oa-ctl"[^>]*>([\s\S]*?)<\/span>\s*<\/div>\s*<div class="row-sub"/.exec(html);
  assert.ok(group, 'có cụm oa-ctl');
  assert.ok(group[1].includes('oa-dayedit') && group[1].includes('data-interval="r2"'));
  assert.match(html, /class="row-title" style="[^"]*flex-wrap:wrap/);
});

test('chưa có ngày thì ô để trống, hàng báo lãi tự động hàng tháng không có ô Ngày', () => {
  assert.match(customRow(null), /value="" data-day="r2" data-saved=""/);
  assert.ok(!autoRow.includes('data-day') && !autoRow.includes('oa-dayedit'));
  assert.ok(autoRow.includes('data-interval="r1"'));
});

test('bấm vào hàng luôn mở chi tiết hợp đồng, riêng ô Ngày / định kỳ / xóa không mở', () => {
  const bind = slice('function bindAutoRowHandlers', 'function openAutoSendListModal');
  const rowClick = bind.slice(bind.indexOf("row.addEventListener('click'"), bind.indexOf("listEl.querySelectorAll('[data-day]')"));
  assert.ok(rowClick.length > 40, 'có xử lý bấm hàng');
  for (const skip of ['[data-remove]', '[data-interval]', '[data-view-contract]', '.oa-dayedit']) assert.ok(rowClick.includes(skip), `bỏ qua ${skip}`);
  assert.match(rowClick, /openContractView\(row\.dataset\.customer, S\.getContract\(row\.dataset\.contract\), \{ readOnly: true \}\)/);
  assert.ok(!/customDay|openEditCustomDayModal/.test(rowClick), 'bấm hàng không còn mở hộp sửa ngày');
  assert.ok(!view.includes('openEditCustomDayModal'), 'hộp sửa ngày cũ đã bỏ');
});

test('ô Ngày lưu bằng hàm cập nhật gửi tự động, Enter lưu, Esc hoàn tác, lỗi thì trả ngày cũ', () => {
  const bind = slice('function bindAutoRowHandlers', 'function openAutoSendListModal');
  assert.match(bind, /S\.updateZaloAutoSendSettings\(input\.dataset\.day, \{ customDay: day \}\)/);
  assert.match(bind, /e\.key === 'Enter'[\s\S]*input\.blur\(\)/);
  assert.match(bind, /e\.key === 'Escape'[\s\S]*input\.value = input\.dataset\.saved/);
  assert.match(bind, /catch \(err\)[\s\S]*input\.value = input\.dataset\.saved;[\s\S]*input\.disabled = false/);
  assert.match(bind, /sendDayDecision\(input\.value, input\.dataset\.saved\)/);
});

test('kiểu ô Ngày nổi bật: viền vàng, nền kem, vòng sáng khi nhập', () => {
  assert.match(css, /\.oa-dayedit \{[^}]*border: 1\.5px solid #c9a94f[^}]*background: #fffaf0/);
  assert.match(css, /\.oa-dayedit:focus-within \{[^}]*box-shadow: 0 0 0 3px/);
  assert.match(css, /\.oa-dayedit input \{[^}]*width: 42px[^}]*font: 800 14px/);
});
