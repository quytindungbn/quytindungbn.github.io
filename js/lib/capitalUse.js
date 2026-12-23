// Thanh "Sử dụng vốn" ở mục Cơ cấu của Quản trị: nguồn vốn đang nằm ở đâu (docs mục 10.198 – 10.201).
// Dưới 0,01 tỷ thì ghi bằng triệu để không hiện "0,00 tỷ".
const ty = (value) => (value > 0 && value < 1e7
  ? `${(value / 1e6).toLocaleString('vi-VN', { maximumFractionDigits: 1 })} triệu`
  : `${(value / 1e9).toLocaleString('vi-VN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} tỷ`);
const pc = (value) => (value > 0 && value < 0.05 ? '&lt;0,1%' : `${value.toFixed(1).replace('.', ',')}%`);

export function capitalUseParts(figures) {
  const f = figures || {};
  const provision = f.totalProvision ?? Number(f.generalProvision) + Number(f.specificProvision);
  const total = Number(f.assets);
  // Số liệu nạp trước 1.0.113 chưa có accruedAll, otherFunds.
  const funds = Number(f.otherFunds ?? 0);
  const cash = Number(f.cash) + funds;
  const tctd = Number(f.tctdDeposits);
  const loans = Number(f.grossLoans) - Number(provision);
  const accrued = Number(f.accruedAll ?? f.accruedReceivables);
  // Phần còn lại = TSCĐ sau hao mòn, vốn góp, phải thu nội bộ, tài sản khác (đúng dòng gộp ở ô Cơ cấu tài sản).
  const rest = total - cash - tctd - loans - accrued;
  const property = Math.abs(rest) < 1000 ? 0 : rest;
  if (!(total > 0) || ![cash, tctd, loans, accrued, property].every((v) => Number.isFinite(v) && v >= 0)) return null;
  // Lãi phải thu chưa thành tiền nên không đưa vào thanh, cả ở tổng.
  const used = loans + property;
  const left = tctd + cash;
  const internal = Math.min(Math.max(Number(f.internalReceivables) || 0, 0), property);
  return used + left > 0 ? { total: used + left, loans, internal, property: property - internal, tctd, cash, funds, used, left } : null;
}

export function capitalUseHtml(figures) {
  const p = capitalUseParts(figures);
  if (!p) return '';
  const share = (value) => (value / p.total) * 100;
  const leftShare = Math.round(share(p.left) * 10) / 10;
  const call = (value, name, color, kind) => `<span class="bs-use-call is-${kind}" style="--l:${color}"><span>${name}<small><span>${ty(value)}</span><span class="sep"> · </span><span>${pc(share(value))}</span></small></span></span>`;
  const segment = (side, value, color, inner, className = '') => (value > 0
    ? `<i data-side="${side}"${className ? ` class="${className}"` : ''} style="flex:${share(value).toFixed(3)} 1 0;background:${color}">${inner}</i>` : '');
  // Đoạn lớn ghi chữ bên trong; hẹp quá thì fitCapitalUse đổi sang đường dẫn kèm sẵn.
  const big = (side, value, color, name, prefix = '') => segment(side, value, color, `<span class="nm"><strong>${prefix ? `<u>${prefix} </u>` : ''}${name}</strong><small>${ty(value)}</small></span><span class="pc">${pc(share(value))}</span>${call(value, prefix ? `${prefix} ${name}` : name, color, 'low')}`, 'is-big');
  return `<section class="bs-use">
    <div class="bs-use-top"><h3>Sử dụng vốn</h3><span>Nguồn vốn thực tế <b>${ty(p.total)} đ</b></span></div>
    <div class="bs-use-bar">
      ${big('used', p.loans, '#0c4a3f', 'Cho vay')}
      ${segment('used', p.internal, '#9dbcb1', call(p.internal, 'Phải thu nội bộ', '#7fa597', 'used'))}
      ${segment('used', p.property, '#4d8474', call(p.property, 'Tài sản, vốn góp', '#4d8474', 'used'))}
      ${big('left', p.tctd, '#b08d3c', 'TCTD', 'Gửi')}
      ${segment('left', p.cash, '#dcc27d', call(p.cash, p.funds > 0 ? 'Tiền mặt, gửi NHNN' : 'Tiền mặt', '#c7a95a', 'low'))}
    </div>
    <div class="bs-use-brk">
      <div class="is-used" data-side="used" style="flex:${share(p.used).toFixed(3)} 1 0"><b>${pc(100 - leftShare)}</b>đã sử dụng<u> · </u>${ty(p.used)}</div>
      <div class="is-left" data-side="left" style="flex:${share(p.left).toFixed(3)} 1 0"><b>${pc(leftShare)}</b>còn lại<u> · </u>${ty(p.left)}</div>
    </div>
  </section>`;
}

const hits = (a, b) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;

// Chữ trong đoạn thanh có rộng hơn đoạn đó không.
function tooWide(segment) {
  const style = getComputedStyle(segment);
  const widths = [...segment.querySelectorAll(':scope > .nm, :scope > .pc')].map((e) => e.getBoundingClientRect().width).filter(Boolean);
  const content = style.flexDirection === 'row'
    ? widths.reduce((sum, w) => sum + w, 0) + (widths.length - 1) * (parseFloat(style.columnGap) || 0)
    : Math.max(0, ...widths);
  return content + parseFloat(style.paddingLeft) + parseFloat(style.paddingRight) > segment.clientWidth + 1;
}

// Dàn theo bề rộng thật: chữ trong đoạn, hướng và độ cao của từng nhãn đường dẫn.
export function fitCapitalUse(box) {
  const bar = box.querySelector('.bs-use-bar');
  if (!bar || !bar.clientWidth) return;
  bar.style.marginTop = '';
  bar.classList.remove('is-tall');
  for (const segment of bar.querySelectorAll('i.is-big')) {
    segment.classList.remove('is-stack', 'is-three', 'is-out');
    for (const step of ['is-stack', 'is-three', 'is-out']) if (tooWide(segment)) segment.classList.add(step);
  }
  if (bar.querySelector('i.is-three:not(.is-out)')) bar.classList.add('is-tall');
  const card = box.getBoundingClientRect();
  const calls = [...bar.querySelectorAll('.bs-use-call')].filter((c) => c.getClientRects().length);
  for (const call of calls) { call.style.height = ''; call.classList.remove('flip'); }
  const flipped = new Set(calls.filter((c) => c.firstElementChild.getBoundingClientRect().left < card.left + 4));
  // Hai nhãn bên đã sử dụng đứng sát nhau nên phải quay cùng một phía.
  const pair = calls.filter((c) => c.classList.contains('is-used'));
  if (pair.some((c) => flipped.has(c))) pair.forEach((c) => flipped.add(c));
  flipped.forEach((c) => c.classList.add('flip'));
  // Để đường dẫn không cắt chữ: nhãn quay trái xếp từ trái sang, nhãn quay phải xếp từ phải sang.
  const order = [...calls.filter((c) => !flipped.has(c)), ...calls.filter((c) => flipped.has(c)).reverse()];
  const placed = [];
  for (const call of order) {
    const label = call.firstElementChild;
    let height = Math.max(parseFloat(getComputedStyle(call).height), label.offsetHeight - 7);
    for (let i = 0; i < 6; i++) {
      call.style.height = `${height}px`;
      const r = label.getBoundingClientRect();
      if (!placed.some((o) => hits(r, o.label) || hits(r, o.stem))) break;
      height += label.offsetHeight + 3;
    }
    const stem = call.getBoundingClientRect();
    // chừa hở 4px hai bên đường dẫn để chữ nhãn sau không dính sát
    placed.push({ label: label.getBoundingClientRect(), stem: { left: stem.left - 4, right: stem.right + 4, top: stem.top, bottom: stem.bottom } });
  }
  // Ngoặc bám đúng mép các đoạn; chia theo flex thì lệch khi đoạn quá nhỏ.
  for (const brk of box.querySelectorAll('.bs-use-brk [data-side]')) {
    const segments = bar.querySelectorAll(`:scope > i[data-side="${brk.dataset.side}"]`);
    if (!segments.length) continue;
    const from = segments[0].getBoundingClientRect().left;
    brk.style.setProperty('--a', `${from - brk.getBoundingClientRect().left}px`);
    brk.style.setProperty('--w', `${segments[segments.length - 1].getBoundingClientRect().right - from}px`);
  }
  // Nhãn được nằm ngang hàng tiêu đề nhưng không được đè chữ hay ra khỏi khung.
  const heads = [...box.querySelectorAll('.bs-use-top > *')].map((e) => e.getBoundingClientRect());
  let push = 0;
  for (const { label: r } of placed) {
    push = Math.max(push, card.top + 3 - r.top, ...heads.filter((h) => r.left < h.right && h.left < r.right).map((h) => h.bottom + 2 - r.top));
  }
  if (push > 0) bar.style.marginTop = `${parseFloat(getComputedStyle(bar).marginTop) + push}px`;
}

export function mountCapitalUse(root) {
  const box = root.querySelector?.('.bs-use');
  if (!box) return;
  let width = -1;
  const fit = () => fitCapitalUse(box);
  globalThis.document?.fonts?.ready?.then(fit);
  if (typeof ResizeObserver !== 'function') { fit(); return; }
  new ResizeObserver(() => {
    if (box.clientWidth === width) return;
    width = box.clientWidth;
    fit();
  }).observe(box);
}
