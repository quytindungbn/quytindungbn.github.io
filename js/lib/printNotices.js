import { formatDate, formatVND, escapeHtml } from '../utils.js';
import { vnNow } from './vnTime.js';
import { asciiOnly, buildVietQrPayload, vietQrSvg } from './vietQrLocal.js';
import { transferContent } from './transferContent.js';
import { hasOverdueLine } from './interestBreakdown.js';
import { bindPrintPage } from './printPage.js';
import { bindNoticeExport, noticeFileName } from './noticeExport.js';

const DIGITS = ['không', 'một', 'hai', 'ba', 'bốn', 'năm', 'sáu', 'bảy', 'tám', 'chín'];
const UNITS = ['', 'nghìn', 'triệu', 'tỷ'];

function readTriplet(value, hasHigherGroup) {
  const hundreds = Math.floor(value / 100);
  const tens = Math.floor((value % 100) / 10);
  const ones = value % 10;
  const words = [];
  if (hundreds) words.push(`${DIGITS[hundreds]} trăm`);
  else if (hasHigherGroup) words.push('không trăm');
  if (tens > 1) words.push(`${DIGITS[tens]} mươi`);
  else if (tens === 1) words.push('mười');
  else if (ones && (hundreds || hasHigherGroup)) words.push('lẻ');
  if (ones) {
    if (tens > 1 && ones === 1) words.push('mốt');
    else if (tens > 1 && ones === 5) words.push('lăm');
    else if (tens === 1 && ones === 5) words.push('lăm');
    else words.push(DIGITS[ones]);
  }
  return words.join(' ');
}

export function amountInWords(amount) {
  const number = Number(amount);
  if (!Number.isSafeInteger(number) || number < 0) return '';
  if (number === 0) return 'Không đồng';
  const groups = [];
  let remaining = number;
  while (remaining > 0) {
    groups.unshift(remaining % 1000);
    remaining = Math.floor(remaining / 1000);
  }
  const words = groups.map((group, index) => {
    if (!group) return '';
    const hasHigherGroup = index > 0 && groups.slice(0, index).some(Boolean);
    return `${readTriplet(group, hasHigherGroup)} ${UNITS[groups.length - index - 1] || ''}`.trim();
  }).filter(Boolean).join(' ');
  return `${words.charAt(0).toUpperCase()}${words.slice(1)} đồng chẵn`;
}

const h = (value) => escapeHtml(String(value ?? ''));

function localCalendarDate(value) {
  if (typeof value === 'string') {
    const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
    if (match) return new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
  }
  const date = new Date(value);
  return new Date(date.getFullYear(), date.getMonth(), date.getDate());
}

export function nextNoticePaymentDate(from) {
  const date = localCalendarDate(from);
  const daysUntilDeadline = [5, 4, 3, 5, 5, 5, 6][date.getDay()];
  date.setDate(date.getDate() + daysUntilDeadline);
  return date;
}

function writtenDate(date) {
  const two = (n) => String(n).padStart(2, '0');
  return `ngày ${two(date.getDate())} tháng ${two(date.getMonth() + 1)} năm ${date.getFullYear()}`;
}

export function noticeDeadlineDate(type, dueDate, asOf) {
  const printedOn = localCalendarDate(asOf);
  const maturity = localCalendarDate(dueDate);
  if (type === 'due' && !Number.isNaN(maturity.getTime()) && maturity >= printedOn) {
    return maturity;
  }
  return nextNoticePaymentDate(printedOn);
}

const FONTS_CSS_URL = 'https://fonts.googleapis.com/css2?family=Inter:wght@500;600;700&family=Source+Serif+4:ital,wght@0,400;0,600;0,700;1,400;1,600&display=swap';
const SERIF = "'Source Serif 4','Noto Serif',Cambria,'Times New Roman',serif";
const SANS = "'Inter',-apple-system,'Segoe UI',Roboto,Helvetica,Arial,sans-serif";

export function noticePayment({ type, contract, customer, org, amount }) {
  if (!org?.bankBin || !org?.bankAccountNo || !(amount > 0)) return null;
  const { text } = transferContent(type === 'due' ? 'tat_toan' : 'lai', contract, customer);
  return { amount, content: asciiOnly(text, 50), payload: buildVietQrPayload({ bin: org.bankBin, accountNo: org.bankAccountNo, amount, content: text }) };
}

// Giấy đến hạn của hợp đồng đã qua ngày đến hạn thành thông báo quá hạn.
export function isOverdueNotice(type, dueDate, asOf = vnNow()) {
  return type === 'due' && localCalendarDate(dueDate) < localCalendarDate(asOf);
}

export function noticeName(type, dueDate, asOf = vnNow()) {
  if (type !== 'due') return 'Thông báo nộp lãi';
  return isOverdueNotice(type, dueDate, asOf) ? 'Thông báo hợp đồng quá hạn' : 'Giấy báo hợp đồng đến hạn';
}

// Toàn bộ chữ và số của giấy báo, dùng chung cho bản in và bản Word.
export function noticeModel({ type, contract, customer, org, interest, rate, asOf = vnNow(), breakdown = null }) {
  if (!['interest', 'due'].includes(type) || !contract || !customer) throw new Error('Thiếu dữ liệu giấy báo');
  const name = customer.name || '';
  const address = customer.address || [customer.xom, customer.thon, customer.tinh].filter(Boolean).join(', ') || '........................................................';
  const code = String(contract.code || '');
  const loanBalance = Number(contract.balance) || 0;
  const accrued = Number(interest) || 0;
  const amount = type === 'due' ? loanBalance + accrued : accrued;
  const pay = noticePayment({ type, contract, customer, org, amount });
  const holder = org?.bankAccountDisplayName || org?.bankAccountName;
  const date = formatDate(asOf);
  const [day, month, year] = date.split('/');
  const deadline = writtenDate(noticeDeadlineDate(type, contract.dueDate, asOf));
  // Hai mục tách riêng: I. nợ gốc, II. lãi (các dòng lãi trong hạn / quá hạn nằm dưới mục lãi).
  const lines = [];
  const due = type === 'due';
  const late = hasOverdueLine(breakdown);
  const summed = late && breakdown.inTermInterest > 0;
  if (due) lines.push({ kind: 'main', no: 'I.', label: 'Nợ gốc còn phải trả', value: formatVND(loanBalance) });
  const sum = { kind: due ? 'main' : 'total', no: due ? 'II.' : '', label: `${summed ? 'Tổng lãi' : 'Lãi'} tạm tính đến ngày ${date}`, value: formatVND(accrued) };
  const parts = [];
  if (late) {
    if (breakdown.inTermInterest > 0) parts.push({ kind: 'sub', label: 'Lãi trong hạn', value: formatVND(breakdown.inTermInterest) });
    const basis = breakdown.waived ? 'tính lãi suất trong hạn' : breakdown.lateApplied ? 'lãi suất quá hạn' : '150% lãi suất trong hạn';
    parts.push({ kind: 'sub', label: `Lãi quá hạn (${breakdown.overdueDays} ngày, ${basis})`, value: formatVND(breakdown.overdueInterest) });
  }
  // Giấy đến hạn: mục II rồi tới các dòng lãi. Giấy báo lãi: các dòng lãi rồi mới tới tổng, ngay trên "Bằng chữ".
  lines.push(...(due ? [sum, ...parts] : [...parts, sum]));
  if (due) lines.push({ kind: 'total', no: '', label: 'Tổng gốc và lãi tạm tính', value: formatVND(amount) });
  // Chỉ có một dòng lãi: số tiền đi liền sau nội dung; nhiều dòng thì căn phải.
  if (lines.length === 1) Object.assign(lines[0], { label: `${lines[0].label}:`, inline: true });
  const run = (t, b = false) => ({ t, b });
  // Lời nhắc quá hạn chỉ nhắc tài sản khi hợp đồng có tài sản bảo đảm.
  const overdue = isOverdueNotice(type, contract.dueDate, asOf);
  const measures = contract.hasCollateral ? 'biện pháp xử lý tài sản bảo đảm và các biện pháp khác' : 'các biện pháp xử lý';
  const paragraphs = overdue ? [
    [run('Khoản vay của ông/bà đã đến hạn '), run(writtenDate(localCalendarDate(contract.dueDate)), true), run(' và hiện đã quá hạn. Đề nghị thanh toán đầy đủ gốc và lãi phát sinh cho Quỹ tín dụng Nhân dân Bình Nguyên trước '), run(deadline, true), run('.')],
    [run(`Nếu quá thời hạn trên vẫn chưa thanh toán, Quỹ sẽ áp dụng ${measures} theo quy định của pháp luật và điều lệ của Quỹ, đồng thời khoản vay tiếp tục chịu lãi suất quá hạn (150% lãi trong hạn) và các khoản phí phạt phát sinh. Mọi hậu quả phát sinh do việc chậm trễ thanh toán, ông/bà hoàn toàn chịu trách nhiệm.`)],
    [run('Chúng tôi xin trân trọng cảm ơn sự hợp tác.')],
  ] : type === 'due' ? [
    [run('Yêu cầu ông/bà trước '), run(deadline, true), run(' phải thanh toán gốc và lãi phát sinh theo hợp đồng tín dụng đã cam kết cho Quỹ tín dụng Nhân dân Bình Nguyên.')],
    [run('Quá thời hạn nêu trên, khoản vay sẽ bị chuyển sang nợ quá hạn, đồng thời phải chịu lãi suất quá hạn (150% lãi trong hạn), các khoản phí phạt phát sinh và các biện pháp xử lý theo quy định của pháp luật và điều lệ của Quỹ. Mọi hậu quả phát sinh do việc chậm trễ thanh toán, ông/bà hoàn toàn chịu trách nhiệm.')],
    [run('Chúng tôi xin trân trọng cảm ơn sự hợp tác.')],
  ] : [
    [run('Đề nghị ông/bà thanh toán lãi phát sinh cho Quỹ tín dụng nhân dân Bình Nguyên trước '), run(deadline, true), run(', theo đúng cam kết tại hợp đồng tín dụng.')],
    [run('Nếu quá thời hạn trên mà Quỹ chưa nhận được khoản thanh toán, Quỹ sẽ thực hiện các biện pháp xử lý nợ theo hợp đồng tín dụng và quy định pháp luật, bao gồm xem xét thu hồi nợ trước hạn khi đủ điều kiện. Lãi chậm trả và các nghĩa vụ phát sinh (nếu có) được xác định theo thỏa thuận đã ký.')],
    [run('Đề nghị nghiêm túc thực hiện. Quỹ trân trọng cảm ơn sự hợp tác.')],
  ];
  return {
    type,
    overdue,
    code,
    name,
    asOf,
    title: noticeName(type, contract.dueDate, asOf).toLocaleUpperCase('vi'),
    orgName: org?.name || 'Quỹ tín dụng Nhân dân Bình Nguyên',
    contact: [org?.address || '', org?.hotline ? `Hotline: ${org.hotline}` : ''].filter(Boolean).join('  ·  '),
    number: 'Số: ............................',
    when: `Bình Sơn, ngày ${day} tháng ${month} năm ${year}`,
    to: `Kính gửi: Ông/Bà ${name}`,
    address: `Địa chỉ: ${address}`,
    cells: [['Số HĐTD', code], ['Dư nợ hiện tại', formatVND(loanBalance)], ['Ngày đến hạn HĐ', formatDate(contract.dueDate)], ['Lãi suất', `${rate != null ? rate : contract.interestRate}%/năm`]],
    lines,
    words: `${amountInWords(type === 'due' ? amount : accrued)}.`,
    paragraphs,
    signs: [['CÁN BỘ TÍN DỤNG', '(Ký, ghi rõ họ tên)'], ['GIÁM ĐỐC', '(Ký, đóng dấu)']],
    pay: pay && {
      payload: pay.payload,
      rows: [
        org.bankName && ['Ngân hàng', org.bankName, ''],
        holder && ['Chủ tài khoản', holder, ''],
        ['Số tài khoản', org.bankAccountNo, 'k'],
        ['Số tiền', formatVND(pay.amount), 'k amt'],
        ['Nội dung', pay.content, 'k'],
      ].filter(Boolean),
    },
  };
}

export const NOTICE_QR_MODULE_MM = 0.43;

function paymentCardHtml(pay) {
  let qr = '';
  try { qr = vietQrSvg(pay.payload, { moduleMm: NOTICE_QR_MODULE_MM }); } catch { return ''; }
  const rows = pay.rows.map(([label, value, cls]) => `<dt>${label}</dt><dd${cls ? ` class="${cls}"` : ''}>${h(value)}</dd>`).join('');
  return `<aside class="pay">${qr}<div class="info"><h3>QUÉT MÃ ĐỂ THANH TOÁN</h3><dl>${rows}</dl></div></aside>`;
}

// Cao nhất cho một trang: vừa cả A4 (297mm) lẫn Letter (279mm) mà điện thoại hay để mặc định.
export const NOTICE_MAX_MM = 272;

// Nội dung dài quá thì thu nhỏ đúng phần cần thiết khi in.
export function fitOnePage(doc) {
  const sheet = doc.querySelector('.sheet');
  if (!sheet) return 1;
  sheet.style.minHeight = '0';
  const height = sheet.getBoundingClientRect().height / (96 / 25.4);
  sheet.style.minHeight = '';
  const fit = height > NOTICE_MAX_MM ? Math.floor((NOTICE_MAX_MM / height) * 1000) / 1000 : 1;
  doc.documentElement.style.setProperty('--fit', String(fit));
  return fit;
}

export function buildNoticeHtml({ logoUrl = '', ...data }) {
  const m = noticeModel(data);
  const code = h(m.code);
  const contractRows = m.cells.map(([label, value]) => `
    <div><span>${label}</span><strong>${h(value)}</strong></div>`).join('');
  const amountRows = `
    <section class="statement${data.type === 'due' ? '' : ' single'}">${m.lines.map((l) => `
      <div class="line ${l.kind}${l.inline ? ' inline' : ''}"><b>${l.no || ''}</b><span>${h(l.label)}</span><strong>${h(l.value)}</strong></div>`).join('')}
      <div class="line words"><strong>Bằng chữ: <em>${h(m.words)}</em></strong></div>
    </section>`;
  const body = m.paragraphs.map((runs) => `
    <p>${runs.map((x) => (x.b ? `<strong>${h(x.t)}</strong>` : h(x.t))).join('')}</p>`).join('');
  const signs = m.signs.map(([role, note]) => `<div><strong>${role}</strong><small>${note}</small></div>`).join('');
  return `<!doctype html><html lang="vi"><head><meta charset="utf-8"><title>${h(noticeFileName(m, ''))}</title>
    <link data-fonts rel="stylesheet" href="${FONTS_CSS_URL}">
    <style>
      :root{--ink:#000;--fit:1}
      @page{size:A4;margin:0}*{box-sizing:border-box}
      body{margin:0;color:var(--ink);background:#e9ebea;font:11pt/1.45 ${SERIF};font-variant-numeric:lining-nums tabular-nums;-webkit-font-smoothing:antialiased;-webkit-text-size-adjust:100%;text-size-adjust:100%}
      .toolbar{font:600 13px ${SANS};padding:11px 18px;background:#fff;border-bottom:1px solid #d5dfdc;display:flex;flex-wrap:wrap;gap:12px;align-items:center;color:#41524c}
      .toolbar button{background:#222;color:#fff;border:1px solid #222;border-radius:8px;padding:9px 20px;font:700 13px ${SANS};cursor:pointer}
      .toolbar button.alt{background:#fff;color:#222}
      .toolbar button:disabled{opacity:.5}
      @media (pointer:coarse){.toolbar button{font-size:30px;padding:22px 34px;border-radius:16px}.toolbar span{font-size:26px}}
      .sheet{position:relative;display:flex;flex-direction:column;width:210mm;min-height:297mm;margin:16px auto;background:#fff;padding:12mm 22mm 10mm;box-shadow:0 2px 14px rgba(0,0,0,.16)}
      .page{flex:none;margin-bottom:3mm}
      .head{display:grid;grid-template-columns:auto 1fr;gap:5mm;align-items:center;padding-bottom:3mm;border-bottom:1pt solid var(--ink);position:relative}
      .head::after{content:"";position:absolute;left:0;right:0;bottom:-1.5mm;border-bottom:.35pt solid var(--ink)}
      .logo{width:16mm;height:16mm;object-fit:contain;display:block}.logo[hidden]{display:none}
      .org{font:700 14pt/1.25 ${SERIF};letter-spacing:.06em;text-transform:uppercase}
      .contact{font:400 9.5pt/1.4 ${SERIF};margin-top:1.2mm}
      .meta{display:flex;justify-content:space-between;align-items:baseline;margin:5mm 0 4mm;font-size:10.6pt}.meta .when{font-style:italic}
      .title{text-align:center;margin-bottom:4mm}
      h1{margin:0;font:700 16.5pt/1.3 ${SERIF};letter-spacing:.12em}
      h2{margin:1.2mm 0 0;font:400 11.5pt ${SERIF};font-style:italic}
      .to{margin:0 0 3mm}.to .who{font-weight:700;margin:0 0 .6mm}.to .addr{margin:0}
      .contract{display:grid;grid-template-columns:1fr 1.25fr 1.2fr 1fr;border-top:.75pt solid #000;border-bottom:.75pt solid #000;padding:2.2mm 0;margin-bottom:4mm}
      .contract>div{padding:0 3.5mm;border-left:.75pt solid #000}.contract>div:first-child{padding-left:0;border-left:0}
      .contract span{display:block;font-size:9pt;letter-spacing:.05em;text-transform:uppercase;margin-bottom:.8mm}.contract strong{font-weight:700;font-size:11.5pt;white-space:nowrap}
      main{text-align:justify}p{margin:0 0 2.4mm;text-wrap:pretty}
      .statement{margin:0 0 2.6mm;text-align:left}
      .line{display:grid;grid-template-columns:9mm minmax(0,1fr) auto;column-gap:2mm;align-items:baseline;line-height:1.5}
      .line strong{text-align:right;white-space:nowrap}
      .line.main{padding:.8mm 0;font-weight:700;font-size:11.5pt}
      .line.sub{font-size:10.5pt}.line.sub strong{font-weight:400}
      .line.total{grid-template-columns:minmax(0,1fr) auto;border-top:1pt solid var(--ink);margin-top:1.6mm;padding-top:1.8mm;font-weight:700;font-size:11.5pt}.line.total b{display:none}.line.total strong{font-size:14pt}
      .single .line.sub{grid-template-columns:minmax(0,1fr) auto}.single .line.sub b{display:none}
      .single .line.total:first-child{border-top:0;margin-top:0;padding-top:0}
      .single .line.total.inline{display:flex;align-items:baseline;gap:3mm}
      .line.words{display:block;margin-top:1mm;font-size:10.8pt}.line.words strong{text-align:left;white-space:normal}.line.words em{font-weight:400}
      .sign{display:grid;grid-template-columns:1fr 1fr;margin-top:4mm;text-align:center;break-inside:avoid}
      .sign strong{display:block;font:700 10.5pt ${SERIF};letter-spacing:.1em;text-transform:uppercase}.sign small{display:block;font-style:italic;font-size:10pt;margin-top:.6mm}
      .sign>div::after{content:"";display:block;height:26mm}
      .pay{flex:none;margin-top:auto;align-self:flex-start;max-width:100%;display:grid;grid-template-columns:auto 5mm auto 7mm minmax(0,1fr);row-gap:.9mm;align-items:center;break-inside:avoid}
      .pay::before{content:"";grid-column:1 / 5;grid-row:1;align-self:start;height:4.2mm;border-top:.75pt solid var(--ink)}
      .pay .qr{display:block;grid-column:1;grid-row:2 / span 6;fill:#000}
      .pay .info{display:contents}
      .pay h3{grid-column:3 / 6;margin:0 0 1.1mm;font:700 7.4pt/1.2 ${SERIF};letter-spacing:.16em}
      .pay dl{display:contents;font-size:8pt;line-height:1.28}
      .pay dt{grid-column:3;white-space:nowrap;font-style:italic}.pay dd{grid-column:5;margin:0;overflow-wrap:anywhere}.pay dd.k{font-weight:700}.pay dd.amt{font-size:9.6pt;line-height:1.1}
      @media print{body{background:#fff}.toolbar{display:none}.sheet{margin:0;box-shadow:none;zoom:var(--fit);width:calc(210mm / var(--fit));min-height:calc(${NOTICE_MAX_MM}mm / var(--fit))}body{-webkit-print-color-adjust:exact;print-color-adjust:exact}}
    </style></head><body><div class="toolbar"><button type="button" data-act="print">In giấy báo</button><button type="button" class="alt" data-act="pdf">Tải PDF</button><button type="button" class="alt" data-act="word">Tải Word</button><span>Kiểm tra số liệu và ngày yêu cầu trước khi phát hành.</span></div><article class="sheet"><div class="page">
      <header class="head">${logoUrl ? `<img class="logo" src="${h(logoUrl)}" alt="">` : '<span></span>'}<div><div class="org">${h(m.orgName)}</div>${m.contact ? `<div class="contact">${h(m.contact)}</div>` : ''}</div></header>
      <div class="meta"><span class="no">${m.number}</span><span class="when">${h(m.when)}</span></div>
      <div class="title"><h1>${h(m.title)}</h1><h2>Hợp đồng tín dụng số ${code}</h2></div>
      <div class="to"><div class="who">${h(m.to)}</div><div class="addr">${h(m.address)}</div></div>
      <section class="contract">${contractRows}</section>
      <main>${amountRows}${body}</main>
      <footer class="sign">${signs}</footer>
    </div>${m.pay ? paymentCardHtml(m.pay) : ''}</article></body></html>`;
}

let logoDataUrl = '';
let logoLoading = false;
function preloadNoticeLogo() {
  if (logoDataUrl || logoLoading || typeof document === 'undefined' || typeof fetch !== 'function' || typeof FileReader !== 'function') return;
  logoLoading = true;
  fetch(new URL('icons/logo-pcf.png', document.baseURI).href)
    .then((res) => (res.ok ? res.blob() : null))
    .then((blob) => {
      if (!blob) { logoLoading = false; return; }
      const reader = new FileReader();
      reader.onload = () => { logoDataUrl = String(reader.result || ''); logoLoading = false; };
      reader.onerror = () => { logoLoading = false; };
      reader.readAsDataURL(blob);
    })
    .catch(() => { logoLoading = false; });
}
preloadNoticeLogo();

function whenFontsReady(page) {
  const doc = page.document;
  const link = doc.querySelector('link[data-fonts]');
  const linkDone = link && !link.sheet ? new Promise((res) => { link.addEventListener('load', res); link.addEventListener('error', res); }) : Promise.resolve();
  const logo = doc.querySelector('img.logo');
  const logoDone = logo && !logo.complete ? new Promise((res) => { logo.addEventListener('load', res); logo.addEventListener('error', res); }) : Promise.resolve();
  const loaded = Promise.all([logoDone, linkDone
    .then(() => Promise.all(['600 10px "Inter"', '700 10px "Inter"', '400 10px "Source Serif 4"', '700 20px "Source Serif 4"', 'italic 400 10px "Source Serif 4"'].map((f) => doc.fonts.load(f).catch(() => null))))
    .then(() => doc.fonts.ready)]);
  return Promise.race([loaded, new Promise((res) => setTimeout(res, 3000))]);
}

export function printNotice(data) {
  const page = window.open('', '_blank', 'width=900,height=900');
  if (!page) return false;
  let logoUrl = logoDataUrl;
  if (!logoUrl) {
    preloadNoticeLogo();
    try { logoUrl = new URL('icons/logo-pcf.png', document.baseURI).href; } catch {  }
  }
  page.document.open();
  page.document.write(buildNoticeHtml({ ...data, logoUrl }));
  page.document.close();
  bindPrintPage(page);
  bindNoticeExport(page, noticeModel(data), data.onExport);
  // Chỉ mở bản xem trước; in khi người dùng bấm nút trong cửa sổ.
  page.document.querySelector('.toolbar button[data-act="print"]')?.addEventListener('click', () => data.onPrint?.());
  page.addEventListener('beforeprint', () => fitOnePage(page.document));
  page.focus();
  whenFontsReady(page).then(() => { try { fitOnePage(page.document); } catch {  } });
  return true;
}
