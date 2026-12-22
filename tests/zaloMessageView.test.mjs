// Xem lại nội dung tin Zalo đã gửi trong Quản lý OA › Lịch sử gửi (docs mục 10.152).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { createSim, canStrip } from './helpers/reminderSim.mjs';
import { createAccountSim } from './helpers/accountSim.mjs';
import { zaloMoneyText, zaloNumberText, zaloMessageCard, ZALO_BANK, zaloAmountQuery, zaloDataHasAmount } from '../js/lib/zaloMessageView.js';
import { zaloTemplateCardHtml } from '../js/lib/zaloMessageHtml.js';
import { buildVietQrPayload } from '../js/lib/vietQrLocal.js';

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
  assert.equal(sim.zalo.calls.length, 1, 'mẫu Quá hạn / Đến hạn giữ chữ số thuần như trước: không thử dấu chấm');
  assert.deepEqual(failed.template_data, sim.zalo.calls[0].data);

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

const T = {
  TEN_KHACH_HANG: 'NGUYỄN THANH SƠN', SO_HDTD: '466/26 (khế ước số 1045/26)', NGAY_DAO_HAN: '10/12/2026', SO_NGAY: '0 ngày', SO_DU: '100000000', GOC_PHAI_TRA: '2000000',
  KY_TINH_LAI: '26/10/2026 – 10/12/2026 (45 ngày)', LAI_PHAI_TRA: '1350000', LAI_TRONG_HAN: '1228000', LAI_QUA_HAN: '122000', SO_TIEN_CHUYEN_KHOAN: '3350000',
  NOI_DUNG_CHUYEN_KHOAN: 'TRA GOC VA LAI HDTD 466 26 NGUYEN THANH SON', LAI_SUAT: '10.95%/năm',
};
const flat = (parts) => parts.map((p) => (p.v !== undefined ? p.v : p.t)).join('');
const lines = (tpl) => [tpl.title, flat(tpl.intro), ...tpl.rows.map((r) => `${r.label} ${r.value}`), flat(tpl.outro), tpl.buttons.join(' | ')];
const cardHtml = (kind, data = T) => zaloTemplateCardHtml(zaloMessageCard(kind, data).tpl);

test('Lịch sử OA: mẫu Báo lãi hiện đúng chữ cố định, thứ tự dòng và dấu câu như mẫu Zalo đã duyệt', () => {
  const tpl = zaloMessageCard('lai_hang_thang', T).tpl;
  assert.deepEqual(lines(tpl), [
    'QTDND Bình Nguyên thông báo:',
    'Kính gửi Quý khách NGUYỄN THANH SƠN, xin thông báo lãi vay của hợp đồng tín dụng số 466/26 (khế ước số 1045/26) như sau:',
    'Số dư nợ gốc: 100.000.000 đ', 'Lãi suất: 10.95%/năm', 'Kỳ tính lãi: 26/10/2026 – 10/12/2026 (45 ngày)', 'Lãi phải trả: 1.350.000 đ',
    'Quý khách vui lòng thanh toán lãi đúng hạn. Nếu đã thanh toán, xin Quý khách bỏ qua thông báo này.',
    'Thanh toán ngay | Liên hệ',
  ]);
  assert.deepEqual(tpl.intro.filter((p) => p.v !== undefined).map((p) => p.v), ['NGUYỄN THANH SƠN', '466/26 (khế ước số 1045/26)'], 'tên khách và số hợp đồng in đậm');
});

test('Lịch sử OA: mẫu Gần đến hạn hiện đúng chữ cố định; tiền kết thúc bằng "đ." và ngày đến hạn in đậm trong lời nhắc', () => {
  const tpl = zaloMessageCard('gan_den_han', T).tpl;
  assert.deepEqual(lines(tpl), [
    'QTDND Bình Nguyên thông báo:',
    'Kính gửi Quý khách NGUYỄN THANH SƠN, Hợp đồng tín dụng số 466/26 (khế ước số 1045/26) của Quý khách sắp đến hạn:',
    'Ngày đến hạn: 10/12/2026', 'Thời gian còn lại: 0 ngày', 'Số dư nợ gốc: 100.000.000 đ.', 'Gốc phải trả: 2.000.000 đ.', 'Kỳ tính lãi: 26/10/2026 – 10/12/2026 (45 ngày)',
    'Số tiền lãi: 1.350.000 đ.', 'Tổng cần thanh toán: 3.350.000 đ.',
    'Quý khách vui lòng thanh toán gốc và lãi trước ngày 10/12/2026 để hợp đồng không bị chuyển sang nợ quá hạn và không phát sinh lãi quá hạn. Nếu đã thanh toán, xin bỏ qua thông báo này.',
    'Thanh toán ngay | Liên hệ OA',
  ]);
  assert.ok(tpl.outro.some((p) => p.v === '10/12/2026'));
});

test('Lịch sử OA: mẫu Quá hạn hiện đúng chữ cố định; "Dư nợ gốc" kết thúc "đ", các dòng tiền còn lại "đ."', () => {
  const tpl = zaloMessageCard('qua_han', T).tpl;
  assert.deepEqual(lines(tpl), [
    'QTDND Bình Nguyên thông báo:',
    'Kính gửi Quý khách NGUYỄN THANH SƠN, Hợp đồng tín dụng số 466/26 (khế ước số 1045/26) hiện ĐÃ QUÁ HẠN thanh toán:',
    'Ngày đến hạn: 10/12/2026', 'Số ngày quá hạn: 0 ngày', 'Dư nợ gốc: 100.000.000 đ', 'Gốc phải trả: 2.000.000 đ.', 'Kỳ tính lãi: 26/10/2026 – 10/12/2026 (45 ngày)',
    'Lãi trong hạn: 1.228.000 đ.', 'Lãi quá hạn: 122.000 đ.', 'Tổng cần thanh toán: 3.350.000 đ.',
    'Khoản vay đã chuyển sang NỢ QUÁ HẠN. Quý khách phải chịu lãi suất quá hạn (bằng 150% lãi suất trong hạn), các khoản phí phạt phát sinh và các biện pháp xử lý theo hợp đồng, điều lệ của Quỹ và quy định của pháp luật. Yêu cầu Quý khách thanh toán NGAY số tiền trên, hoặc liên hệ Quỹ trong hôm nay để được hướng dẫn.',
    'Thanh toán ngay | Liên hệ',
  ]);
});

test('thẻ mẫu: Báo lãi có khung chuyển khoản kèm mã QR (số tiền không "đ"); Gần đến hạn và Quá hạn có khung một dòng (số tiền "đ") và biểu tượng phiếu, không QR', () => {
  const lai = cardHtml('lai_hang_thang');
  assert.ok(lai.includes('zt-box is-qr') && lai.includes('class="zt-qr"') && lai.includes('<svg'));
  assert.ok(lai.includes('<strong>3.350.000</strong>') && !lai.includes('3.350.000đ'));
  for (const text of ['Số tiền chuyển khoản (VNĐ)', 'Ngân hàng Hợp tác xã Việt Nam (COOPBANK)', 'QUỸ TÍN DỤNG NHÂN DÂN BÌNH NGUYÊN', '5200000000825012']) assert.ok(lai.includes(text), text);
  for (const kind of ['gan_den_han', 'qua_han']) {
    const html = cardHtml(kind);
    assert.ok(!html.includes('zt-qr') && !html.includes('is-qr'), `${kind}: không có mã QR`);
    assert.ok(html.includes('<strong>3.350.000đ</strong>') && html.includes('zt-ticket'), kind);
    assert.ok(html.includes('Tài khoản: 5200000000825012 - QUỸ TÍN DỤNG NHÂN DÂN BÌNH NGUYÊN') && html.includes('Số tiền chuyển khoản (VNĐ)'), kind);
  }
  assert.ok(cardHtml('gan_den_han').includes('>Liên hệ OA<') && cardHtml('qua_han').includes('>Liên hệ<') && !cardHtml('qua_han').includes('Liên hệ OA'));
  assert.equal((cardHtml('qua_han').match(/zt-btn/g) || []).length, 3, 'hai nút: Thanh toán ngay (chính) và Liên hệ');
});

test('thẻ mẫu: mã QR dựng cùng ngân hàng, số tài khoản, số tiền và nội dung chuyển khoản của tin', () => {
  const qr = zaloMessageCard('lai_hang_thang', T).tpl.box.qr;
  assert.deepEqual(qr, { bin: '970446', accountNo: '5200000000825012', amount: 3350000, content: T.NOI_DUNG_CHUYEN_KHOAN });
  const payload = buildVietQrPayload(qr);
  for (const part of ['970446', '5200000000825012', '3350000', 'TRA GOC VA LAI HDTD 466 26 NGUYEN THANH SON']) assert.ok(payload.includes(part), part);
  assert.deepEqual([ZALO_BANK.name, ZALO_BANK.account, ZALO_BANK.holder], ['Ngân hàng Hợp tác xã Việt Nam (COOPBANK)', '5200000000825012', 'QUỸ TÍN DỤNG NHÂN DÂN BÌNH NGUYÊN']);
  assert.equal(zaloMessageCard('qua_han', T).tpl.box.qr, null);
});

test('thẻ mẫu: ký tự lạ trong tên khách bị escape; thiếu số tiền chuyển khoản thì bỏ khung; ô trống thì bỏ dòng; thiếu tên thì ghi "—"', () => {
  const evil = cardHtml('lai_hang_thang', { ...T, TEN_KHACH_HANG: '<img src=x onerror=alert(1)>', KY_TINH_LAI: '"><b>' });
  assert.ok(evil.includes('&lt;img src=x') && !evil.includes('<img src=x') && !evil.includes('"><b>'));
  const none = cardHtml('qua_han', { ...T, SO_TIEN_CHUYEN_KHOAN: '', LAI_QUA_HAN: '' });
  assert.ok(!none.includes('zt-box') && !none.includes('Lãi quá hạn') && none.includes('Thanh toán ngay'));
  assert.ok(cardHtml('gan_den_han', { ...T, TEN_KHACH_HANG: '' }).includes('<b>—</b>'));
});

test('thẻ mẫu: số tiền kiểu "3.000.000" hay "3000000" đều ra "3.000.000"; mẫu cũ (Đến hạn) và loại lạ không có thẻ mẫu, giữ thẻ chung', () => {
  assert.equal(zaloNumberText('3000000'), '3.000.000');
  assert.equal(zaloNumberText('3.000.000'), '3.000.000');
  assert.equal(zaloNumberText(''), '');
  for (const value of ['3000000', '3.000.000']) assert.equal(zaloMessageCard('lai_hang_thang', { ...T, SO_DU: value }).tpl.rows[0].value, '3.000.000 đ');
  assert.equal(zaloMessageCard('den_han', T).tpl, null);
  assert.equal(zaloMessageCard('khac', T).tpl, null);
  assert.ok(zaloMessageCard('den_han', T).rows.length > 0, 'thẻ chung vẫn có dòng');
});

test('web: cửa sổ nội dung tin dùng thẻ mẫu khi có (kèm nội dung chuyển khoản), còn lại dùng thẻ chung; ảnh đầu mẫu và CSS có đủ', () => {
  const view = read('../js/views/admin/zaloOA.js');
  assert.ok(view.includes("import { zaloTemplateCardHtml } from '../../lib/zaloMessageHtml.js'"));
  assert.ok(view.includes('if (card.tpl) return `<div class="zm-phone is-tpl">${zaloTemplateCardHtml(card.tpl)}</div>'));
  assert.ok(view.includes('Nội dung chuyển khoản: <b>${escapeHtml(card.pay.content)}</b>'));
  assert.ok(view.includes('class="zm-card"'), 'thẻ chung cho tin cũ vẫn còn');
  const logo = readFileSync(new URL('../icons/logo-zns-header.png', import.meta.url));
  assert.deepEqual([...logo.subarray(0, 4)], [0x89, 0x50, 0x4e, 0x47], 'ảnh đầu mẫu là PNG');
  assert.ok(read('../js/lib/zaloMessageHtml.js').includes("logoSrc = 'icons/logo-zns-header.png'"));
  const css = read('../css/styles.css');
  for (const rule of ['.zt {', '.zt-row {', '.zt-box {', '.zt-qr {', '.zt-btn.is-main {', '.zt-logo {', '.zm-phone.is-tpl {', '.modal-sheet.sheet-zm {']) assert.ok(css.includes(rule), rule);
});

test('tìm theo số tiền trong Lịch sử gửi: gõ số tiền kiểu nào cũng nhận, so khớp đúng số ở mọi ô tiền của tin đã gửi (docs 10.197)', () => {
  for (const q of ['1.350.000', '1,350,000', '1350000', '1 350 000', '1.350.000 đ', '1.350.000đ', '1350000 VNĐ', ' 1.350.000 ']) assert.equal(zaloAmountQuery(q), '1350000', q);
  for (const q of ['', 'Phạm Văn Công', '578/26', '1.35', '13,5', 'abc 1.350.000', '12']) assert.equal(zaloAmountQuery(q), '', q);
  const sent = { SO_DU: '22.000.000', GOC_PHAI_TRA: 3000000, LAI_PHAI_TRA: '1.350.000', LAI_QUA_HAN: '', SO_TIEN_CHUYEN_KHOAN: '4350000', KY_TINH_LAI: '30 ngày × 0.85%', NGAY_DAO_HAN: '10/12/2026' };
  for (const amount of ['22000000', '3000000', '1350000', '4350000']) assert.equal(zaloDataHasAmount(sent, amount), true, amount);
  assert.equal(zaloDataHasAmount(sent, '350000'), false, 'không khớp một phần: 350.000 không ra tin 1.350.000');
  assert.equal(zaloDataHasAmount(sent, '13500000'), false);
  assert.equal(zaloDataHasAmount(sent, '10122026'), false, 'ngày đến hạn không phải ô tiền');
  assert.equal(zaloDataHasAmount(null, '1350000'), false, 'tin cũ chưa lưu nội dung');
  assert.equal(zaloDataHasAmount(sent, ''), false);
  const view = read('../js/views/admin/zaloOA.js');
  assert.ok(view.includes('const amountQ = zaloAmountQuery(raw);'));
  assert.ok(view.includes('if (amountQ && it.recips.some((r) => zaloDataHasAmount(r.l.templateData, amountQ))) return true;'), 'ô tìm kiếm Lịch sử gửi dùng số tiền của tin đã gửi');
  assert.ok(view.includes("'Tìm tên khách, số HĐTD, SĐT, số tiền...'"));
});
