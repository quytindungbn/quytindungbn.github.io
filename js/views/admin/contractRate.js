import * as S from '../../state.js';
import { icon } from '../../icons.js';
import { toast } from '../../components/toast.js';
import { escapeHtml } from '../../utils.js';
import { rateIso, rateNext, rateLast, rateAfter, rateSame, rateActive, rateFrameStart, rateTableAt, rateClassOf, ratePlanPrev, rateUnpaidBefore } from '../../lib/rateAdjust.js';
import { isoToVi, nextDayIso, parseMonthsText, parseRateText } from '../../lib/rateTable.js';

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
  const clickable = chip.open && S.canEditRates();
  const attrs = clickable ? ' role="button" tabindex="0" aria-expanded="false" aria-controls="rr-slot" title="Bấm để xem hoặc đổi kỳ điều chỉnh lãi suất"' : '';
  return `<div class="oc-line rr k-${chip.kind}${clickable ? ' is-btn' : ''}" id="rr-row"${attrs}><span>Lãi suất${chip.html}</span><b${S.contractLateRate(contract) ? ' title="Lãi suất quá hạn đã áp trong file (150% mức trong hạn), chỉ dùng cho các ngày quá hạn"' : ''}>${S.contractRate(contract)}%/năm</b></div><div id="rr-slot"></div>`;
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

const prevSavedOf = (contract) => Number(contract.rateInitial) > 0 && !rateSame(contract.rateInitial, contract.interestRate);

function prevContext(contract, draft, cfg, today) {
  const fixed = draft.off ? 0 : (draft.fixed || 0);
  const base = { ...contract, rateAdjustMonths: draft.months, rateAdjustOff: false, rateFixedMonths: fixed || null };
  const frame = rateActive(base, cfg) ? rateFrameStart(base, cfg, today) : '';
  const paid = rateIso(contract.interestPaidUntil);
  const marked = !!frame && frame > rateIso(contract.disbursedDate);
  const straddle = marked && !!paid && paid < frame;
  const saved = prevSavedOf(contract);
  return { base, frame, paid, straddle, saved, show: !draft.off && marked && (straddle || saved) };
}

function panelHtml(contract, draft) {
  const cfg = S.getRateConfig();
  const today = rateIso(new Date());
  const fixed = draft.off ? 0 : (draft.fixed || 0);
  const ctx = prevContext(contract, draft, cfg, today);
  let probe = ctx.base;
  if (ctx.show) {
    const typed = draft.prevOn ? parseRateText(draft.prev) : null;
    const plan = typed ? ratePlanPrev(ctx.base, cfg, today, typed, contract.interestRate) : null;
    if (plan) probe = { ...ctx.base, ...plan };
    else if (!draft.prevOn && ctx.saved) probe = { ...ctx.base, rateInitial: null, rateOverrides: [] };
  }
  const next = rateNext(probe, cfg, today);
  const last = rateLast(probe, cfg, today);
  const recent = last && Date.parse(`${today}T00:00:00Z`) - Date.parse(`${last.date}T00:00:00Z`) <= 30 * 86400000;
  const typeName = next && next.cls === 'secured' ? 'Có TSBĐ' : 'Không TSBĐ';
  const done = !draft.off && !!last && (recent || rateUnpaidBefore(probe, last));
  const nowRate = rateAfter(contract, cfg, today); // mức TRONG HẠN hiện tại (S.contractRate có thể là lãi quá hạn đã áp trong file, không dùng để so sánh ở đây)
  const probeRate = draft.off ? Number(contract.interestRate) : rateAfter(probe, cfg, today);
  const willChange = !rateSame(probeRate, nowRate);
  let passedNote = '';
  if (!draft.off && !done && !draft.prevOn && ctx.straddle) {
    const table = rateTableAt(cfg, ctx.frame, rateClassOf(probe));
    const since = rateFrameStart(probe, cfg, ctx.paid);
    const advice = fixed ? '' : ` Thêm dòng lãi suất cũ (hiệu lực từ <b>${isoToVi(since)}</b> trở về trước) vào Bảng lãi suất để hệ thống tự tính, hoặc`;
    passedNote = table && !rateSame(table, probeRate)
      ? `Mốc <b>${isoToVi(ctx.frame)}</b> đã qua nhưng khách mới trả lãi đến <b>${isoToVi(ctx.paid)}</b>: đang tính theo lãi trong file <b>${probeRate}%</b> (Bảng lãi suất tại mốc là <b>${table}%</b>).`
      : `Mốc <b>${isoToVi(ctx.frame)}</b> đã qua, khách mới trả lãi đến <b>${isoToVi(ctx.paid)}</b>: hệ thống chưa biết lãi các ngày trước mốc nên đang tính cả kỳ chưa trả cùng mức <b>${probeRate}%</b>.${advice}${advice ? ' chọn' : ' Chọn'} "Nhập mức cũ" ở mục bên dưới.`;
  }
  const stat = (cls, label, big, sub) => `<div class="rp-st${cls}"><small>${label}</small><b>${big}</b><i>${sub}</i></div>`;
  let stats = '';
  let note = '';
  if (!draft.off) {
    if (done) {
      stats = stat('', 'Lần vừa rồi', isoToVi(last.date), `${last.oldRate}% → ${last.newRate}%/năm`)
        + stat(' hl', 'Lần tới', next ? isoToVi(next.date) : '—', next ? (next.fixed ? `hết kỳ cố định ${next.months} tháng` : `mỗi ${next.months} tháng`) : 'không còn trong hạn hợp đồng');
      note = `Lãi đến hết <b>${isoToVi(last.date)}</b> tính <b>${last.oldRate}%</b>; từ <b>${isoToVi(nextDayIso(last.date))}</b> tính <b>${last.newRate}%</b>.`;
    } else if (next) {
      const rate = probeRate;
      stats = stat('', 'Lần tới', isoToVi(next.date), next.fixed ? `hết kỳ cố định ${next.months} tháng · còn ${next.daysLeft} ngày` : `còn ${next.daysLeft} ngày`)
        + stat(' hl', `Mức mới · ${typeName}`, next.newRate ? `${next.newRate}<em>%/năm</em>` : '—', next.newRate ? 'theo Bảng lãi suất' : 'chưa có mức trong Bảng lãi suất');
      note = next.newRate ? `Lãi đến hết <b>${isoToVi(next.date)}</b> tính <b>${rate}%</b>; từ <b>${isoToVi(nextDayIso(next.date))}</b> tính mức mới.` : '';
    } else {
      note = 'Hợp đồng không còn mốc điều chỉnh nào trước ngày đến hạn.';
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
  const prevRow = ctx.show ? `<div><div class="rp-lb"><span>Lãi các ngày trước mốc ${isoToVi(ctx.frame)}</span><em>chỉ khi cần</em></div>
        <div class="rp-chips"><button type="button" class="${draft.prevOn ? '' : 'on'}" data-rp-p="0">Không đổi</button><button type="button" class="${draft.prevOn ? 'on' : ''}" data-rp-p="1">Nhập mức cũ</button>${draft.prevOn ? `<span class="rp-oth w"><input data-rp-prev inputmode="decimal" maxlength="7" value="${escapeHtml(draft.prev)}" placeholder="6.69" aria-label="Lãi suất các ngày trước mốc"/><em>%/năm</em></span>` : ''}</div></div>` : '';
  return `<div class="rp ${done ? 'done' : ''}">
    <div class="rp-hd"><span class="rp-ic">${icon(done ? 'checkCircle' : 'percent')}</span><strong>${done ? 'Đã điều chỉnh lãi suất' : 'Điều chỉnh lãi suất tự động'}</strong>
      <label class="rt-sw"><input type="checkbox" data-rp-on ${draft.off ? '' : 'checked'} aria-label="Bật điều chỉnh lãi suất cho hợp đồng này"/><i></i></label></div>
    <div class="rp-bd">
      ${stats ? `<div class="rp-sts">${stats}</div>` : ''}
      ${draft.off ? '' : fixedRow}
      ${draft.off ? '' : `<div><div class="rp-lb"><span>${fixed ? 'Sau đó, mỗi bao nhiêu tháng' : 'Mỗi bao nhiêu tháng kể từ ngày vay'}</span><em>mặc định ${cfg ? cfg.defaultMonths : 6}</em></div><div class="rp-chips">${chips}</div></div>`}
      ${prevRow}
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
    const saved = prevSavedOf(contract);
    draft = { months: contract.rateAdjustMonths || defaultMonths(), off: !!contract.rateAdjustOff, other: false, fixed: contract.rateFixedMonths || 0, fixedOther: false, prevOn: saved, prev: saved ? String(contract.rateInitial) : '', error: '' };
    row().classList.add('open'); row().setAttribute('aria-expanded', 'true');
    slot().innerHTML = panelHtml(contract, draft);
  }
  function close() {
    draft = null;
    const r = row();
    if (r) { r.classList.remove('open'); r.setAttribute('aria-expanded', 'false'); }
    if (slot()) slot().innerHTML = '';
  }
  let painting = false;
  const repaint = () => {
    if (painting) return;
    painting = true;
    try { slot().innerHTML = panelHtml(contract, draft); } finally { painting = false; }
  };
  const toggle = () => { if (!row() || !row().classList.contains('is-btn')) return; if (draft) close(); else open(); };

  async function save() {
    if (busy || !draft) return;
    const months = draft.off ? (contract.rateAdjustMonths || null) : draft.months;
    const fixedMonths = draft.off ? (contract.rateFixedMonths || null) : (draft.fixed || null);
    const ctx = prevContext(contract, draft, S.getRateConfig(), rateIso(new Date()));
    let prevRate;
    if (ctx.show) {
      if (draft.prevOn) {
        const typed = parseRateText(draft.prev);
        if (typed == null) { draft.error = 'Nhập lãi suất trước mốc: lớn hơn 0 và nhỏ hơn 100.'; repaint(); return; }
        if (!ctx.saved || !rateSame(typed, contract.rateInitial)) prevRate = typed;
      } else if (ctx.saved) prevRate = null;
    }
    busy = true;
    try {
      await S.saveContractRate(contract.id, { months, off: draft.off, fixedMonths, prevRate });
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
      if (!draft) return;
      const preset = t.closest('[data-rp-m]');
      if (preset) { draft.months = Number(preset.dataset.rpM); draft.other = false; draft.error = ''; repaint(); return; }
      if (t.closest('[data-rp-other]')) { draft.other = true; repaint(); wrap.querySelector('[data-rp-custom]')?.focus(); return; }
      const prevPick = t.closest('[data-rp-p]');
      if (prevPick) {
        draft.prevOn = prevPick.dataset.rpP === '1';
        if (draft.prevOn && !draft.prev) {
          const cfg = S.getRateConfig();
          const c = prevContext(contract, draft, cfg, rateIso(new Date()));
          draft.prev = String(rateAfter(c.base, cfg, c.paid || rateIso(new Date())));
        }
        draft.error = ''; repaint();
        if (draft.prevOn) { const el = wrap.querySelector('[data-rp-prev]'); if (el) { el.focus(); el.select(); } }
        return;
      }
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
    if (!draft) return;
    if (e.target.matches('[data-rp-on]')) { draft.off = !e.target.checked; draft.error = ''; repaint(); return; }
    if (e.target.matches('[data-rp-custom]')) {
      const m = parseMonthsText(e.target.value);
      if (m == null) { draft.error = 'Số tháng phải từ 1 đến 120.'; repaint(); return; }
      draft.months = m; draft.error = ''; repaint();
    } else if (e.target.matches('[data-rp-prev]')) {
      draft.prev = e.target.value.trim(); draft.error = ''; repaint();
    } else if (e.target.matches('[data-rp-fixed-custom]')) {
      const m = parseMonthsText(e.target.value);
      if (m == null) { draft.error = 'Số tháng cố định phải từ 1 đến 120.'; repaint(); return; }
      draft.fixed = m; draft.error = ''; repaint();
    }
  });
  wrap.addEventListener('keydown', (e) => {
    if (e.target.closest('#rr-row') && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); toggle(); }
    else if (draft && e.target.matches('[data-rp-custom], [data-rp-fixed-custom], [data-rp-prev]') && e.key === 'Enter') { e.preventDefault(); e.target.dispatchEvent(new Event('change', { bubbles: true })); }
    else if (draft && e.key === 'Escape' && e.target.closest('.rp')) { e.stopPropagation(); close(); }
  });
}
