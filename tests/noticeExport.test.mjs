import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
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
  for (const s of ['THÔNG BÁO HỢP ĐỒNG QUÁ HẠN', '589/25', '11.112.000', 'CÁN BỘ TÍN DỤNG', 'QUÉT MÃ ĐỂ THANH TOÁN', '123456789', model.words]) {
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

test('tên file gồm họ tên, loại giấy, số hợp đồng và ngày lập', () => {
  const named = { ...data, customer: { ...data.customer, name: 'Huỳnh Văn Dũng' } };
  const file = (extra, ext = 'pdf') => noticeFileName(noticeModel({ ...named, ...extra }), ext);
  assert.equal(file({}), 'Huỳnh Văn Dũng_Thong-bao-qua-han_HDTD-589-25_20261224.pdf');
  assert.equal(file({ asOf: new Date(2026, 11, 19) }), 'Huỳnh Văn Dũng_Giay-bao-den-han_HDTD-589-25_20261219.pdf');
  assert.equal(file({ type: 'interest' }, 'docx'), 'Huỳnh Văn Dũng_Thong-bao-nop-lai_HDTD-589-25_20261224.docx');
  assert.equal(noticeFileName(noticeModel(data), 'pdf'), 'Nguyễn A & B_Thong-bao-qua-han_HDTD-589-25_20261224.pdf');
  assert.equal(noticeFileName(noticeModel({ ...data, customer: {} }), 'pdf'), 'Thong-bao-qua-han_HDTD-589-25_20261224.pdf');
  assert.ok(buildNoticeHtml(named).includes('<title>Huỳnh Văn Dũng_Thong-bao-qua-han_HDTD-589-25_20261224</title>'));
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

test('lời nhắc quá hạn chỉ nhắc tài sản khi hợp đồng có tài sản bảo đảm', () => {
  const body = (hasCollateral, asOf = data.asOf) => noticeModel({ ...data, asOf, contract: { ...data.contract, hasCollateral } })
    .paragraphs.map((p) => p.map((x) => x.t).join('')).join(' ');
  assert.ok(body(true).includes('khoản vay tiếp tục chịu lãi suất quá hạn'));
  assert.ok(body(true).includes('Quỹ sẽ áp dụng biện pháp xử lý tài sản bảo đảm và các biện pháp khác'));
  for (const none of [false, undefined]) {
    assert.ok(!body(none).includes('tài sản'));
    assert.ok(body(none).includes('Quỹ sẽ áp dụng các biện pháp xử lý theo quy định'));
  }
  assert.ok(body(true).includes('đã đến hạn ngày 19 tháng 12 năm 2026 và hiện đã quá hạn'));
  for (const asOf of [new Date(2026, 11, 19), new Date(2026, 11, 1)]) {
    assert.equal(body(true, asOf), body(false, asOf));
    assert.ok(body(true, asOf).includes('sẽ bị chuyển sang nợ quá hạn'));
  }
});

test('tiêu đề đổi theo ngày đến hạn', () => {
  const title = (type, asOf) => noticeModel({ ...data, type, asOf }).title;
  assert.equal(title('due', new Date(2026, 11, 19)), 'GIẤY BÁO HỢP ĐỒNG ĐẾN HẠN');
  assert.equal(title('due', new Date(2026, 11, 20)), 'THÔNG BÁO HỢP ĐỒNG QUÁ HẠN');
  assert.equal(title('interest', new Date(2026, 11, 20)), 'THÔNG BÁO NỘP LÃI');
  assert.ok(buildNoticeHtml(data).includes('<h1>THÔNG BÁO HỢP ĐỒNG QUÁ HẠN</h1>'));
});

test('lời văn giấy báo không lặp "ông/bà" và không viết hoa giữa câu', () => {
  for (const [type, asOf, most] of [['due', data.asOf, 2], ['due', new Date(2026, 11, 1), 2], ['interest', data.asOf, 1]]) {
    const text = noticeModel({ ...data, type, asOf }).paragraphs.flat().map((x) => x.t).join(' ');
    assert.ok(!text.includes('Ông/Bà'), `${type}: còn chữ viết hoa`);
    assert.equal(text.match(/ông\/bà/g).length, most, type);
  }
});

test('mở giấy báo chỉ xem trước, không tự bật hộp thoại in', () => {
  const source = readFileSync(new URL('../js/lib/printNotices.js', import.meta.url), 'utf8');
  assert.ok(!/page\.print\(\)/.test(source));
  assert.ok(source.includes("addEventListener('beforeprint'"));
});

test('giấy quá hạn đề nghị trả gốc và lãi phát sinh', () => {
  const text = noticeModel(data).paragraphs.flat().map((x) => x.t).join('');
  assert.ok(text.includes('thanh toán đầy đủ gốc và lãi phát sinh cho Quỹ'));
});

test('giấy gần đến hạn ghi mức lãi quá hạn 150%', () => {
  const text = noticeModel({ ...data, asOf: new Date(2026, 11, 1) }).paragraphs.flat().map((x) => x.t).join('');
  assert.ok(text.includes('lãi suất quá hạn bổ sung (150% lãi trong hạn), các khoản phí phạt'));
});

test('giấy quá hạn nói biện pháp xử lý trước, lãi quá hạn sau', () => {
  const text = noticeModel(data).paragraphs.flat().map((x) => x.t).join('');
  assert.ok(text.includes('điều lệ của Quỹ, đồng thời khoản vay tiếp tục chịu lãi suất quá hạn (150% lãi trong hạn) và các khoản phí phạt phát sinh.'));
});
