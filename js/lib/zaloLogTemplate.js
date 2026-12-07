const AUTO_TRIGGER_KINDS = ['lai_hang_thang_auto', 'lai_hang_thang_custom_day'];
const TEMPLATE_KINDS = ['lai_hang_thang', 'den_han', 'gan_den_han', 'qua_han'];
const KIND_CHIPS = { lai_hang_thang: ['g', 'Báo lãi'], den_han: ['b', 'Đến hạn'], gan_den_han: ['b', 'Gần đến hạn'], qua_han: ['r', 'Quá hạn'] };

export function logTemplateKind(log, org) {
  if (TEMPLATE_KINDS.includes(log?.kind)) return log.kind;
  const used = String(log?.templateId || '').trim();
  const id = (key) => String(org?.[key] || '').trim();
  if (AUTO_TRIGGER_KINDS.includes(log?.kind) && used && used !== id('zaloTemplateInterestId')) {
    if (used === id('zaloTemplateOverdueId')) return 'qua_han';
    if (used === id('zaloTemplateNearDueId')) return 'gan_den_han';
    if (used === id('zaloTemplateDueId')) return 'den_han';
  }
  return 'lai_hang_thang';
}

export function logKindChip(kind) {
  const [cls, label] = KIND_CHIPS[kind] || KIND_CHIPS.lai_hang_thang;
  return { cls, label };
}
