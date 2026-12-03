CREATE TABLE IF NOT EXISTS inventory_lots (
  installation_id TEXT NOT NULL,
  part TEXT NOT NULL,
  lot TEXT NOT NULL,
  revision TEXT NOT NULL,
  site TEXT NOT NULL,
  quantity INTEGER NOT NULL CHECK (quantity >= 0),
  disposition TEXT NOT NULL CHECK (disposition IN ('available', 'quarantined', 'consumed', 'scrapped')),
  version INTEGER NOT NULL CHECK (version >= 0),
  unit_cost NUMERIC(12,2) NOT NULL DEFAULT 0 CHECK (unit_cost >= 0),
  daily_burn_rate NUMERIC(12,2) NOT NULL DEFAULT 0 CHECK (daily_burn_rate >= 0),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (installation_id, part, lot)
);

ALTER TABLE inventory_lots ADD COLUMN IF NOT EXISTS unit_cost NUMERIC(12,2) NOT NULL DEFAULT 0;
ALTER TABLE inventory_lots ADD COLUMN IF NOT EXISTS daily_burn_rate NUMERIC(12,2) NOT NULL DEFAULT 0;

CREATE INDEX IF NOT EXISTS idx_inventory_lots_installation_part
  ON inventory_lots (installation_id, part);

CREATE TABLE IF NOT EXISTS inventory_events (
  installation_id TEXT NOT NULL,
  event_id TEXT NOT NULL,
  part TEXT NOT NULL,
  lot TEXT NOT NULL,
  revision TEXT NOT NULL,
  site TEXT NOT NULL,
  quantity INTEGER NOT NULL CHECK (quantity >= 0),
  disposition TEXT NOT NULL CHECK (disposition IN ('available', 'quarantined', 'consumed', 'scrapped')),
  version INTEGER NOT NULL CHECK (version > 0),
  unit_cost NUMERIC(12,2) NOT NULL DEFAULT 0 CHECK (unit_cost >= 0),
  daily_burn_rate NUMERIC(12,2) NOT NULL DEFAULT 0 CHECK (daily_burn_rate >= 0),
  outcome TEXT NOT NULL CHECK (outcome IN ('applied', 'duplicate', 'stale', 'gap')),
  processed_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (installation_id, event_id)
);

ALTER TABLE inventory_events ADD COLUMN IF NOT EXISTS unit_cost NUMERIC(12,2) NOT NULL DEFAULT 0;
ALTER TABLE inventory_events ADD COLUMN IF NOT EXISTS daily_burn_rate NUMERIC(12,2) NOT NULL DEFAULT 0;

CREATE TABLE IF NOT EXISTS import_snapshots (
  id BIGSERIAL PRIMARY KEY,
  installation_id TEXT NOT NULL,
  record_count INTEGER NOT NULL CHECK (record_count >= 0),
  imported_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
