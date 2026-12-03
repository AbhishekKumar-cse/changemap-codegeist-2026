const DISPOSITIONS = new Set(['available', 'quarantined', 'consumed', 'scrapped']);

export function validateInventoryEvent(event) {
  if (!event || typeof event !== 'object') throw new TypeError('Event is required');
  for (const name of ['eventId', 'part', 'lot', 'revision', 'site']) {
    if (typeof event[name] !== 'string' || event[name].trim() === '') {
      throw new Error(`Event ${name} is required`);
    }
  }
  if (!Number.isSafeInteger(event.version) || event.version < 1) {
    throw new Error('Event version must be a positive integer');
  }
  if (!Number.isSafeInteger(event.quantity) || event.quantity < 0) {
    throw new Error('Event quantity must be a non-negative integer');
  }
  if (!DISPOSITIONS.has(event.disposition)) {
    throw new Error(`Unknown disposition ${event.disposition}`);
  }
  const unitCost = event.unitCost === undefined || event.unitCost === '' ? 0 : Number(event.unitCost);
  if (!Number.isFinite(unitCost) || unitCost < 0) {
    throw new Error('Event unitCost must be a non-negative number');
  }
  const dailyBurnRate = event.dailyBurnRate === undefined || event.dailyBurnRate === '' ? 0 : Number(event.dailyBurnRate);
  if (!Number.isFinite(dailyBurnRate) || dailyBurnRate < 0) {
    throw new Error('Event dailyBurnRate must be a non-negative number');
  }
  return {
    eventId: event.eventId,
    part: event.part,
    lot: event.lot,
    revision: event.revision,
    site: event.site,
    quantity: event.quantity,
    disposition: event.disposition,
    unitCost,
    dailyBurnRate,
    version: event.version,
  };
}

export function applyInventoryEvent(projection, candidate) {
  if (!projection || typeof projection !== 'object') throw new TypeError('Projection is required');
  const event = validateInventoryEvent(candidate);

  const appliedIds = new Set(projection.appliedIds ?? []);
  if (appliedIds.has(event.eventId)) return { projection, result: 'duplicate' };

  const key = `${event.part}\u0000${event.lot}`;
  const current = projection.lots?.[key];
  if (event.version <= (current?.version ?? 0)) {
    return { projection, result: 'stale' };
  }
  if (event.version !== (current?.version ?? 0) + 1) {
    return { projection, result: 'gap' };
  }

  const lot = {
    part: event.part,
    lot: event.lot,
    revision: event.revision,
    site: event.site,
    quantity: event.quantity,
    disposition: event.disposition,
    version: event.version,
    lastEventId: event.eventId,
  };
  return {
    projection: {
      lots: { ...(projection.lots ?? {}), [key]: lot },
      appliedIds: [...appliedIds, event.eventId],
    },
    result: 'applied',
  };
}
