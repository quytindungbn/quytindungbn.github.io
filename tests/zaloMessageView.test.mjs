// Xem lại nội dung tin Zalo đã gửi trong Quản lý OA › Lịch sử gửi (docs mục 10.152).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { createSim, canStrip } from './helpers/reminderSim.mjs';
import { createAccountSim } from './helpers/accountSim.mjs';
import { zaloMoneyText, zaloMessageCard } from '../js/lib/zaloMessageView.js';

const skip = canStrip ? false : 'Cần Node 22.13 trở lên (module.stripTypeScriptTypes)';
const read = (rel) => readFileSync(new URL(rel, import.meta.url), 'utf8');

const QUA_HAN = {
  TEN_KHACH_HANG: 'LÊ QUANG NINH', SO_HDTD: '456/26 (khế ước số 1045/26)', NGAY_DAO_HAN: '25/11/2026', SO_NGAY: '12 ngày', SO_DU: '80000000', GOC_PHAI_TRA: '80000000',
  KY_TINH_LAI: '12/10/2026 – 07/12/2026 (56 ngày): 44 ngày × 10.34% + 12 ngày × 15.51%', LAI_TRONG_HAN: '997000', LAI_QUA_HAN: '408000', LAI_PHAI_TRA: '1405000',
  SO_TIEN_CHUYEN_KHOAN: '81405000', NOI_DUNG_CHUYEN_KHOAN: 'TAT TOAN HDTD 456/26 LE QUANG NINH',
};

test('tiền hiện có dấu chấm ngăn nghìn và chữ "đ"; trống thì bỏ; chữ số 0 đầu bị bỏ', () => {
  assert.equal(zaloMoneyText('81405000'), '81.405.000 đ');
  assert.equal(zaloMoneyText(997000), '997.000 đ');
  assert.equal(zaloMoneyText('0'), '0 đ');
  assert.equal(zaloMoneyText('0081000'), '81.000 đ');
  assert.equal(zaloMoneyText('1234567890'), '1.234.567.890 đ');
  assert.equal(zaloMoneyText(''), '');
  assert.equal(zaloMoneyText(null), '');
});

test('tin Quá hạn: các dòng đúng thứ tự mẫu, tiền có định dạng, kèm khách hàng, hợp đồng và khung chuyển khoản', () => {
  const card = zaloMessageCard('qua_han', QUA_HAN);
  assert.deepEqual(card.rows.map((r) => [r.label, r.value]), [
    ['Ngày đến hạn', '25/11/2026'], ['Số ngày quá hạn', '12 ngày'], ['Số dư nợ gốc', '80.000.000 đ'], ['Gốc phải trả', '80.000.000 đ'],
    ['Kỳ tính lãi', '12/10/2026 – 07/12/2026 (56 ngày): 44 ngày × 10.34% + 12 ngày × 15.51%'], ['Lãi trong hạn', '997.000 đ'], ['Lãi quá hạn', '408.000 đ'], ['Tổng cần thanh toán', '81.405.000 đ'],
  ]);
  assert.deepEqual([card.name, card.contract], ['LÊ QUANG NINH', '456/26 (khế ước số 1045/26)']);
  assert.deepEqual(card.pay, { amount: '81.405.000 đ', content: 'TAT TOAN HDTD 456/26 LE QUANG NINH' });
});

test('tin Báo lãi và Gần đến hạn có bộ dòng riêng; mẫu cũ (den_han) và loại lạ dùng bộ dòng chung; ô trống thì bỏ dòng', () => {
  const lai = zaloMessageCard('lai_hang_thang', { ...QUA_HAN, LAI_SUAT: '10.34%/năm' });
  assert.deepEqual(lai.rows.map((r) => r.label), ['Số dư nợ gốc', 'Lãi suất', 'Kỳ tính lãi', 'Lãi phải trả']);
  const gan = zaloMessageCard('gan_den_han', QUA_HAN);
  assert.deepEqual(gan.rows.map((r) => r.label), ['Ngày đến hạn', 'Thời gian còn lại', 'Số dư nợ gốc', 'Gốc phải trả', 'Kỳ tính lãi', 'Số tiền lãi', 'Tổng cần thanh toán']);
  const cu = zaloMessageCard('den_han', QUA_HAN);
  assert.deepEqual(cu.rows.map((r) => r.label), ['Ngày đến hạn', 'Số dư nợ gốc', 'Gốc phải trả', 'Lãi tạm tính', 'Tổng cần thanh toán']);
  assert.deepEqual(zaloMessageCard('khac', QUA_HAN).rows.map((r) => r.label), cu.rows.map((r) => r.label));
  assert.deepEqual(zaloMessageCard('lai_hang_thang', { ...QUA_HAN, LAI_SUAT: '' }).rows.map((r) => r.label), ['Số dư nợ gốc', 'Kỳ tính lãi', 'Lãi phải trả']);
  assert.equal(zaloMessageCard('lai_hang_thang', { TEN_KHACH_HANG: 'A', SO_HDTD: '1/26' }).pay, null, 'không có số tiền chuyển khoản thì không có khung thanh toán');
});

test('không có dữ liệu hoặc dữ liệu sai kiểu thì không dựng được tin (hiện thông báo chưa lưu nội dung)', () => {
  for (const bad of [null, undefined, 'abc', 12, [], [1, 2]]) assert.equal(zaloMessageCard('qua_han', bad), null, String(bad));
});

test('web: dòng lịch sử mở cửa sổ nội dung tin (có nút Xem hợp đồng); trạng thái đọc cột template_data; SQL thêm cột', () => {
  const view = read('../js/views/admin/zaloOA.js');
  assert.ok(view.includes('data-log="${escapeHtml(String(it.id))}"'));
  assert.ok(view.includes('function openLogMessage(it)') && view.includes("title: 'Nội dung tin đã gửi'"));
  assert.ok(view.includes('openLogMessage(it)') && view.includes('data-zm-open'));
  assert.ok(view.includes("icon('chevronRight', 'icon-sm')"), 'dòng có mũi tên báo bấm được');
  assert.ok(view.includes('Tin này gửi trước khi hệ thống lưu nội dung') && view.includes('chưa có mẫu tin Zalo'));
  assert.ok(read('../js/state.js').includes('templateData: row.template_data && typeof row.template_data'));
  const file = readdirSync(new URL('../supabase/migrations/', import.meta.url)).find((f) => /zalo_send_log_template_data/.test(f));
  assert.ok(file, 'thiếu tệp migration zalo_send_log_template_data');
  assert.match(read(`../supabase/migrations/${file}`), /alter table (public\.)?zalo_send_log add column if not exists template_data jsonb/);
});

const missing = (column) => `Could not find the '${column}' column of 'zalo_send_log' in the schema cache`;
const onlyLogInsert = (name, op) => name === 'zalo_send_log' && op === 'insert';

async function newSim(t) {
  const sim = await createSim();
  t.after(() => sim.teardown());
  return sim;
}

test('gửi tự động: mỗi dòng nhật ký lưu đúng các ô dữ liệu đã gửi cho Zalo (cả người vay và người cùng vay)', { skip }, async (t) => {
  const sim = await newSim(t);
  sim.addDue(1, { due_date: '2026-10-15' });
  const out = await sim.invoke();
  assert.equal(out.status, 200);
  const rows = sim.tables.zalo_send_log.filter((r) => r.contract_id === 'k1');
  assert.equal(rows.length, 1);
  assert.deepEqual(rows[0].template_data, sim.zalo.calls[0].data);
  assert.equal(rows[0].template_data.SO_TIEN_CHUYEN_KHOAN, sim.zalo.calls[0].data.SO_TIEN_CHUYEN_KHOAN);
  assert.ok(rows[0].template_data.TEN_KHACH_HANG && rows[0].template_data.NOI_DUNG_CHUYEN_KHOAN);
});

test('gửi tự động: tin gửi lỗi vẫn lưu nội dung định gửi; dòng ghi chú "chưa chọn mẫu" thì không có nội dung', { skip }, async (t) => {
  const sim = await newSim(t);
  sim.zalo.respond = () => ({ error: -124, message: 'Template data invalid' });
  sim.addDue(1, { due_date: '2026-10-15' });
  await sim.invoke();
  const failed = sim.tables.zalo_send_log.find((r) => r.contract_id === 'k1');
  assert.equal(failed.status, 'error');
  assert.deepEqual(sim.zalo.calls.map((c) => c.data.SO_DU), ['50.000.000', '50000000'], 'Zalo từ chối: thử thêm một lần với số dư gốc chữ số thuần');
  assert.deepEqual(failed.template_data, sim.zalo.calls[sim.zalo.calls.length - 1].data, 'nhật ký lưu nội dung của lần gửi cuối');

  const none = await newSim(t);
  none.tables.orgs[0].zalo_template_due_id = null;
  none.addDue(2, { due_date: '2026-10-15' });
  await none.invoke();
  const note = none.tables.zalo_send_log.find((r) => r.contract_id === 'k2');
  assert.deepEqual([note.status, note.template_id, note.template_data], ['error', null, undefined]);
});

test('gửi tự động: chưa chạy SQL (thiếu cột template_data, hoặc thiếu cả cột người nhận) vẫn ghi được dòng nhật ký, chỉ không có nội dung', { skip }, async (t) => {
  for (const order of ['template trước', 'người nhận trước']) {
    const sim = await newSim(t);
    sim.failure = (name, op, q) => {
      if (!onlyLogInsert(name, op)) return null;
      const row = q.payload || {};
      const keys = order === 'template trước' ? ['template_data', 'recipient_who'] : ['recipient_who', 'template_data'];
      const hit = keys.find((k) => k in row);
      return hit ? missing(hit) : null;
    };
    sim.addDue(1, { due_date: '2026-10-15' });
    await sim.invoke();
    const rows = sim.tables.zalo_send_log.filter((r) => r.contract_id === 'k1');
    assert.equal(rows.length, 1, order);
    assert.equal(rows[0].status, 'success', order);
    assert.ok(!('template_data' in rows[0]) && !('recipient_who' in rows[0]), order);
  }
});

async function manualSim(t, orgPatch = {}) {
  const sim = await createAccountSim({ env: { ZALO_APP_ID: 'app', ZALO_SECRET_KEY: 'sec' } });
  const realFetch = globalThis.fetch;
  const calls = [];
  globalThis.fetch = async (url, init = {}) => {
    if (String(url).startsWith('https://business.openapi.zalo.me/message/template')) {
      const body = JSON.parse(init.body);
      calls.push({ templateId: body.template_id, data: body.template_data, phone: body.phone });
      return { ok: true, json: async () => ({ error: 0, message: 'Success' }) };
    }
    throw new Error(`fetch chưa được giả lập: ${url}`);
  };
  t.after(() => { globalThis.fetch = realFetch; sim.teardown(); });
  Object.assign(sim.tables.orgs[0], { zalo_template_interest_id: 'T_LAI', zalo_template_due_id: 'T_HAN', zalo_near_due_days: 15, ...orgPatch });
  sim.tables.zalo_oa_tokens = [{ id: 'default', access_token: 'AT', refresh_token: 'RT', updated_at: new Date().toISOString() }];
  sim.addCustomer({ id: 'c1', name: 'Nguyễn Văn A', phone: '0910000001' });
  sim.tables.zalo_customers.push({ customer_id: 'c1' });
  const day = (n) => { const d = new Date(); d.setDate(d.getDate() + n); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
  sim.addContract({ id: 'k1', code: '243/26', customer_id: 'c1', disbursed_date: day(-120), interest_paid_until: day(-30), due_date: day(400) });
  return { sim, calls };
}

test('gửi tay: dòng nhật ký lưu đúng các ô dữ liệu đã gửi; chưa chạy SQL (thiếu cột) vẫn ghi được dòng nhật ký', { skip }, async (t) => {
  const { sim, calls } = await manualSim(t);
  const res = await sim.call({ type: 'send-zalo-manual', contractId: 'k1' });
  assert.equal(res.body.ok, true, JSON.stringify(res.body));
  const row = sim.tables.zalo_send_log.find((r) => r.contract_id === 'k1');
  assert.deepEqual(row.template_data, calls[0].data);
  assert.equal(row.triggered_by, 'manual');

  const legacy = await manualSim(t);
  legacy.sim.failure = (name, op, q) => (onlyLogInsert(name, op) && q.payload && 'template_data' in q.payload ? missing('template_data') : null);
  const res2 = await legacy.sim.call({ type: 'send-zalo-manual', contractId: 'k1' });
  assert.equal(res2.body.ok, true, JSON.stringify(res2.body));
  const row2 = legacy.sim.tables.zalo_send_log.find((r) => r.contract_id === 'k1');
  assert.ok(row2 && row2.status === 'success' && !('template_data' in row2));
});

test('trang Lịch sử OA: số dư nợ gốc gửi sẵn có dấu chấm (3.000.000) hay chữ số thuần (3000000) đều hiện "3.000.000 đ"', () => {
  for (const value of ['3.000.000', '3000000']) {
    const card = zaloMessageCard('lai_hang_thang', { TEN_KHACH_HANG: 'NGUYỄN NGA', SO_HDTD: '77/26', SO_DU: value, LAI_SUAT: '10.83% → 10.95%/năm', KY_TINH_LAI: '12/02/26 – 09/12/26 (300 ngày)', LAI_PHAI_TRA: '268000', SO_TIEN_CHUYEN_KHOAN: '268000' });
    assert.deepEqual(card.rows.map((r) => [r.label, r.value]), [['Số dư nợ gốc', '3.000.000 đ'], ['Lãi suất', '10.83% → 10.95%/năm'], ['Kỳ tính lãi', '12/02/26 – 09/12/26 (300 ngày)'], ['Lãi phải trả', '268.000 đ']], value);
  }
});
