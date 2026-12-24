// Xuất giấy báo ra PDF (vẽ lại đúng trang đang hiển thị) và Word (docs mục 10.202).
import { buildPdf } from './loanCalcPdf.js';
import { zipStore } from './xlsxWrite.js';

const A4_PT = [595.28, 841.89];
const MM = 96 / 25.4;
const canvasBytes = async (canvas, type, quality) => {
  const blob = await new Promise((res, rej) => canvas.toBlob((b) => (b ? res(b) : rej(new Error('Không tạo được ảnh'))), type, quality));
  return new Uint8Array(await blob.arrayBuffer());
};

function drawBorders(ctx, view, sheet) {
  ctx.fillStyle = '#000';
  for (const el of sheet.querySelectorAll('*')) {
    const style = view.getComputedStyle(el);
    if (style.display === 'none' || style.display === 'contents') continue;
    const r = el.getBoundingClientRect();
    for (const side of ['Top', 'Bottom', 'Left', 'Right']) {
      const width = parseFloat(style[`border${side}Width`]);
      if (!width || style[`border${side}Style`] === 'none') continue;
      const double = style[`border${side}Style`] === 'double';
      const thick = double ? Math.max(width / 3, 0.6) : width;
      const at = double ? [0, Math.max(width - thick, thick * 2)] : [0];
      for (const d of at) {
        if (side === 'Top') ctx.fillRect(r.left, r.top + d, r.width, thick);
        else if (side === 'Bottom') ctx.fillRect(r.left, r.bottom - thick - d, r.width, thick);
        else if (side === 'Left') ctx.fillRect(r.left + d, r.top, thick, r.height);
        else ctx.fillRect(r.right - thick - d, r.top, thick, r.height);
      }
    }
  }
  // Hai đường kẻ vẽ bằng ::after / ::before nên phải tính riêng.
  const head = sheet.querySelector('.head');
  if (head) {
    const r = head.getBoundingClientRect();
    const own = parseFloat(view.getComputedStyle(head).borderBottomWidth) || 0;
    ctx.fillRect(r.left, r.bottom - own + 1.5 * MM - 0.75, r.width, 0.75);
  }
  const pay = sheet.querySelector('.pay');
  const value = pay?.querySelector('dd');
  if (value) {
    const r = pay.getBoundingClientRect();
    ctx.fillRect(r.left, r.top, value.getBoundingClientRect().left - 7 * MM - r.left, 1);
  }
}

// Vẽ từng ký tự đúng vị trí trình duyệt đã dàn, nên chữ canh đều, giãn chữ, xuống dòng giống hệt bản in.
function drawText(ctx, doc, view, sheet) {
  const walker = doc.createTreeWalker(sheet, 4);
  const range = doc.createRange();
  ctx.textBaseline = 'alphabetic';
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const style = view.getComputedStyle(node.parentElement);
    if (style.visibility === 'hidden') continue;
    ctx.font = `${style.fontStyle} ${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
    ctx.fillStyle = style.color;
    const ascent = ctx.measureText('Hg').fontBoundingBoxAscent || parseFloat(style.fontSize) * 0.9;
    for (const match of node.data.matchAll(/\P{M}\p{M}*/gu)) {
      if (!match[0].trim()) continue;
      range.setStart(node, match.index);
      range.setEnd(node, match.index + match[0].length);
      const r = range.getBoundingClientRect();
      if (!r.width) continue;
      const ch = style.textTransform === 'uppercase' ? match[0].toLocaleUpperCase('vi') : match[0];
      // Canvas không bật được số đều bề rộng, nên canh mỗi chữ số giữa ô của nó.
      const shift = /\d/.test(ch) ? (r.width - ctx.measureText(ch).width) / 2 : 0;
      ctx.fillText(ch, r.left + shift, r.top + ascent);
    }
  }
}

function drawPictures(ctx, view, sheet) {
  for (const img of sheet.querySelectorAll('img')) {
    if (img.hidden || !img.complete || !img.naturalWidth) continue;
    const r = img.getBoundingClientRect();
    const k = Math.min(r.width / img.naturalWidth, r.height / img.naturalHeight);
    const w = img.naturalWidth * k, h = img.naturalHeight * k;
    ctx.drawImage(img, r.left + (r.width - w) / 2, r.top + (r.height - h) / 2, w, h);
  }
  ctx.fillStyle = '#000';
  for (const svg of sheet.querySelectorAll('svg')) {
    const r = svg.getBoundingClientRect();
    const box = svg.viewBox.baseVal;
    ctx.save();
    ctx.translate(r.left, r.top);
    ctx.scale(r.width / box.width, r.height / box.height);
    for (const path of svg.querySelectorAll('path')) ctx.fill(new view.Path2D(path.getAttribute('d')));
    ctx.restore();
  }
}

// Một trang A4 200 DPI; nội dung dài hơn A4 thì thu nhỏ cho vừa.
export async function noticePdf(doc, title) {
  const view = doc.defaultView;
  const sheet = doc.querySelector('.sheet');
  const box = sheet.getBoundingClientRect();
  const canvas = doc.createElement('canvas');
  canvas.width = 1654;
  canvas.height = 2339;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  const scale = Math.min(canvas.width / box.width, canvas.height / box.height);
  ctx.setTransform(scale, 0, 0, scale, (canvas.width - box.width * scale) / 2 - box.left * scale, -box.top * scale);
  drawBorders(ctx, view, sheet);
  drawPictures(ctx, view, sheet);
  drawText(ctx, doc, view, sheet);
  const jpeg = await canvasBytes(canvas, 'image/jpeg', 0.95);
  return buildPdf([{ jpeg, width: canvas.width, height: canvas.height }], { title, size: A4_PT });
}

const xml = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '');
const TEXT_W = 9412;
const EMU_PER_MM = 36000;
const NS = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture"';

const run = (text, { b, i, size = 11, spacing } = {}) => `<w:r><w:rPr>${b ? '<w:b/>' : ''}${i ? '<w:i/>' : ''}${spacing ? `<w:spacing w:val="${spacing}"/>` : ''}<w:sz w:val="${size * 2}"/><w:szCs w:val="${size * 2}"/></w:rPr><w:t xml:space="preserve">${xml(text)}</w:t></w:r>`;
const para = (runs, { align, before = 0, after = 0, border, tab } = {}) => `<w:p><w:pPr>${border ? `<w:pBdr><w:bottom w:val="${border}" w:sz="8" w:space="1" w:color="000000"/></w:pBdr>` : ''}${tab ? `<w:tabs><w:tab w:val="right" w:pos="${tab}"/></w:tabs>` : ''}<w:spacing w:before="${before}" w:after="${after}"/>${align ? `<w:jc w:val="${align}"/>` : ''}</w:pPr>${runs}</w:p>`;
const edge = (name, val) => `<w:${name} w:val="${val || 'nil'}"${val ? ' w:sz="6" w:space="0" w:color="000000"' : ''}/>`;
const cell = (width, content, { left, top, bottom, span, padLeft = 0, padRight = 0, pad = 0 } = {}) => `<w:tc><w:tcPr><w:tcW w:w="${width}" w:type="dxa"/>${span ? `<w:gridSpan w:val="${span}"/>` : ''}<w:tcBorders>${edge('top', top)}${edge('left', left)}${edge('bottom', bottom)}${edge('right')}</w:tcBorders><w:tcMar><w:top w:w="${pad}" w:type="dxa"/><w:left w:w="${padLeft}" w:type="dxa"/><w:bottom w:w="${pad}" w:type="dxa"/><w:right w:w="${padRight}" w:type="dxa"/></w:tcMar><w:vAlign w:val="${span ? 'top' : 'center'}"/></w:tcPr>${content}</w:tc>`;
const table = (grid, rows, extra = '') => `<w:tbl><w:tblPr>${extra}<w:tblW w:w="${grid.reduce((a, b) => a + b, 0)}" w:type="dxa"/><w:tblLayout w:type="fixed"/><w:tblCellMar><w:left w:w="0" w:type="dxa"/><w:right w:w="0" w:type="dxa"/></w:tblCellMar></w:tblPr><w:tblGrid>${grid.map((w) => `<w:gridCol w:w="${w}"/>`).join('')}</w:tblGrid>${rows.map((r) => `<w:tr><w:trPr><w:cantSplit/></w:trPr>${r}</w:tr>`).join('')}</w:tbl>`;

const picture = (id, rel, widthMm, heightMm) => {
  const cx = Math.round(widthMm * EMU_PER_MM), cy = Math.round(heightMm * EMU_PER_MM);
  return `<w:r><w:drawing><wp:inline distT="0" distB="0" distL="0" distR="0"><wp:extent cx="${cx}" cy="${cy}"/><wp:docPr id="${id}" name="hinh${id}"/><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:pic><pic:nvPicPr><pic:cNvPr id="${id}" name="hinh${id}.png"/><pic:cNvPicPr/></pic:nvPicPr><pic:blipFill><a:blip r:embed="${rel}"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill><pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${cx}" cy="${cy}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r>`;
};

// images: { logo, qr } là ảnh PNG; qrMm là cạnh mã QR.
export function noticeDocx(m, { logo = null, qr = null, qrMm = 23 } = {}) {
  const logoW = logo ? 1190 : 0;
  const orgCell = para(run(m.orgName.toLocaleUpperCase('vi'), { b: true, size: 14, spacing: 8 })) + (m.contact ? para(run(m.contact, { size: 9.5 })) : '');
  const header = table(logo ? [logoW, TEXT_W - logoW] : [TEXT_W], [(logo ? cell(logoW, para(picture(1, 'rIdLogo', 16, 16))) : '') + cell(TEXT_W - logoW, orgCell)]);
  const strip = [2115, 2644, 2538, 2115];
  const contract = table(strip, [m.cells.map(([label, value], i) => cell(strip[i], para(run(label.toLocaleUpperCase('vi'), { size: 9 }), { after: 40 }) + para(run(value, { b: true, size: 11.5 })), { top: 'single', bottom: 'single', left: i ? 'single' : undefined, padLeft: i ? 160 : 0, pad: 120 })).join('')]);
  const amounts = [520, TEXT_W - 520 - 2600, 2600];
  const amountRow = (l) => {
    const main = l.kind === 'main';
    const value = (size, b) => para(run(l.value, { b, size }), { align: 'right' });
    if (l.kind === 'sub') {
      const label = para(run(l.label, { size: 10.5 }));
      return (m.type === 'due' ? cell(amounts[0], para('')) + cell(amounts[1], label) : cell(amounts[0] + amounts[1], label, { span: 2 })) + cell(amounts[2], value(10.5, false));
    }
    if (main) return cell(amounts[0], para(run(l.no, { b: true, size: 11.5 })), { pad: 40 }) + cell(amounts[1], para(run(l.label, { b: true, size: 11.5 })), { pad: 40 }) + cell(amounts[2], value(11.5, true), { pad: 40 });
    if (l.inline) return cell(TEXT_W, para(run(`${l.label}  `, { b: true, size: 11.5 }) + run(l.value, { b: true, size: 14 })), { span: 3, pad: 90 });
    const top = m.lines.length > 1 ? 'single' : undefined;
    return cell(amounts[0] + amounts[1], para(run(l.label, { b: true, size: 11.5 })), { top, span: 2, pad: 90 }) + cell(amounts[2], value(14, true), { top, pad: 90 });
  };
  const statement = table(amounts, [
    ...m.lines.map(amountRow),
    cell(TEXT_W, para(run('Bằng chữ: ', { b: true }) + run(m.words, { i: true })), { span: 3, pad: 60 }),
  ]);
  const half = TEXT_W / 2;
  const signs = table([half, half], [m.signs.map(([role, note]) => cell(half, para(run(role, { b: true, size: 10.5, spacing: 14 }), { align: 'center' }) + para(run(note, { i: true, size: 10 }), { align: 'center', after: 1450 }))).join('')]);
  let pay = '';
  if (m.pay && qr) {
    const grid = [Math.round((qrMm + 5) * 56.7), 1500, 4200];
    const info = (content, width) => cell(width, content);
    const rows = m.pay.rows.map(([label, value, cls]) => [label, value, cls]);
    const float = '<w:tblpPr w:vertAnchor="margin" w:horzAnchor="margin" w:tblpXSpec="left" w:tblpYSpec="bottom"/>';
    const merged = (first) => `<w:tc><w:tcPr><w:tcW w:w="${grid[0]}" w:type="dxa"/><w:vMerge${first ? ' w:val="restart"' : ''}/><w:vAlign w:val="center"/></w:tcPr>${para(first ? picture(2, 'rIdQr', qrMm, qrMm) : '')}</w:tc>`;
    const rule = cell(grid[0] + grid[1], para(''), { top: 'single', span: 2, pad: 40 }) + cell(grid[2], para(''));
    pay = table(grid, [
      rule,
      merged(true) + cell(grid[1] + grid[2], para(run('QUÉT MÃ ĐỂ THANH TOÁN', { b: true, size: 7.5, spacing: 20 })), { span: 2 }),
      ...rows.map(([label, value, cls]) => merged(false) + info(para(run(label, { i: true, size: 8 })), grid[1]) + info(para(run(value, { b: !!cls, size: cls === 'k amt' ? 9.5 : 8 })), grid[2])),
    ], float);
  }
  const body = [
    header,
    para('', { border: 'double', after: 120 }),
    para(run(m.number, { size: 10.5 }) + '<w:r><w:tab/></w:r>' + run(m.when, { i: true, size: 10.5 }), { tab: TEXT_W, before: 120, after: 280 }),
    para(run(m.title, { b: true, size: 16.5, spacing: 26 }), { align: 'center' }),
    para(run(`Hợp đồng tín dụng số ${m.code}`, { i: true, size: 11.5 }), { align: 'center', before: 60, after: 280 }),
    para(run(m.to, { b: true })),
    para(run(m.address), { after: 200 }),
    contract,
    para('', { after: 40 }),
    statement,
    para('', { after: 40 }),
    ...m.paragraphs.map((runs) => para(runs.map((x) => run(x.t, { b: x.b })).join(''), { align: 'both', after: 160 })),
    signs,
    ...(pay ? [para(''), pay] : []),
    para(''),
  ].join('');
  const document = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document ${NS}><w:body>${body}<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="680" w:right="1247" w:bottom="567" w:left="1247" w:header="0" w:footer="0" w:gutter="0"/></w:sectPr></w:body></w:document>`;
  const styles = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:styles ${NS}><w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="Times New Roman" w:hAnsi="Times New Roman" w:cs="Times New Roman" w:eastAsia="Times New Roman"/><w:sz w:val="22"/><w:lang w:val="vi-VN"/></w:rPr></w:rPrDefault><w:pPrDefault><w:pPr><w:spacing w:after="0" w:line="247" w:lineRule="auto"/></w:pPr></w:pPrDefault></w:docDefaults></w:styles>`;
  const rel = (id, type, target) => `<Relationship Id="${id}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/${type}" Target="${target}"/>`;
  const rels = (items) => `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${items}</Relationships>`;
  return zipStore([
    { name: '[Content_Types].xml', data: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Default Extension="png" ContentType="image/png"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/><Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/></Types>' },
    { name: '_rels/.rels', data: rels(rel('rId1', 'officeDocument', 'word/document.xml')) },
    { name: 'word/document.xml', data: document },
    { name: 'word/styles.xml', data: styles },
    { name: 'word/_rels/document.xml.rels', data: rels(rel('rIdStyles', 'styles', 'styles.xml') + (logo ? rel('rIdLogo', 'image', 'media/logo.png') : '') + (pay ? rel('rIdQr', 'image', 'media/qr.png') : '')) },
    ...(logo ? [{ name: 'word/media/logo.png', data: logo }] : []),
    ...(pay ? [{ name: 'word/media/qr.png', data: qr }] : []),
  ]);
}

async function wordImages(doc, model) {
  const view = doc.defaultView;
  const images = {};
  const img = doc.querySelector('img.logo');
  if (img && !img.hidden && img.complete && img.naturalWidth) {
    const canvas = doc.createElement('canvas');
    canvas.width = canvas.height = 240;
    const k = Math.min(240 / img.naturalWidth, 240 / img.naturalHeight);
    canvas.getContext('2d').drawImage(img, (240 - img.naturalWidth * k) / 2, (240 - img.naturalHeight * k) / 2, img.naturalWidth * k, img.naturalHeight * k);
    images.logo = await canvasBytes(canvas, 'image/png');
  }
  const svg = model.pay && doc.querySelector('.pay svg');
  if (svg) {
    const size = svg.viewBox.baseVal.width;
    const canvas = doc.createElement('canvas');
    canvas.width = canvas.height = size * 10;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.scale(10, 10);
    ctx.fillStyle = '#000';
    for (const path of svg.querySelectorAll('path')) ctx.fill(new view.Path2D(path.getAttribute('d')));
    images.qr = await canvasBytes(canvas, 'image/png');
    images.qrMm = parseFloat(svg.style.width) || 23;
  }
  return images;
}

// Tên file: Họ tên người vay_loại giấy_số hợp đồng_ngày lập.
export function noticeFileName(model, ext, date = model.asOf || new Date()) {
  const p = (n) => String(n).padStart(2, '0');
  const kind = model.type !== 'due' ? 'Thong-bao-nop-lai' : model.overdue ? 'Thong-bao-qua-han' : 'Giay-bao-den-han';
  const name = String(model.name || '').normalize('NFC').replace(/[\\/:*?"<>|\u0000-\u001f]+/g, ' ').replace(/\s+/g, ' ').replace(/^[. ]+/, '').slice(0, 80).trim();
  const code = model.code.replace(/[^A-Za-z0-9]+/g, '-').replace(/^-|-$/g, '');
  const base = [name, kind, `HDTD-${code}`, `${date.getFullYear()}${p(date.getMonth() + 1)}${p(date.getDate())}`].filter(Boolean).join('_');
  return ext ? `${base}.${ext}` : base;
}

// Điện thoại mở bảng Chia sẻ (nếu nhận loại file này), còn lại tải xuống.
async function saveFile(view, bytes, name, mime) {
  const file = new view.File([bytes], name, { type: mime });
  if (view.matchMedia?.('(pointer: coarse)').matches && view.navigator.canShare?.({ files: [file] })) {
    try { await view.navigator.share({ files: [file] }); return; }
    catch (e) { if (e?.name === 'AbortError') return; }
  }
  const url = view.URL.createObjectURL(file);
  const a = view.document.createElement('a');
  a.href = url;
  a.download = name;
  view.document.body.append(a);
  a.click();
  a.remove();
  view.setTimeout(() => view.URL.revokeObjectURL(url), 60000);
}

const DOCX_MIME = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';

export function bindNoticeExport(page, model, onExport) {
  const doc = page.document;
  const note = doc.querySelector('.toolbar span');
  for (const [act, ext, mime, label] of [['pdf', 'pdf', 'application/pdf', 'PDF'], ['word', 'docx', DOCX_MIME, 'Word']]) {
    const button = doc.querySelector(`.toolbar button[data-act="${act}"]`);
    button?.addEventListener('click', async () => {
      button.disabled = true;
      try {
        await doc.fonts?.ready;
        const bytes = act === 'pdf' ? await noticePdf(doc, `${model.title} - HĐTD ${model.code}`) : noticeDocx(model, await wordImages(doc, model));
        await saveFile(page, bytes, noticeFileName(model, ext), mime);
        onExport?.(label);
      } catch (e) {
        console.error(e);
        if (note) note.textContent = `Không tạo được file ${label}, hãy thử lại.`;
      } finally {
        button.disabled = false;
      }
    });
  }
}
