export function computeCutoverEconomics({ change, lots = [], now = new Date() }) {
  if (!change) {
    return {
      oldUnitsAtRisk: 0,
      scrapExposureUsd: 0,
      totalDailyBurnRate: 0,
      daysUntilEffective: null,
      requiredDailyBurn: null,
      onTrack: true,
      lotsWithCost: 0,
    };
  }

  const sites = new Set(change.sites ?? []);
  let oldUnitsAtRisk = 0;
  let scrapExposureUsd = 0;
  let totalDailyBurnRate = 0;
  let lotsWithCost = 0;

  for (const lot of lots) {
    const isOldAffected =
      lot.part === change.part &&
      lot.revision === change.fromRevision &&
      sites.has(lot.site) &&
      Number(lot.quantity) > 0 &&
      (lot.disposition === 'available' || lot.disposition === 'quarantined');
    if (!isOldAffected) continue;

    const qty = Number(lot.quantity || 0);
    const unitCost = Number(lot.unitCost || 0);
    const burnRate = Number(lot.dailyBurnRate || 0);
    oldUnitsAtRisk += qty;
    if (unitCost > 0) lotsWithCost += 1;
    scrapExposureUsd += qty * unitCost;
    totalDailyBurnRate += burnRate;
  }

  let daysUntilEffective = null;
  if (typeof change.effectiveDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(change.effectiveDate)) {
    const targetMs = Date.parse(`${change.effectiveDate}T00:00:00Z`);
    const todayStr = now.toISOString().slice(0, 10);
    const todayMs = Date.parse(`${todayStr}T00:00:00Z`);
    if (Number.isFinite(targetMs) && Number.isFinite(todayMs)) {
      daysUntilEffective = Math.max(0, Math.round((targetMs - todayMs) / (24 * 60 * 60 * 1000)));
    }
  }

  const requiredDailyBurn =
    daysUntilEffective !== null
      ? Number((oldUnitsAtRisk / Math.max(1, daysUntilEffective)).toFixed(2))
      : null;

  const onTrack =
    oldUnitsAtRisk === 0
      ? true
      : requiredDailyBurn !== null && totalDailyBurnRate > 0 && totalDailyBurnRate >= requiredDailyBurn;

  return {
    oldUnitsAtRisk,
    scrapExposureUsd: Number(scrapExposureUsd.toFixed(2)),
    totalDailyBurnRate: Number(totalDailyBurnRate.toFixed(2)),
    daysUntilEffective,
    requiredDailyBurn,
    onTrack,
    lotsWithCost,
  };
}
