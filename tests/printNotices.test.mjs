import test from 'node:test';
import assert from 'node:assert/strict';
import { amountInWords, buildNoticeHtml, nextNoticePaymentDate, noticeDeadlineDate, noticePayment } from '../js/lib/printNotices.js';
import { encodeQr } from '../js/lib/qrEncode.js';
import { buildVietQrPayload } from '../js/lib/vietQrLocal.js';

const base = {
  contract: { code: '020/26', balance: 20000000, interestRate: 10.95, disbursedDate: '2026-02-12', interestPaidUntil: '2026-05-12', dueDate: '2026-10-20' },
  customer: { name: 'NGUYỄN VĂN A', address: 'Xóm 10, thôn Bình Nguyên' },
  org: { name: 'Quỹ tín dụng Nhân dân Bình Nguyên' },
  interest: 918000,
  asOf: new Date(2026, 9, 12),
};

test('số tiền bằng chữ giữ đúng đơn vị triệu, nghìn và đồng', () => {
  assert.equal(amountInWords(918000), 'Chín trăm mười tám nghìn đồng chẵn');
  assert.equal(amountInWords(20918000), 'Hai mươi triệu chín trăm mười tám nghìn đồng chẵn');
  assert.equal(amountInWords(0), 'Không đồng');
});

test('hạn thanh toán theo từng thứ trong tuần và bỏ cuối tuần', () => {
  const results = [12, 13, 14, 15, 16, 17, 18].map((day) => nextNoticePaymentDate(new Date(2026, 9, day)).getDate());
  assert.deepEqual(results, [16, 16, 19, 20, 21, 23, 23]);
  assert.equal(nextNoticePaymentDate(new Date(2026, 9, 30)).toDateString(), new Date(2026, 10, 4).toDateString());
  assert.equal(noticeDeadlineDate('due', '2026-10-17', new Date(2026, 9, 12)).getDate(), 17);
  assert.equal(noticeDeadlineDate('due', '2026-10-17', new Date(2026, 9, 18)).getDate(), 23);
});

test('hai mẫu in dùng đúng hợp đồng, địa chỉ và khoản phải trả khác nhau', () => {
  const interest = buildNoticeHtml({ ...base, type: 'interest' });
  const due = buildNoticeHtml({ ...base, type: 'due' });
  for (const html of [interest, due]) {
    assert.match(html, /Địa chỉ: Xóm 10, thôn Bình Nguyên/);
    assert.match(html, /Bình Sơn, ngày 12 tháng 10 năm 2026/);
    assert.match(html, /Hợp đồng tín dụng số 020\/26/);
    assert.match(html, /CÁN BỘ TÍN DỤNG/);
    assert.match(html, /\(Ký, đóng dấu\)/);
    assert.match(html, /<strong>GIÁM ĐỐC<\/strong>/);
    assert.doesNotMatch(html, /ĐẠI DIỆN QUỸ/);
    assert.match(html, /<section class="statement[^"]*">[\s\S]*<div class="line words"><strong>Bằng chữ:[\s\S]*<\/section>/);
    assert.doesNotMatch(html, /nếu phát hành/);
  }
  assert.match(interest, /<div class="line total inline">[^\n]*<span>Lãi tạm tính đến ngày 12\/10\/2026:<\/span><strong>918\.000 ₫/, 'một dòng lãi: số tiền đi liền sau nội dung');
  assert.doesNotMatch(due, /class="line [a-z]+ inline"/, 'giấy đến hạn nhiều dòng: căn phải');
  assert.match(interest, /Lãi tạm tính đến ngày 12\/10\/2026/);
  assert.match(interest, /918\.000 ₫/);
  assert.match(interest, /Bằng chữ: <em>Chín trăm mười tám nghìn đồng chẵn\.<\/em>/);
  assert.doesNotMatch(interest, /Lãi tính từ ngày/);
  assert.doesNotMatch(interest, /thông báo cho ông\/bà số tiền lãi phải thanh toán/);
  assert.match(interest, /Đề nghị ông\/bà thanh toán lãi phát sinh cho Quỹ tín dụng nhân dân Bình Nguyên trước <strong>ngày 16 tháng 10 năm 2026<\/strong>/);
  assert.match(interest, /xem xét thu hồi nợ trước hạn khi đủ điều kiện/);
  assert.doesNotMatch(interest, /chịu hoàn toàn trước pháp luật/);
  assert.match(due, /Tổng gốc và lãi/);
  assert.match(due, /Lãi tạm tính đến ngày 12\/10\/2026/);
  assert.match(due, /Yêu cầu ông\/bà trước <strong>ngày 20 tháng 10 năm 2026<\/strong> phải thanh toán gốc và lãi phát sinh theo hợp đồng tín dụng đã cam kết cho Quỹ tín dụng Nhân dân Bình Nguyên/);
  assert.doesNotMatch(due, /phải có mặt tại/);
  assert.match(due, /20\.918\.000 ₫/);
});

test('ngày và tháng trong giấy báo luôn đủ 2 chữ số', () => {
  const early = { ...base, asOf: new Date(2026, 4, 4), contract: { ...base.contract, dueDate: '2026-09-09' } };
  const interest = buildNoticeHtml({ ...early, type: 'interest' });
  const due = buildNoticeHtml({ ...early, type: 'due' });
  for (const html of [interest, due]) {
    assert.match(html, /Bình Sơn, ngày 04 tháng 05 năm 2026/);
    assert.match(html, /Lãi tạm tính đến ngày 04\/05\/2026/);
    assert.match(html, /Ngày đến hạn HĐ<\/span><strong>09\/09\/2026/);
  }
  assert.match(interest, /trước <strong>ngày 08 tháng 05 năm 2026<\/strong>/);
  assert.match(due, /trước <strong>ngày 09 tháng 09 năm 2026<\/strong>/);
  assert.doesNotMatch(interest + due, /ngày \d tháng|tháng \d năm/);
});

test('dữ liệu khách hàng trong giấy báo được mã hóa HTML', () => {
  const html = buildNoticeHtml({ ...base, type: 'due', customer: { name: '<img src=x onerror=alert(1)>', address: '<script>alert(1)</script>' } });
  assert.doesNotMatch(html, /<img src=x/);
  assert.doesNotMatch(html, /<script>alert\(1\)<\/script>/);
  assert.match(html, /&lt;script&gt;/);
});

test('Lãi suất đứng cuối dải thông tin hợp đồng ở cả hai giấy báo', () => {
  for (const type of ['interest', 'due']) {
    const html = buildNoticeHtml({ ...base, type });
    const strip = html.slice(html.indexOf('<section class="contract">'), html.indexOf('</section>', html.indexOf('<section class="contract">')));
    const labels = [...strip.matchAll(/<span>([^<]+)<\/span>/g)].map((m) => m[1]);
    assert.deepEqual(labels, ['Số HĐTD', 'Dư nợ hiện tại', 'Ngày đến hạn HĐ', 'Lãi suất']);
    assert.doesNotMatch(html, /class="frame"/);
  }
});

test('thư đầu trang: logo và dòng liên hệ chỉ hiện khi có dữ liệu, và được mã hóa HTML', () => {
  const plain = buildNoticeHtml({ ...base, type: 'interest' });
  assert.doesNotMatch(plain, /<img class="logo"/);
  assert.doesNotMatch(plain, /class="contact"/);
  const full = buildNoticeHtml({ ...base, type: 'interest', logoUrl: 'https://x.test/icons/logo.png', org: { name: 'Quỹ A', address: 'Thôn <b>1</b>', hotline: '1900 1234' } });
  assert.match(full, /<img class="logo" src="https:\/\/x\.test\/icons\/logo\.png"/);
  assert.match(full, /Thôn &lt;b&gt;1&lt;\/b&gt;\s+·\s+Hotline: 1900 1234/);
});

test('giấy báo chỉ dùng chữ và đường kẻ đen thuần để máy in không bị rỗ', () => {
  for (const type of ['interest', 'due']) {
    const css = buildNoticeHtml({ ...base, type }).match(/<style>([\s\S]*?)<\/style>/)[1].replace(/\.toolbar[^{]*\{[^}]*\}/g, '');
    const colors = (css.match(/#[0-9a-f]{3,8}\b/gi) || []).map((color) => color.toLowerCase());
    assert.deepEqual(colors.filter((color) => !['#000', '#fff', '#e9ebea'].includes(color)), []);
    assert.doesNotMatch(css, /var\(--(mut|rule)\)/);
    assert.match(css, /--ink:#000\b/);
  }
});

test('bốn nhãn của dải hợp đồng in thường, màu đen, để các số bên dưới nổi bật', () => {
  for (const type of ['interest', 'due']) {
    const css = buildNoticeHtml({ ...base, type }).match(/<style>([\s\S]*?)<\/style>/)[1];
    assert.doesNotMatch(css.match(/\.contract span\{([^}]*)\}/)[1], /font-weight|color/);
    assert.match(css, /\.contract strong\{font-weight:700/);
  }
});

test('dòng địa chỉ và Hotline dưới tên Quỹ in thường, màu đen', () => {
  for (const type of ['interest', 'due']) {
    const css = buildNoticeHtml({ ...base, type }).match(/<style>([\s\S]*?)<\/style>/)[1];
    const rule = css.match(/\.contact\{([^}]*)\}/)[1];
    assert.match(rule, /^font:400 /);
    assert.doesNotMatch(rule, /color/);
  }
});

const bank = { bankName: 'Ngân hàng Hợp tác xã Việt Nam (Co-op Bank)', bankBin: '970446', bankAccountNo: '5200000000825012', bankAccountName: 'QUY TIN DUNG NHAN DAN BINH NGUYEN', bankAccountDisplayName: 'QUỸ TÍN DỤNG NHÂN DÂN BÌNH NGUYÊN' };
const paid = { ...base, org: { ...base.org, ...bank } };
const longNamed = { ...paid, customer: { name: 'Nguyễn Thị Hoàng Anh và Trần Văn Bình', address: 'Xóm 10' }, contract: { ...paid.contract, code: 'HD20261001' } };
const cardOf = (html) => html.slice(html.indexOf('<aside class="pay">'), html.indexOf('</aside>') + 8);

function qrMatrix(card) {
  const [, size, path] = card.match(/viewBox="0 0 (\d+) \d+"[^>]*><path d="([^"]*)"/);
  const rows = Array.from({ length: Number(size) }, () => new Array(Number(size)).fill(false));
  for (const [, x, y, w] of path.matchAll(/M(\d+) (\d+)h(\d+)v1h-\d+z/g)) for (let i = 0; i < Number(w); i++) rows[Number(y)][Number(x) + i] = true;
  return rows;
}

test('hai giấy báo có chân trang QR thanh toán ở góc trái dưới, đúng số tiền và nội dung từng loại', () => {
  const interest = buildNoticeHtml({ ...paid, type: 'interest' });
  const due = buildNoticeHtml({ ...paid, type: 'due' });
  for (const html of [interest, due]) {
    assert.ok(html.indexOf('<aside class="pay">') > html.indexOf('</footer>'));
    const card = cardOf(html);
    assert.match(card, /QUÉT MÃ ĐỂ THANH TOÁN/);
    assert.match(card, /<dd>Ngân hàng Hợp tác xã Việt Nam \(Co-op Bank\)<\/dd>/);
    assert.match(card, /<dd>QUỸ TÍN DỤNG NHÂN DÂN BÌNH NGUYÊN<\/dd>/);
    assert.match(card, /<dd class="k">5200000000825012<\/dd>/);
    assert.deepEqual([...card.matchAll(/<dt>([^<]+)<\/dt>/g)].map((m) => m[1]), ['Ngân hàng', 'Chủ tài khoản', 'Số tài khoản', 'Số tiền', 'Nội dung']);
  }
  assert.match(cardOf(interest), /<dd class="k amt">918\.000 ₫<\/dd>/);
  assert.match(cardOf(interest), /<dd class="k">TRA LAI HDTD 020 26 NGUYEN VAN A<\/dd>/);
  assert.match(cardOf(due), /<dd class="k amt">20\.918\.000 ₫<\/dd>/);
  assert.match(cardOf(due), /<dd class="k">TAT TOAN HDTD 020 26 NGUYEN VAN A<\/dd>/);
  assert.match(interest.match(/\.pay\{([^}]*)\}/)[1], /margin-top:auto;align-self:flex-start/);
});

test('mã QR trong giấy báo là chuỗi VietQR đúng số tiền ghi trên giấy: lãi, hoặc gốc cộng lãi', () => {
  for (const [type, amount, content] of [['interest', 918000, 'TRA LAI HDTD 020 26 NGUYEN VAN A'], ['due', 20918000, 'TAT TOAN HDTD 020 26 NGUYEN VAN A']]) {
    const expected = buildVietQrPayload({ bin: '970446', accountNo: '5200000000825012', amount, content });
    assert.deepEqual(qrMatrix(cardOf(buildNoticeHtml({ ...paid, type }))), encodeQr(expected, 'M').modules);
    const pay = noticePayment({ type, contract: paid.contract, customer: paid.customer, org: paid.org, amount });
    assert.equal(pay.payload, expected);
    assert.ok(pay.payload.includes(`54${String(amount).length.toString().padStart(2, '0')}${amount}`));
  }
});

test('thiếu thông tin ngân hàng hoặc không có khoản phải trả thì giấy báo in như cũ, không có chân trang QR', () => {
  assert.doesNotMatch(buildNoticeHtml({ ...base, type: 'interest' }), /class="pay"|<svg/);
  assert.doesNotMatch(buildNoticeHtml({ ...paid, type: 'due', org: { ...paid.org, bankAccountNo: '' } }), /class="pay"/);
  assert.doesNotMatch(buildNoticeHtml({ ...paid, type: 'interest', interest: 0 }), /class="pay"/);
  assert.match(buildNoticeHtml({ ...paid, type: 'due', interest: 0 }), /<dd class="k amt">20\.000\.000 ₫<\/dd>/);
  assert.equal(noticePayment({ type: 'due', contract: paid.contract, customer: paid.customer, org: undefined, amount: 5 }), null);
});

test('nội dung chuyển khoản quá 50 ký tự được cắt giống nhau ở dòng in và trong mã QR', () => {
  const html = buildNoticeHtml({ ...longNamed, type: 'due' });
  const printed = cardOf(html).match(/<dd class="k">(TAT TOAN[^<]*)<\/dd>/)[1];
  assert.equal(printed, 'TAT TOAN HDTD HD20261001 NGUYEN THI HOANG ANH VA T');
  assert.equal(printed.length, 50);
  const expected = buildVietQrPayload({ bin: '970446', accountNo: '5200000000825012', amount: 20918000, content: printed });
  assert.deepEqual(qrMatrix(cardOf(html)), encodeQr(expected, 'M').modules);
});

test('mã QR in nhỏ gọn (ô vuông 0,43mm, cạnh không quá 24mm) nhưng đủ lớn để điện thoại quét được', () => {
  for (const html of [buildNoticeHtml({ ...paid, type: 'interest' }), buildNoticeHtml({ ...longNamed, type: 'due' })]) {
    const [, modules, side] = cardOf(html).match(/viewBox="0 0 (\d+) \d+" style="width:([\d.]+)mm/);
    const cell = Number(side) / Number(modules);
    assert.ok(cell >= 0.42 && cell <= 0.44);
    assert.ok(Number(side) <= 24);
  }
});

test('chân trang QR chỉ có một đường kẻ ngắn kết thúc đúng chỗ cột giá trị, không có khung viền hay vạch khác', () => {
  for (const type of ['interest', 'due']) {
    const css = buildNoticeHtml({ ...paid, type }).match(/<style>([\s\S]*?)<\/style>/)[1];
    const withBorder = [...css.matchAll(/(\.pay[^{]*)\{([^}]*)\}/g)].filter((m) => /border/.test(m[2]));
    assert.equal(withBorder.length, 1);
    assert.equal(withBorder[0][1], '.pay::before');
    assert.match(withBorder[0][2], /grid-column:1 \/ 5/);
    assert.match(withBorder[0][2], /border-top:\.75pt solid var\(--ink\)/);
    assert.match(css.match(/\.pay\{([^}]*)\}/)[1], /grid-template-columns:auto 5mm auto 7mm minmax\(0,1fr\)/);
    assert.match(css.match(/\.pay dt\{([^}]*)\}/)[1], /grid-column:3/);
    assert.match(css.match(/\.pay dd\{([^}]*)\}/)[1], /grid-column:5/);
  }
});

test('thông tin ngân hàng trong chân trang QR được mã hóa HTML', () => {
  const html = buildNoticeHtml({ ...paid, type: 'interest', org: { ...paid.org, bankName: '<b>Bank</b>', bankAccountDisplayName: '<i>X</i>', bankAccountNo: '1<2' } });
  assert.doesNotMatch(cardOf(html), /<b>Bank|<i>X|1<2/);
  assert.match(cardOf(html), /&lt;b&gt;Bank&lt;\/b&gt;/);
});
