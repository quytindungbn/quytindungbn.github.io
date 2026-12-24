import test from 'node:test';
import assert from 'node:assert/strict';
import { noticeModel, buildNoticeHtml, fitOnePage, NOTICE_MAX_MM } from '../js/lib/printNotices.js';
import { noticeDocx, noticeFileName } from '../js/lib/noticeExport.js';

const data = {
  type: 'due',
  org: { name: 'Quỹ thử', bankBin: '970446', bankAccountNo: '123456789', bankName: 'Ngân hàng thử', bankAccountDisplayName: 'QUY THU' },
  contract: { code: '589/25', balance: 10000000, interestRate: 10.95, dueDate: '2026-12-19' },
  customer: { name: 'Nguyễn <A> & B', address: 'Thôn 1' },
  interest: 1112000,
  asOf: new Date(2026, 11, 24),
};
const png = new Uint8Array([137, 80, 78, 71]);
const text = (bytes) => Buffer.from(bytes).toString('utf8');

test('bản Word dùng đúng chữ và số của bản in', () => {
  const model = noticeModel(data);
  const doc = text(noticeDocx(model, { logo: png, qr: png }));
  const html = buildNoticeHtml(data);
  for (const s of ['GIẤY BÁO HỢP ĐỒNG ĐẾN HẠN', '589/25', '11.112.000', 'CÁN BỘ TÍN DỤNG', 'QUÉT MÃ ĐỂ THANH TOÁN', '123456789', model.words]) {
    assert.ok(doc.includes(s), `Word thiếu ${s}`);
    assert.ok(html.includes(s), `Bản in thiếu ${s}`);
  }
  assert.ok(doc.includes('Nguyễn &lt;A&gt; &amp; B'));
  assert.ok(doc.includes('<w:pgSz w:w="11906" w:h="16838"/>'));
  assert.ok(doc.includes('word/media/logo.png') && doc.includes('word/media/qr.png'));
  assert.ok(!/<\/w:tbl><w:tbl>/.test(doc), 'hai bảng dính nhau thì Word gộp làm một');
});

test('không có tài khoản ngân hàng thì Word không có phần QR', () => {
  const doc = text(noticeDocx(noticeModel({ ...data, org: { name: 'Quỹ thử' } })));
  assert.ok(!doc.includes('QUÉT MÃ') && !doc.includes('rIdQr') && !doc.includes('rIdLogo'));
});

test('tên file theo loại giấy, số hợp đồng và ngày', () => {
  const day = new Date(2026, 11, 24);
  assert.equal(noticeFileName(noticeModel(data), 'pdf', day), 'Giay-bao-den-han_HDTD-589-25_20261224.pdf');
  assert.equal(noticeFileName(noticeModel({ ...data, type: 'interest' }), 'docx', day), 'Thong-bao-nop-lai_HDTD-589-25_20261224.docx');
});

test('cửa sổ in có đủ ba nút, nút in đứng đầu', () => {
  const acts = [...buildNoticeHtml(data).matchAll(/<button[^>]*data-act="(\w+)"/g)].map((m) => m[1]);
  assert.deepEqual(acts, ['print', 'pdf', 'word']);
});

test('chỉ thu nhỏ khi giấy cao hơn một trang', () => {
  const run = (mm) => {
    const set = {};
    const doc = {
      querySelector: () => ({ style: {}, getBoundingClientRect: () => ({ height: (mm * 96) / 25.4 }) }),
      documentElement: { style: { setProperty: (k, v) => { set[k] = v; } } },
    };
    return [fitOnePage(doc), set['--fit']];
  };
  assert.deepEqual(run(260), [1, '1']);
  const [fit, css] = run(300);
  assert.ok(fit < 1 && 300 * fit <= NOTICE_MAX_MM);
  assert.equal(css, String(fit));
});

test('hợp đồng đã quá hạn có lời nhắc riêng, chưa quá hạn giữ lời cũ', () => {
  const body = (asOf) => noticeModel({ ...data, asOf }).paragraphs.map((p) => p.map((x) => x.t).join('')).join(' ');
  const late = body(new Date(2026, 11, 20));
  assert.ok(late.includes('đã đến hạn ngày 19 tháng 12 năm 2026 và hiện đã quá hạn'));
  assert.ok(late.includes('Quỹ sẽ áp dụng các biện pháp xử lý'));
  assert.ok(!late.includes('sẽ bị chuyển sang nợ quá hạn') && !late.includes('thu hồi nợ'));
  for (const asOf of [new Date(2026, 11, 19), new Date(2026, 11, 1)]) {
    assert.ok(body(asOf).includes('sẽ bị chuyển sang nợ quá hạn'));
  }
});
