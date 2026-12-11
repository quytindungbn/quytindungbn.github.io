import * as S from '../../state.js';
import { vnNow } from '../../lib/vnTime.js';
import { icon } from '../../icons.js';
import { toast } from '../../components/toast.js';
import { escapeHtml } from '../../utils.js';
import { rateIso, rateNext, rateLast, rateAfter, rateSame, rateActive, rateFrameStart, rateTableAt, rateClassOf, rateUnpaidBefore } from '../../lib/rateAdjust.js';
import { isoToVi, nextDayIso, parseMonthsText, ratePeriods } from '../../lib/rateTable.js';

const PRESETS = [3, 6, 12, 24];
const FIXED_PRESETS = [6, 12, 24];

function chipOf(contract) {
  const cfg = S.getRateConfig();
  const chip = S.contractRateChip(contract);
  if (chip.kind === 'fixed') return { kind: 'fixed', html: `<i class="rr-chip fixed">${icon('lock')}Cố định</i>`, open: false };
  if (chip.kind === 'done') return { kind: 'done', html: `<i class="rr-chip done">${icon('checkCircle')}<span><span class="lg">Đã điều chỉnh </span>${isoToVi(chip.last.date)}</span></i>`, open: true };
  if (chip.kind === 'soon') return { kind: 'soon', html: `<i class="rr-chip soon">${icon('clock')}<span><span class="lg">Điều chỉnh </span>${isoToVi(chip.next.date)}</span></i>`, open: true };
  if (!cfg || !cfg.enabled || !cfg.table.length) return { kind: 'none', html: '', open: false };
  if (contract.rateAdjustOff) return { kind: 'off', html: `<i class="rr-chip fixed">${icon('lock')}<span>Tắt <span class="lg">điều chỉnh</span></span></i>`, open: true };
  return { kind: 'end', html: `<i class="rr-chip fixed">${icon('clock')}<span>Hết <span class="lg">kỳ điều chỉnh</span></span></i>`, open: true };
}

export function rateRowHtml(contract) {
  const chip = chipOf(contract);
  const canEdit = S.canEditRates();
  const clickable = chip.open && (canEdit || S.canViewRatePeriods());
  const attrs = clickable ? ` role="button" tabindex="0" aria-expanded="false" aria-controls="rr-slot" title="${canEdit ? 'Bấm để xem hoặc đổi kỳ điều chỉnh lãi suất' : 'Bấm để xem các kỳ lãi suất'}"` : '';
  return `<div class="oc-line rr k-${chip.kind}${clickable ? ' is-btn' : ''}" id="rr-row"${attrs}><span>Lãi suất${chip.html}</span><b${S.contractLateRate(contract) ? ' title="Lãi suất quá hạn đã áp trong file (150% mức trong hạn), chỉ dùng cho các ngày quá hạn"' : ''}>${contract.interestRate}%/năm</b></div><div id="rr-slot"></div>`;
}

const SEG_MIN_LABEL = 7; // % chiều rộng thanh tối thiểu để ghi lãi trên một đoạn
const SEG_MIN_DATE = 11; // % khoảng cách tối thiểu giữa hai ngày ghi dưới thanh

// Thanh thời hạn trên máy tính (từ 900px): ghi lãi suất trên từng đoạn và ngày ngay điểm đổi lãi. Điện thoại / máy tính bảng giữ nguyên
// (CSS ẩn các phần này). Hợp đồng chỉ có MỘT mức lãi suất cho cả kỳ hạn (không có mốc điều chỉnh, tắt điều chỉnh, sổ tiết kiệm...)
// thì ghi mức đó chính giữa phía trên cả thanh; không có kỳ hạn hợp lệ thì trả về ''.
export function termSegmentsHtml(contract) {
  const today = rateIso(vnNow());
  const periods = ratePeriods(contract, S.getRateConfig(), today);
  const start = rateIso(contract.disbursedDate);
  const end = rateIso(contract.dueDate);
  if (!start || !end || end <= start) return '';
  if (periods.length < 2) {
    const rate = periods.length ? periods[0].rate : Number(contract.interestRate);
    if (!(rate > 0)) return '';
    const current = periods.length ? periods[0].current : start <= today && today <= end;
    return `<span class="sg${current ? ' now' : ''}" style="left:0%;width:100%">${rate}%</span>`;
  }
  const ms = (iso) => Date.parse(`${iso}T00:00:00Z`);
  const pct = (iso) => Math.max(0, Math.min(100, ((ms(iso) - ms(start)) / (ms(end) - ms(start))) * 100));
  const keyOf = (p) => (p.known ? String(p.rate) : '?');
  // Mỗi đoạn một nhãn lãi suất. Chỉ khi có đoạn quá hẹp (hợp đồng dài, kỳ ngắn) mới gộp các đoạn liền nhau cùng mức thành một nhãn.
  const roomy = periods.every((p) => pct(p.to) - pct(p.from) >= SEG_MIN_LABEL);
  const runs = [];
  for (const p of periods) {
    const last = runs[runs.length - 1];
    if (!roomy && last && last.key === keyOf(p)) { last.to = p.to; last.current = last.current || p.current; }
    else runs.push({ key: keyOf(p), known: p.known, rate: p.rate, from: p.from, to: p.to, current: p.current });
  }
  let html = '';
  for (const r of runs) {
    const left = pct(r.from);
    const width = pct(r.to) - left;
    if (width < SEG_MIN_LABEL) continue;
    html += `<span class="sg${r.known ? '' : ' q'}${r.current ? ' now' : ''}" style="left:${left.toFixed(2)}%;width:${width.toFixed(2)}%">${r.known ? `${r.rate}%` : '?'}</span>`;
  }
  const marks = periods.slice(1).map((p, i) => ({ date: p.mark, at: pct(p.mark), change: keyOf(p) !== keyOf(periods[i]) }));
  const shown = [];
  for (const i of [...marks.keys()].sort((a, b) => (marks[b].change - marks[a].change) || (a - b))) {
    if (shown.every((j) => Math.abs(marks[j].at - marks[i].at) >= SEG_MIN_DATE)) shown.push(i);
  }
  marks.forEach((m, i) => {
    html += `<s class="mk" style="left:${m.at.toFixed(2)}%" title="Điều chỉnh lãi suất: ${isoToVi(m.date)}"></s>`;
    if (shown.includes(i)) html += `<span class="dt" style="left:${m.at.toFixed(2)}%">${isoToVi(m.date)}</span>`;
  });
  return html;
}

export function termMarkerHtml(contract) {
  const chip = S.contractRateChip(contract);
  const next = chip.next;
  if (!next || chip.kind === 'fixed' || chip.kind === 'off') return '';
  const start = rateIso(contract.disbursedDate);
  const end = rateIso(contract.dueDate);
  if (!start || !end || end <= start) return '';
  const ms = (iso) => Date.parse(`${iso}T00:00:00Z`);
  const pct = Math.max(0, Math.min(100, ((ms(next.date) - ms(start)) / (ms(end) - ms(start))) * 100));
  return `<s class="rcm" style="--x:${pct.toFixed(1)}%" title="Lần điều chỉnh lãi suất tới: ${isoToVi(next.date)}"></s>`;
}

function passedContext(contract, draft, cfg, today) {
  const fixed = draft.off ? 0 : (draft.fixed || 0);
  const base = { ...contract, rateAdjustMonths: draft.months, rateAdjustOff: false, rateFixedMonths: fixed || null };
  const frame = rateActive(base, cfg) ? rateFrameStart(base, cfg, today) : '';
  const paid = rateIso(contract.interestPaidUntil);
  const marked = !!frame && frame > rateIso(contract.disbursedDate);
  return { base, frame, paid, straddle: marked && !!paid && paid < frame };
}

// Danh sách các kỳ lãi suất (ngày – ngày: lãi suất); dùng chung cho bảng chỉnh của quản trị toàn quyền và bảng chỉ xem của nhân viên.
function periodListHtml(probe, draft, cfg, today) {
  const periods = draft.off ? [] : ratePeriods(probe, cfg, today);
  if (!periods.length) return '';
  const fixed = draft.fixed || 0;
  return `<div><div class="rp-lb"><span>Các kỳ lãi suất</span><em>${fixed ? `cố định ${fixed} tháng, sau đó mỗi ${draft.months} tháng` : `mỗi ${draft.months} tháng`}</em></div><ul class="rp-pl">${periods.map((p) => `<li${p.current ? ' class="cur"' : ''}><span>${isoToVi(p.from)} – ${isoToVi(p.to)}:</span> <b${p.known ? '' : ' class="q"'}>${p.known ? `${p.rate}%` : '?'}</b></li>`).join('')}</ul></div>`;
}

// Bảng chỉ xem cho tài khoản không toàn quyền: chỉ có danh sách kỳ lãi suất, không có công tắc, nút chọn tháng hay nút Lưu.
function viewHtml(contract) {
  const cfg = S.getRateConfig();
  const today = rateIso(vnNow());
  const draft = { months: contract.rateAdjustMonths || (cfg && cfg.defaultMonths) || 6, off: !!contract.rateAdjustOff, fixed: contract.rateFixedMonths || 0 };
  const list = periodListHtml(passedContext(contract, draft, cfg, today).base, draft, cfg, today);
  const note = (text) => `<p class="rp-note">${icon('info')}<span>${text}</span></p>`;
  const body = list
    ? list + (list.includes(' class="q"') ? note('Dấu <b>?</b> là kỳ chưa tới mốc điều chỉnh, chưa biết mức lãi suất mới.') : '')
    : note(draft.off ? 'Hợp đồng này giữ lãi suất trong file, không tự điều chỉnh.' : 'Chưa có kỳ lãi suất nào để hiển thị.');
  return `<div class="rp ro"><div class="rp-hd"><span class="rp-ic">${icon('percent')}</span><strong>Điều chỉnh lãi suất</strong><span class="rp-tag">Chỉ xem</span></div><div class="rp-bd">${body}</div></div>`;
}

function panelHtml(contract, draft) {
  const cfg = S.getRateConfig();
  const today = rateIso(vnNow());
  const fixed = draft.off ? 0 : (draft.fixed || 0);
  const ctx = passedContext(contract, draft, cfg, today);
  const probe = ctx.base;
  const next = rateNext(probe, cfg, today);
  const last = rateLast(probe, cfg, today);
  const recent = last && Date.parse(`${today}T00:00:00Z`) - Date.parse(`${last.date}T00:00:00Z`) <= 30 * 86400000;
  const typeName = next && next.cls === 'secured' ? 'Có TSBĐ' : 'Không TSBĐ';
  const done = !draft.off && !!last && (recent || rateUnpaidBefore(probe, last));
  const nowRate = rateAfter(contract, cfg, today); // mức TRONG HẠN hiện tại (S.contractRate có thể là lãi quá hạn đã áp trong file, không dùng để so sánh ở đây)
  const probeRate = draft.off ? Number(contract.interestRate) : rateAfter(probe, cfg, today);
  const willChange = !rateSame(probeRate, nowRate);
  // Hệ thống tự dò Bảng lãi suất cho các ngày trước mốc (không còn nhập tay). Báo khi lãi file khác bảng tại mốc, khi Bảng lãi suất
  // chưa có mức cho thời điểm trước mốc (đành tính cả kỳ theo lãi trong file), hoặc khi bảng không đổi lãi nên hợp đồng giữ nguyên lãi.
  let passedNote = '';
  if (!draft.off && !done && ctx.straddle) {
    const cls = rateClassOf(probe);
    const table = rateTableAt(cfg, ctx.frame, cls);
    const since = rateFrameStart(probe, cfg, ctx.paid);
    const older = rateTableAt(cfg, since, cls);
    if (table && !rateSame(table, probeRate)) {
      passedNote = `Mốc <b>${isoToVi(ctx.frame)}</b> đã qua nhưng khách mới trả lãi đến <b>${isoToVi(ctx.paid)}</b>: đang tính theo lãi trong file <b>${probeRate}%</b> (Bảng lãi suất tại mốc là <b>${table}%</b>).`;
    } else if (older == null) {
      if (!fixed) passedNote = `Mốc <b>${isoToVi(ctx.frame)}</b> đã qua, khách mới trả lãi đến <b>${isoToVi(ctx.paid)}</b>: Bảng lãi suất chưa có mức từ <b>${isoToVi(since)}</b> trở về trước nên đang tính cả kỳ chưa trả theo lãi trong file <b>${probeRate}%</b>. Thêm mức đó vào Bảng lãi suất thì hệ thống tự tính.`;
    }
  }
  const stat = (cls, label, big, sub) => `<div class="rp-st${cls}"><small>${label}</small><b>${big}</b><i>${sub}</i></div>`;
  let stats = '';
  let note = '';
  if (!draft.off) {
    if (done) {
      stats = stat('', 'Lần vừa rồi', isoToVi(last.date), `${last.oldRate}% → ${last.newRate}%/năm`)
        + stat(' hl', 'Lần tới', next ? isoToVi(next.date) : '—', next ? (next.fixed ? `hết kỳ cố định ${next.months} tháng` : `mỗi ${next.months} tháng`) : 'không còn trong hạn hợp đồng');
    } else if (next) {
      stats = stat('', 'Lần tới', isoToVi(next.date), next.fixed ? `hết kỳ cố định ${next.months} tháng · còn ${next.daysLeft} ngày` : `còn ${next.daysLeft} ngày`)
        + stat(' hl', `Mức mới · ${typeName}`, next.newRate ? `${next.newRate}<em>%/năm</em>` : '—', next.newRate ? 'theo Bảng lãi suất' : 'chưa có mức trong Bảng lãi suất');
    }
  } else {
    note = 'Đang tắt: hợp đồng này giữ lãi suất trong file, không tự điều chỉnh.';
  }
  const custom = !PRESETS.includes(draft.months) || draft.other;
  const chips = PRESETS.map((n) => `<button type="button" class="${draft.months === n && !draft.other ? 'on' : ''}" data-rp-m="${n}">${n}</button>`).join('')
    + `<button type="button" class="${custom ? 'on' : ''}" data-rp-other>Khác</button>`
    + (custom ? `<span class="rp-oth"><input data-rp-custom inputmode="numeric" maxlength="3" value="${draft.months}" aria-label="Số tháng điều chỉnh"/><em>tháng</em></span>` : '');
  const fixedCustom = fixed > 0 && (!FIXED_PRESETS.includes(fixed) || draft.fixedOther);
  const fixedChips = `<button type="button" class="${!fixed && !draft.fixedOther ? 'on' : ''}" data-rp-f="0">Không</button>`
    + FIXED_PRESETS.map((n) => `<button type="button" class="${fixed === n && !draft.fixedOther ? 'on' : ''}" data-rp-f="${n}">${n}</button>`).join('')
    + `<button type="button" class="${fixedCustom ? 'on' : ''}" data-rp-f-other>Khác</button>`
    + (fixedCustom ? `<span class="rp-oth"><input data-rp-fixed-custom inputmode="numeric" maxlength="3" value="${fixed}" aria-label="Số tháng cố định lãi suất"/><em>tháng</em></span>` : '');
  const fixedRow = `<div><div class="rp-lb"><span>Cố định lãi suất trong bao nhiêu tháng đầu</span><em>chỉ khi cần</em></div><div class="rp-chips">${fixedChips}</div></div>`;
  const periodsHtml = periodListHtml(probe, draft, cfg, today);
  return `<div class="rp ${done ? 'done' : ''}">
    <div class="rp-hd"><span class="rp-ic">${icon(done ? 'checkCircle' : 'percent')}</span><strong>${done ? 'Đã điều chỉnh lãi suất' : 'Điều chỉnh lãi suất tự động'}</strong>
      <label class="rt-sw"><input type="checkbox" data-rp-on ${draft.off ? '' : 'checked'} aria-label="Bật điều chỉnh lãi suất cho hợp đồng này"/><i></i></label></div>
    <div class="rp-bd">
      ${stats ? `<div class="rp-sts">${stats}</div>` : ''}
      ${draft.off ? '' : fixedRow}
      ${draft.off ? '' : `<div><div class="rp-lb"><span>${fixed ? 'Sau đó, mỗi bao nhiêu tháng' : 'Mỗi bao nhiêu tháng kể từ ngày vay'}</span><em>mặc định ${cfg ? cfg.defaultMonths : 6}</em></div><div class="rp-chips">${chips}</div></div>`}
      ${periodsHtml}
      ${passedNote ? `<p class="rp-note">${icon('info')}<span>${passedNote}</span></p>` : ''}
      ${note ? `<p class="rp-note">${icon('info')}<span>${note}</span></p>` : ''}
      ${willChange ? `<p class="rp-warn">${icon('clock')}<span>Bấm <b>Lưu</b> sẽ đổi ngay lãi suất hợp đồng này từ <b>${nowRate}%</b> sang <b>${probeRate}%</b>${!draft.off && last ? ` (kỳ <b>${isoToVi(last.date)}</b> đã qua)` : ''}; tiền lãi chưa thanh toán tính lại theo đó.</span></p>` : ''}
      ${draft.error ? `<p class="rp-err" role="alert">${draft.error}</p>` : ''}
      <div class="rp-ft"><button type="button" class="btn btn-outline btn-sm" data-rp-cancel>Hủy</button><button type="button" class="btn btn-primary btn-sm" data-rp-save>Lưu</button></div>
    </div></div>`;
}

export function mountContractRate(sheet, contract, { onChange } = {}) {
  const wrap = sheet.querySelector('#rr-wrap');
  if (!wrap) return;
  let draft = null;
  let busy = false;
  const row = () => wrap.querySelector('#rr-row');
  const slot = () => wrap.querySelector('#rr-slot');
  const redraw = () => { wrap.innerHTML = rateRowHtml(contract); };
  const defaultMonths = () => S.getRateConfig()?.defaultMonths || 6;

  function open() {
    draft = { months: contract.rateAdjustMonths || defaultMonths(), off: !!contract.rateAdjustOff, other: false, fixed: contract.rateFixedMonths || 0, fixedOther: false, error: '', readOnly: !S.canEditRates() };
    row().classList.add('open'); row().setAttribute('aria-expanded', 'true');
    slot().innerHTML = paint();
  }
  function close() {
    draft = null;
    const r = row();
    if (r) { r.classList.remove('open'); r.setAttribute('aria-expanded', 'false'); }
    if (slot()) slot().innerHTML = '';
  }
  let painting = false;
  const paint = () => (draft.readOnly ? viewHtml(contract) : panelHtml(contract, draft));
  const repaint = () => {
    if (painting) return;
    painting = true;
    try { slot().innerHTML = paint(); } finally { painting = false; }
  };
  const toggle = () => { if (!row() || !row().classList.contains('is-btn')) return; if (draft) close(); else open(); };

  async function save() {
    if (busy || !draft || draft.readOnly) return;
    const months = draft.off ? (contract.rateAdjustMonths || null) : draft.months;
    const fixedMonths = draft.off ? (contract.rateFixedMonths || null) : (draft.fixed || null);
    busy = true;
    try {
      await S.saveContractRate(contract.id, { months, off: draft.off, fixedMonths });
      toast('Đã lưu kỳ điều chỉnh lãi suất', 'success');
      draft = null;
      redraw();
      if (onChange) onChange();
    } catch (err) {
      draft.error = err.message || 'Không lưu được, thử lại sau.';
      repaint();
    } finally { busy = false; }
  }

  wrap.addEventListener('click', (e) => {
    const t = e.target;
    if (t.closest('.rp')) {
      if (!draft || draft.readOnly) return;
      const preset = t.closest('[data-rp-m]');
      if (preset) { draft.months = Number(preset.dataset.rpM); draft.other = false; draft.error = ''; repaint(); return; }
      if (t.closest('[data-rp-other]')) { draft.other = true; repaint(); wrap.querySelector('[data-rp-custom]')?.focus(); return; }
      const fixedPreset = t.closest('[data-rp-f]');
      if (fixedPreset) { draft.fixed = Number(fixedPreset.dataset.rpF); draft.fixedOther = false; draft.error = ''; repaint(); return; }
      if (t.closest('[data-rp-f-other]')) { draft.fixedOther = true; if (!draft.fixed) draft.fixed = 12; draft.error = ''; repaint(); wrap.querySelector('[data-rp-fixed-custom]')?.focus(); return; }
      if (t.closest('[data-rp-cancel]')) { close(); return; }
      if (t.closest('[data-rp-save]')) save();
      return;
    }
    if (t.closest('#rr-row')) toggle();
  });
  wrap.addEventListener('change', (e) => {
    if (!draft || draft.readOnly) return;
    if (e.target.matches('[data-rp-on]')) { draft.off = !e.target.checked; draft.error = ''; repaint(); return; }
    if (e.target.matches('[data-rp-custom]')) {
      const m = parseMonthsText(e.target.value);
      if (m == null) { draft.error = 'Số tháng phải từ 1 đến 120.'; repaint(); return; }
      draft.months = m; draft.error = ''; repaint();
    } else if (e.target.matches('[data-rp-fixed-custom]')) {
      const m = parseMonthsText(e.target.value);
      if (m == null) { draft.error = 'Số tháng cố định phải từ 1 đến 120.'; repaint(); return; }
      draft.fixed = m; draft.error = ''; repaint();
    }
  });
  wrap.addEventListener('keydown', (e) => {
    if (e.target.closest('#rr-row') && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); toggle(); }
    else if (draft && e.target.matches('[data-rp-custom], [data-rp-fixed-custom]') && e.key === 'Enter') { e.preventDefault(); e.target.dispatchEvent(new Event('change', { bubbles: true })); }
    else if (draft && e.key === 'Escape' && e.target.closest('.rp')) { e.stopPropagation(); close(); }
  });
}
