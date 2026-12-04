export const retailPromoPeriodDates = { from: '2026-12-03', through: '2026-12-10' } as const;

export function getRetailPromoStatus(today: string) {
  if (today < retailPromoPeriodDates.from) return 'Запланирована';
  if (today > retailPromoPeriodDates.through) return 'Завершена';
  return 'Действует';
}
