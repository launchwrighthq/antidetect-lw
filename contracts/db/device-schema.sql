-- Device database schema (spec section 2.3). SQLite. The data package owns it.
-- It holds device profiles, their source, their collection date and the
-- Chromium version range each one is valid for. A browser profile binds to one
-- device profile for life (D3).
--
-- Three sources fill it: the collector (a real-device sample), the generator (a
-- profile from the joint distribution of samples), and a one-time import (a
-- public dataset that widens the model, never copied field-for-field).

PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS device_profiles (
  id                TEXT PRIMARY KEY,
  device_class      TEXT NOT NULL,
  os                TEXT NOT NULL,
  -- The claimed Chrome version and the range this profile stays valid for (D5).
  chrome_version    TEXT NOT NULL,
  valid_version_min TEXT NOT NULL,
  valid_version_max TEXT NOT NULL,
  source            TEXT NOT NULL CHECK (source IN ('collector', 'generator', 'import')),
  collected_at      TEXT NOT NULL,
  -- The full DeviceConfig as one JSON document (device-config.schema.json).
  config_json       TEXT NOT NULL,
  -- A profile older than the freshness window is flagged stale in the UI.
  needs_version_bump INTEGER NOT NULL DEFAULT 0
);

CREATE INDEX IF NOT EXISTS idx_device_class ON device_profiles(device_class);
CREATE INDEX IF NOT EXISTS idx_device_os ON device_profiles(os);
CREATE INDEX IF NOT EXISTS idx_device_chrome ON device_profiles(chrome_version);

-- Raw samples from the public collector (spec section 2.3, A8). No personal
-- data. Each sample tags its device class and keeps the full read surface.
CREATE TABLE IF NOT EXISTS collector_samples (
  id           TEXT PRIMARY KEY,
  device_class TEXT NOT NULL,
  collected_at TEXT NOT NULL,
  surface_json TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_sample_class ON collector_samples(device_class);
