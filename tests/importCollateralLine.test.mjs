// Nhập file: danh sách "Hợp đồng mới" nói rõ tài sản bảo đảm (có hay không, loại gì, giá trị bao nhiêu) — docs mục 10.184.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createAccountSim, canStrip } from './helpers/accountSim.mjs';
import { COLLATERAL_NAMES, describeCollateral } from '../js/lib/collateral.js';

const skip = canStrip ? false : 'Cần Node 22.13 trở lên (module.stripTypeScriptTypes)';
const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const fileRow = (over = {}) => ({
  cccd: '051083012006', name: 'Huỳnh Tấn Anh', address: 'Xóm 1, Thôn 1', phone: '0912345678', code: '553/26', disbursedDate: '2026-12-14', dueDate: '2028-12-14',
  interestPaidUntil: '2026-12-14', principal: 120e6, balance: 120e6, interestRate: 10.95, ...over,
});
const ROWS = [
  fileRow({ collateralType: '06', collateralValue: 120e6 }),
  fileRow({ cccd: '051083012007', code: '554/26' }),
  fileRow({ cccd: '051083012008', code: '555/26', collateralType: '03', collateralValue: 50e6 }),
];

async function newSim(t) {
  const sim = await createAccountSim();
  t.after(() => sim.teardown());
  return sim;
}

test('hàm nhập file báo tài sản của từng hợp đồng mới (xem trước và khi nhập thật)', { skip }, async (t) => {
  const sim = await newSim(t);
  const byCode = (body, code) => body.details.newContracts.find((c) => c.code === code);
  const check = (body) => {
    assert.equal(body.details.newContracts.length, 3);
    assert.deepEqual([byCode(body, '553/26')].map(({ hasCollateral, collateralType, collateralValue }) => ({ hasCollateral, collateralType, collateralValue })),
      [{ hasCollateral: true, collateralType: '06', collateralValue: 120e6 }]);
    const none = byCode(body, '554/26');
    assert.equal(none.hasCollateral, false);
    assert.equal(none.collateralType, null);
    assert.equal(none.collateralValue, 0);
    const odd = byCode(body, '555/26');
    assert.equal(odd.hasCollateral, false, 'loại 03 hệ thống không nhận');
    assert.equal(odd.collateralType, '03');
    assert.equal(odd.collateralValue, 50e6);
  };
  const preview = await sim.call({ type: 'import-preview', rows: ROWS, fullSync: false });
  assert.equal(preview.status, 200, JSON.stringify(preview.body));
  check(preview.body);
  const done = await sim.call({ type: 'import', rows: ROWS, fullSync: false, fileName: 'file.xlsx' });
  assert.equal(done.status, 200, JSON.stringify(done.body));
  check(done.body);
  assert.equal(sim.tables.contracts.find((c) => c.code === '553/26').collateral_value, 120e6, 'dữ liệu lưu vào hợp đồng không đổi');
});

test('describeCollateral: có, không, loại lạ, lịch sử cũ', () => {
  assert.deepEqual(describeCollateral({ hasCollateral: true, collateralType: '06', collateralValue: 120e6 }), { has: true, name: 'Sổ tiết kiệm', value: 120e6 });
  assert.deepEqual(describeCollateral({ hasCollateral: false, collateralType: null, collateralValue: 0 }), { has: false });
  assert.deepEqual(describeCollateral({ hasCollateral: false, collateralType: 'KCDB', collateralValue: 0 }), { has: false }, 'KCDB trong file là không có bảo đảm');
  assert.deepEqual(describeCollateral({ hasCollateral: false, collateralType: '03', collateralValue: 50e6 }), { has: false });
  assert.equal(describeCollateral({ code: '1/26', balance: 5 }), null, 'lịch sử nhập cũ chưa lưu thì không hiện gì');
  assert.equal(describeCollateral(null), null);
  const names = (src) => JSON.stringify([...src.matchAll(/'(\d\d)': '([^']+)'/g)].map((m) => [m[1], m[2]]));
  const expected = names(read('js/lib/collateral.js').slice(0, read('js/lib/collateral.js').indexOf('// Tài sản bảo đảm')));
  assert.equal(JSON.stringify(Object.entries(COLLATERAL_NAMES)), expected);
  for (const view of ['js/views/admin/overview.js', 'js/views/admin/customers.js']) {
    const src = read(view);
    assert.equal(names(src.slice(src.indexOf('const COLLATERAL_NAMES'), src.indexOf('});', src.indexOf('const COLLATERAL_NAMES')))), expected, `${view} dùng cùng tên loại tài sản`);
  }
});

test('màn nhập file: dòng tài sản ngắn gọn dưới "Dư nợ … · đến hạn …" của hợp đồng mới', () => {
  const view = read('js/views/admin/importReview.js');
  const src = view.slice(view.indexOf('const PAGE = 50;'), view.indexOf('export function bindImportDetails')).replace('export function importDetailsHtml', 'function importDetailsHtml');
  const names = ['icon', 'escapeHtml', 'formatVND', 'formatDate', 'describeCollateral'];
  const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const html = new Function(...names, `${src}\nreturn importDetailsHtml;`)(() => '', esc, (n) => `${n} đ`, (d) => String(d), describeCollateral);
  const row = (over) => html({ newContracts: [{ code: '553/26', name: 'Huỳnh Tấn Anh', cccd: '051083012006', balance: 120e6, dueDate: '2028-12-14', ...over }] });
  const has = row({ hasCollateral: true, collateralType: '06', collateralValue: 120e6 });
  assert.match(has, /Dư nợ 120000000 đ · đến hạn 2028-12-14/);
  assert.match(has, /Tài sản: <b>Sổ tiết kiệm<\/b> · 120000000 đ/);
  assert.match(row({ hasCollateral: true, collateralType: '04', collateralValue: 0 }), /Tài sản: <b>Xe ô tô chính chủ<\/b> · chưa ghi giá trị/);
  const none = row({ hasCollateral: false, collateralType: null, collateralValue: 0 });
  assert.match(none, /Tài sản: <b>Không có<\/b><\/div>/);
  for (const type of ['KCDB', '03', '']) {
    const other = row({ hasCollateral: false, collateralType: type, collateralValue: type ? 50e6 : 0 });
    assert.match(other, /Tài sản: <b>Không có<\/b><\/div>/, `loại "${type}" không được nhận thì chỉ ghi Không có`);
    assert.doesNotMatch(other, /file ghi|chưa hợp lệ|không tính/);
  }
  assert.doesNotMatch(row({}), /Tài sản/, 'lịch sử nhập cũ (chưa lưu tài sản) không hiện dòng này');
  assert.match(row({ hasCollateral: true, collateralType: '99', collateralValue: 1 }), /Tài sản: <b>Loại 99<\/b>/);
});
