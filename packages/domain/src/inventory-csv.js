const REQUIRED_COLUMNS = ['part', 'revision', 'lot', 'site', 'quantity', 'disposition'];
const DISPOSITIONS = new Set(['available', 'quarantined', 'consumed', 'scrapped']);

function readRows(text) {
  const rows = [];
  let row = [];
  let field = '';
  let quoted = false;

  for (let index = 0; index < text.length; index += 1) {
    const char = text[index];
    if (quoted) {
      if (char === '"' && text[index + 1] === '"') {
        field += '"';
        index += 1;
      } else if (char === '"') {
        quoted = false;
      } else {
        field += char;
      }
    } else if (char === '"') {
      if (field.length > 0) throw new Error('Unexpected quote in CSV field');
      quoted = true;
    } else if (char === ',') {
      row.push(field);
      field = '';
    } else if (char === '\n' || char === '\r') {
      if (char === '\r' && text[index + 1] === '\n') index += 1;
      row.push(field);
      if (row.some((value) => value.trim() !== '')) rows.push(row);
      row = [];
      field = '';
    } else {
      field += char;
    }
  }

  if (quoted) throw new Error('Unclosed quoted CSV field');
  row.push(field);
  if (row.some((value) => value.trim() !== '')) rows.push(row);
  return rows;
}

export function parseInventoryCsv(text) {
  if (typeof text !== 'string') throw new TypeError('CSV input must be text');
  const rows = readRows(text.replace(/^\uFEFF/, ''));
  if (rows.length === 0) return { records: [], errors: ['CSV has no header'] };

  const header = rows[0].map((value) => value.trim().toLowerCase());
  const missing = REQUIRED_COLUMNS.filter((column) => !header.includes(column));
  if (missing.length > 0) {
    return { records: [], errors: [`Missing columns: ${missing.join(', ')}`] };
  }
  if (new Set(header).size !== header.length) {
    return { records: [], errors: ['CSV has duplicate column names'] };
  }

  const records = [];
  const errors = [];
  const seen = new Set();

  for (let rowIndex = 1; rowIndex < rows.length; rowIndex += 1) {
    const values = rows[rowIndex];
    const line = rowIndex + 1;
    if (values.length !== header.length) {
      errors.push(`Row ${line}: expected ${header.length} columns, received ${values.length}`);
      continue;
    }
    const data = Object.fromEntries(header.map((column, index) => [column, values[index].trim()]));
    const empty = REQUIRED_COLUMNS.filter((column) => data[column] === '');
    if (empty.length > 0) {
      errors.push(`Row ${line}: missing ${empty.join(', ')}`);
      continue;
    }
    const quantity = Number(data.quantity);
    if (!Number.isSafeInteger(quantity) || quantity < 0) {
      errors.push(`Row ${line}: quantity must be a non-negative integer`);
      continue;
    }
    const rawCost = data.unitcost ?? data.unit_cost;
    const unitCost = rawCost === undefined || rawCost === '' ? 0 : Number(rawCost);
    if (!Number.isFinite(unitCost) || unitCost < 0) {
      errors.push(`Row ${line}: unitCost must be a non-negative number`);
      continue;
    }
    const rawBurn = data.dailyburnrate ?? data.daily_burn_rate;
    const dailyBurnRate = rawBurn === undefined || rawBurn === '' ? 0 : Number(rawBurn);
    if (!Number.isFinite(dailyBurnRate) || dailyBurnRate < 0) {
      errors.push(`Row ${line}: dailyBurnRate must be a non-negative number`);
      continue;
    }
    const disposition = data.disposition.toLowerCase();
    if (!DISPOSITIONS.has(disposition)) {
      errors.push(`Row ${line}: unknown disposition ${data.disposition}`);
      continue;
    }
    const key = `${data.part}\u0000${data.lot}`;
    if (seen.has(key)) {
      errors.push(`Row ${line}: duplicate lot ${data.lot} for part ${data.part}`);
      continue;
    }
    seen.add(key);
    records.push({
      part: data.part,
      revision: data.revision,
      lot: data.lot,
      site: data.site,
      quantity,
      disposition,
      unitCost,
      dailyBurnRate,
      version: 0,
    });
  }

  return { records, errors };
}
