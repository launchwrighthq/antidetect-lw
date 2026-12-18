-- App database schema (spec section 2.4). SQLite. The core service owns it. It
-- holds browser profiles, their groups, settings and self-test results. A
-- migration never drops the profile table (spec section 3.1).
--
-- Proxy credentials and the export key never live here. They go to the OS
-- keychain (spec section 2.11). A proxy row holds the host and port only.

PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS groups (
  id         TEXT PRIMARY KEY,
  name       TEXT NOT NULL,
  color      TEXT,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS proxies (
  id                  TEXT PRIMARY KEY,
  type                TEXT NOT NULL CHECK (type IN ('HTTP', 'HTTPS', 'SOCKS5', 'SSH', 'WIREGUARD')),
  host                TEXT NOT NULL,
  port                INTEGER NOT NULL,
  username            TEXT,
  -- The secret is in the OS keychain. This names the keychain entry, not the value.
  credential_ref      TEXT,
  provider            TEXT,
  last_checked_at     TEXT,
  last_exit_ip        TEXT,
  last_exit_country   TEXT,
  -- The round-trip time to the exit from the last check, in milliseconds (R23).
  last_latency_ms     INTEGER,
  created_at          TEXT NOT NULL,
  -- static, provider or script (spec 2026-11-19-programmable-proxy D1). A provider or
  -- script row keeps type HTTP, host '' and port 0: the lease holds the endpoint.
  source              TEXT NOT NULL DEFAULT 'static',
  -- The provider or script settings and the lease policy as JSON. Null for static.
  source_json         TEXT,
  -- The IpIntel JSON of the last check's exit IP (D42), NULL when none.
  last_intel          TEXT
);

CREATE TABLE IF NOT EXISTS profiles (
  id                  TEXT PRIMARY KEY,
  name                TEXT NOT NULL,
  group_id            TEXT REFERENCES groups(id) ON DELETE SET NULL,
  color               TEXT,
  notes               TEXT,
  status              TEXT NOT NULL DEFAULT 'new'
                        CHECK (status IN ('new', 'warming', 'active', 'flagged', 'retired')),
  -- The bound device profile id in the device database. Fixed at creation (D3).
  device_profile_id   TEXT NOT NULL,
  proxy_id            TEXT REFERENCES proxies(id) ON DELETE SET NULL,
  user_data_dir       TEXT NOT NULL,
  -- Per-profile noise seeds, fixed at creation so the readback hash is stable.
  seed_canvas         TEXT NOT NULL,
  seed_audio          TEXT NOT NULL,
  seed_webgl          TEXT NOT NULL,
  seed_rects          TEXT NOT NULL,
  -- Optional per-profile override of the exit-IP timezone and geolocation.
  timezone_override   TEXT,
  geo_override_lat    REAL,
  geo_override_lon    REAL,
  created_at          TEXT NOT NULL,
  last_launched_at    TEXT,
  last_proxy_check_at TEXT,
  last_self_test_score INTEGER,
  -- 1 for a profile the core deletes with its data on stop, on engine exit and
  -- at the next core start (python-client spec D4).
  ephemeral           INTEGER NOT NULL DEFAULT 0
);

CREATE INDEX IF NOT EXISTS idx_profiles_group ON profiles(group_id);
CREATE INDEX IF NOT EXISTS idx_profiles_status ON profiles(status);

-- The per-profile option groups of spec section 2.5 (Google services, the
-- hardware preset, the proxy exit country, the TOR flag and the automation
-- state). One row per profile, keyed by the profile id with a cascade delete.
-- A booleans column holds 0 or 1. The defaults match spec 3.1: Google off, TOR
-- off, automation off, Playwright on. This table is additive, so the IF NOT
-- EXISTS loader adds it to an existing database and drops no profile.
CREATE TABLE IF NOT EXISTS profile_options (
  profile_id              TEXT PRIMARY KEY REFERENCES profiles(id) ON DELETE CASCADE,
  google_services         INTEGER NOT NULL DEFAULT 0,
  hardware_preset_id      TEXT,
  exit_country            TEXT,
  tor                     INTEGER NOT NULL DEFAULT 0,
  automation_allow_agents INTEGER NOT NULL DEFAULT 0,
  automation_playwright   INTEGER NOT NULL DEFAULT 1,
  automation_google       INTEGER NOT NULL DEFAULT 0,
  automation_custom_http  INTEGER NOT NULL DEFAULT 0,
  -- The editor's Advanced overrides as a JSON string, null when none (R26).
  advanced_overrides      TEXT,
  -- Hide the installed extensions from websites (D30), default on.
  hide_extensions         INTEGER NOT NULL DEFAULT 1,
  -- The profile locale id from contracts/src/locales.ts (D41). NULL keeps the
  -- device config's own locale, for a profile saved before the setting.
  locale                  TEXT,
  -- Where the time zone and the location come from: 'locale' or 'proxy' (D41).
  region_source           TEXT NOT NULL DEFAULT 'locale'
);

CREATE TABLE IF NOT EXISTS self_test_results (
  id          TEXT PRIMARY KEY,
  profile_id  TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  run_at      TEXT NOT NULL,
  site        TEXT NOT NULL,
  verdict     TEXT NOT NULL,
  trust_score INTEGER,
  detail_json TEXT
);

CREATE INDEX IF NOT EXISTS idx_self_test_profile ON self_test_results(profile_id);

CREATE TABLE IF NOT EXISTS settings (
  key   TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

-- Proxy scripts (spec 2026-11-19-programmable-proxy D7). meta_json holds the parsed
-- script: its meta object and the hook flags that parseScript reads at save time.
-- builtin is 1 for a script that ships with the app (exit gate D5); only a built-in has a version.
CREATE TABLE IF NOT EXISTS proxy_scripts (
  id         TEXT PRIMARY KEY,
  name       TEXT NOT NULL,
  source     TEXT NOT NULL,
  meta_json  TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  builtin    INTEGER NOT NULL DEFAULT 0,
  version    INTEGER
);

-- The current lease of a profile with a provider or script source (D11). The lease
-- password is in the keychain under proxy-lease/<profile_id>/password, never here.
-- acquired_at and expires_at are ISO 8601 text. A null expires_at never expires.
-- gate_json is the last exit gate report of the lease (exit gate 2.2); null means no report.
CREATE TABLE IF NOT EXISTS proxy_leases (
  profile_id  TEXT PRIMARY KEY REFERENCES profiles(id) ON DELETE CASCADE,
  source      TEXT NOT NULL,
  type        TEXT NOT NULL,
  host        TEXT NOT NULL,
  port        INTEGER NOT NULL,
  username    TEXT,
  country     TEXT,
  exit_ip     TEXT,
  acquired_at TEXT NOT NULL,
  expires_at  TEXT,
  renewals    INTEGER NOT NULL DEFAULT 0,
  last_fault  TEXT,
  gate_json   TEXT
);

-- One row per lease change: acquired, reused, acquire_failed, or a renewal with its fault (spec 2.4).
-- A null to_exit with no lease row after it is a failed renewal.
CREATE TABLE IF NOT EXISTS proxy_lease_events (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  profile_id TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  at         TEXT NOT NULL,
  fault      TEXT NOT NULL,
  from_exit  TEXT,
  to_exit    TEXT,
  message    TEXT
);

CREATE INDEX IF NOT EXISTS idx_proxy_lease_events_profile ON proxy_lease_events(profile_id);
-- The IP intel cache (D42): one merged IpIntel per exit IP, shared by every
-- replica, so the free sources see one lookup per IP per 24 hours. intel_json
-- is NULL while a lookup holds the claim; fetched_at is the claim time.
CREATE TABLE IF NOT EXISTS ip_intel_cache (
  ip          TEXT PRIMARY KEY,
  intel_json  TEXT,
  fetched_at  TEXT NOT NULL
);

-- The host capability record of each engine binary (hardware-leaks spec 2.9,
-- D9). A binary is one path, modification time and size, so a rebuilt engine is
-- probed again. capabilities_json is the HostCapabilities of app/core/src/hostProbe.ts.
CREATE TABLE IF NOT EXISTS host_capabilities (
  engine_path       TEXT NOT NULL,
  engine_mtime_ms   INTEGER NOT NULL,
  engine_size       INTEGER NOT NULL,
  probed_at         TEXT NOT NULL,
  capabilities_json TEXT NOT NULL,
  PRIMARY KEY (engine_path, engine_mtime_ms, engine_size)
);
