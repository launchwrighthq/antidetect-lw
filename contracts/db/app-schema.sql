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
  -- 1 marks the default group for new profiles (default-group spec D1). The
  -- partial unique index idx_groups_single_default, which lets one row at most
  -- hold the value 1, comes from the organisation migration, so it runs after
  -- addMissingColumns adds this column to an older database.
  is_default INTEGER NOT NULL DEFAULT 0,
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
  ephemeral           INTEGER NOT NULL DEFAULT 0,
  -- The profile_statuses id (organisation spec D3). The store reads and writes
  -- this column, never the old status column above, which keeps its CHECK.
  status_id           TEXT,
  -- ISO 8601 time of the move to the trash, NULL for a live profile (D6).
  deleted_at          TEXT
);

CREATE INDEX IF NOT EXISTS idx_profiles_group ON profiles(group_id);
CREATE INDEX IF NOT EXISTS idx_profiles_status ON profiles(status);
-- The indexes on status_id and deleted_at come from the organisation migration
-- in app/profiles/src/organisationMigration.ts: on an older database these
-- columns exist only after addMissingColumns, which runs after this file.

-- Tags (organisation spec 2.3). A name is unique without regard to case.
CREATE TABLE IF NOT EXISTS tags (
  id         TEXT PRIMARY KEY,
  name       TEXT NOT NULL,
  color      TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_tags_name ON tags(name COLLATE NOCASE);

CREATE TABLE IF NOT EXISTS profile_tags (
  profile_id TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  tag_id     TEXT NOT NULL REFERENCES tags(id) ON DELETE CASCADE,
  PRIMARY KEY (profile_id, tag_id)
);

CREATE INDEX IF NOT EXISTS idx_profile_tags_tag ON profile_tags(tag_id);

-- The user list of status labels (organisation spec 2.4), ordered by position.
CREATE TABLE IF NOT EXISTS profile_statuses (
  id         TEXT PRIMARY KEY,
  name       TEXT NOT NULL,
  color      TEXT NOT NULL,
  position   INTEGER NOT NULL,
  created_at TEXT NOT NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_profile_statuses_name ON profile_statuses(name COLLATE NOCASE);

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
  -- Playwright and Puppeteer access (automation-port D1): the CDP endpoint switch,
  -- default off, and human input for script clicks and typing, default on.
  automation_cdp          INTEGER NOT NULL DEFAULT 0,
  automation_cdp_human_input INTEGER NOT NULL DEFAULT 1,
  -- The editor's Advanced overrides as a JSON string, null when none (R26).
  advanced_overrides      TEXT,
  -- Hide the installed extensions from websites (D30), default on.
  hide_extensions         INTEGER NOT NULL DEFAULT 1,
  -- The profile locale id from contracts/src/locales.ts (D41). NULL keeps the
  -- device config's own locale, for a profile saved before the setting.
  locale                  TEXT,
  -- Where the time zone and the location come from: 'locale' or 'proxy' (D41).
  region_source           TEXT NOT NULL DEFAULT 'locale',
  -- The pinned Chrome major, NULL for Latest (engine-version-updates spec D12).
  engine_major            INTEGER,
  -- The start pages as a JSON array of URL strings, NULL for none (organisation spec D9).
  start_pages             TEXT,
  -- Captcha solving: 'inherit', 'on' or 'off' (captcha-solvers spec D8).
  solver_mode             TEXT NOT NULL DEFAULT 'inherit',
  -- Save and fill passwords, addresses and cards (agent-windows-without-frames D5), default on.
  form_fill               INTEGER NOT NULL DEFAULT 1,
  -- Let agents drive extensions (extension-automation D1), default off.
  automation_extensions   INTEGER NOT NULL DEFAULT 0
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

-- The proxy rules of a profile (tab-and-domain-proxy spec 2.8). A domain rule holds its
-- domains in proxy_rule_domains. A tab rule is named by the session data of its tabs, so a
-- restored copy of a profile keeps the ids, and an id is unique per profile only.
-- Each rule has its own proxies row, which goes after the rule.
CREATE TABLE IF NOT EXISTS proxy_rules (
  id         TEXT NOT NULL,
  profile_id TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  kind       TEXT NOT NULL CHECK (kind IN ('domain', 'tab')),
  proxy_id   TEXT NOT NULL REFERENCES proxies(id),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (profile_id, id)
);

CREATE INDEX IF NOT EXISTS idx_proxy_rules_proxy ON proxy_rules(proxy_id);

-- domain has the form of normalizeRuleDomain in contracts/src/proxyRuleDomain.ts.
CREATE TABLE IF NOT EXISTS proxy_rule_domains (
  profile_id TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  domain     TEXT NOT NULL,
  rule_id    TEXT NOT NULL,
  PRIMARY KEY (profile_id, domain),
  FOREIGN KEY (profile_id, rule_id) REFERENCES proxy_rules(profile_id, id) ON DELETE CASCADE
);

-- The current lease of a profile proxy or of one rule with a provider or script source (D11).
-- rule_id is '' for the profile proxy. The lease password is in the keychain under
-- proxy-lease/<profile_id>/password, or proxy-lease/<profile_id>/<rule_id>/password for a
-- rule, never here.
-- acquired_at and expires_at are ISO 8601 text. A null expires_at never expires.
-- gate_json is the last exit gate report of the lease (exit gate 2.2); null means no report.
CREATE TABLE IF NOT EXISTS proxy_leases (
  profile_id  TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  rule_id     TEXT NOT NULL DEFAULT '',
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
  gate_json   TEXT,
  -- Set while a failed lease of a running profile retries. The row is then the recovery base.
  recovering_since TEXT,
  next_attempt_at  TEXT,
  -- JSON { timezone, geo } of the last passed check of this lease, for a launch that opens
  -- while the lease recovers.
  exit_region      TEXT,
  PRIMARY KEY (profile_id, rule_id)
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
  message    TEXT,
  -- '' for the profile proxy, as in proxy_leases.
  rule_id    TEXT NOT NULL DEFAULT '',
  -- Why an exit_changed event moved the lease: reused or unique. NULL for other events.
  reason     TEXT,
  -- 1 on the start event of a launch that opened while its lease recovers. NULL otherwise.
  recovering INTEGER
);

CREATE INDEX IF NOT EXISTS idx_proxy_lease_events_profile ON proxy_lease_events(profile_id);

-- The added accounts of a provider (proxy screen accounts spec D2, 2.3). An account
-- reads the keychain names <provider>.<slug>.<field>; no value is stored here. The
-- Default account of each provider has no row.
CREATE TABLE IF NOT EXISTS proxy_accounts (
  id         TEXT PRIMARY KEY,
  provider   TEXT NOT NULL,
  slug       TEXT NOT NULL,
  label      TEXT NOT NULL,
  created_at TEXT NOT NULL,
  UNIQUE (provider, slug)
);

-- The lease settings of a provider account, the Default account included. An account
-- with no row reads assignment 'random', max_per_address 1 and on_fault NULL.
-- A NULL on_fault reads 'same' under assignment 'unique' and 'next' under 'random'.
CREATE TABLE IF NOT EXISTS proxy_account_settings (
  provider        TEXT NOT NULL,
  slug            TEXT NOT NULL,
  assignment      TEXT NOT NULL DEFAULT 'random',
  max_per_address INTEGER NOT NULL DEFAULT 1,
  on_fault        TEXT,
  -- 1 or 0. NULL inherits the core setting leaseLaunchRecovery.
  launch_recovery INTEGER,
  PRIMARY KEY (provider, slug)
);

-- The address that each lease slot holds. The holder count of an address is its rows
-- across every account, because sites link accounts by IP. A unique pick counts the
-- holders and writes its row in one transaction.
CREATE TABLE IF NOT EXISTS proxy_address_holds (
  profile_id TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  rule_id    TEXT NOT NULL DEFAULT '',
  host       TEXT NOT NULL,
  port       INTEGER NOT NULL,
  claimed_at TEXT NOT NULL,
  PRIMARY KEY (profile_id, rule_id)
);

CREATE INDEX IF NOT EXISTS idx_proxy_address_holds_address ON proxy_address_holds(host, port);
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

-- Profile warm-up (profile-warmup spec 3.1). Times are ISO 8601 UTC text.
-- A user site list; the built-in lists are files in app/core/warmup-sites/.
CREATE TABLE IF NOT EXISTS warmup_site_lists (
  id                TEXT PRIMARY KEY,
  name              TEXT NOT NULL,
  country           TEXT NOT NULL,
  language          TEXT NOT NULL,
  search_terms_json TEXT NOT NULL,
  sites_json        TEXT NOT NULL,
  created_at        TEXT NOT NULL,
  updated_at        TEXT NOT NULL
);

-- profile_ids_json keeps the profiles in the shown order of the dialog.
CREATE TABLE IF NOT EXISTS warmup_plans (
  id                 TEXT PRIMARY KEY,
  created_at         TEXT NOT NULL,
  state              TEXT NOT NULL,
  settings_json      TEXT NOT NULL,
  site_list_ids_json TEXT NOT NULL,
  profile_ids_json   TEXT NOT NULL
);

-- One row per profile per day. A core claims a due row in one UPDATE and
-- renews claim_expires_at while it runs the session (spec 2.3).
CREATE TABLE IF NOT EXISTS warmup_sessions (
  id               TEXT PRIMARY KEY,
  plan_id          TEXT NOT NULL REFERENCES warmup_plans(id) ON DELETE CASCADE,
  profile_id       TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  day              INTEGER NOT NULL,
  state            TEXT NOT NULL,
  owner            TEXT,
  claim_expires_at TEXT,
  due_at           TEXT NOT NULL,
  window_end_at    TEXT NOT NULL,
  budget_ms        INTEGER NOT NULL,
  spent_ms         INTEGER NOT NULL DEFAULT 0,
  pages            INTEGER NOT NULL DEFAULT 0,
  hosts_json       TEXT NOT NULL DEFAULT '[]',
  cookie_count     INTEGER,
  stop_reason      TEXT,
  started_at       TEXT,
  ended_at         TEXT
);

CREATE INDEX IF NOT EXISTS idx_warmup_sessions_due ON warmup_sessions(state, due_at);
CREATE INDEX IF NOT EXISTS idx_warmup_sessions_plan ON warmup_sessions(plan_id);
CREATE INDEX IF NOT EXISTS idx_warmup_sessions_profile ON warmup_sessions(profile_id);

-- One row per robot action (spec 2.9). screenshot is a PNG, on a stop row only.
CREATE TABLE IF NOT EXISTS warmup_events (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  plan_id    TEXT NOT NULL,
  session_id TEXT NOT NULL REFERENCES warmup_sessions(id) ON DELETE CASCADE,
  profile_id TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  at         TEXT NOT NULL,
  kind       TEXT NOT NULL,
  host       TEXT,
  path       TEXT,
  detail     TEXT,
  screenshot BLOB
);

CREATE INDEX IF NOT EXISTS idx_warmup_events_plan ON warmup_events(plan_id, id);
CREATE INDEX IF NOT EXISTS idx_warmup_events_at ON warmup_events(at);

-- Per list-site host, the sessions in a row that met a login wall there
-- (spec 3.5, row M1). A session that reaches the host with no wall sets 0.
CREATE TABLE IF NOT EXISTS warmup_login_walls (
  host       TEXT PRIMARY KEY,
  streak     INTEGER NOT NULL,
  updated_at TEXT NOT NULL
);
-- Batch jobs (bulk-actions spec 2.3). One row per bulk action and one row per item.
-- params_json holds the action params with every secret left out (R1); no row holds
-- CSV text, a proxy line, a username or a password. Times are ISO 8601 text.
CREATE TABLE IF NOT EXISTS batches (
  id          TEXT PRIMARY KEY,
  action      TEXT NOT NULL,
  state       TEXT NOT NULL,
  params_json TEXT NOT NULL,
  total       INTEGER NOT NULL,
  created_at  TEXT NOT NULL,
  finished_at TEXT
);

-- proxy_label is "type host:port", never a credential. row_number is the CSV line, else null.
CREATE TABLE IF NOT EXISTS batch_items (
  batch_id          TEXT NOT NULL REFERENCES batches(id) ON DELETE CASCADE,
  seq               INTEGER NOT NULL,
  profile_id        TEXT,
  row_number        INTEGER,
  label             TEXT NOT NULL,
  state             TEXT NOT NULL,
  code              TEXT,
  message           TEXT,
  result_profile_id TEXT,
  proxy_label       TEXT,
  started_at        TEXT,
  finished_at       TEXT,
  PRIMARY KEY (batch_id, seq)
);

CREATE INDEX IF NOT EXISTS idx_batch_items_profile ON batch_items(profile_id, state);

-- The profiles that a person launched in the app and that still run (stop-all-restore
-- spec 2.3, D3, D10). A core stop keeps the rows; the next core start saves them as the
-- restore set and empties the table. display is visible or hidden; times are ISO 8601.
CREATE TABLE IF NOT EXISTS running_profiles (
  profile_id  TEXT PRIMARY KEY REFERENCES profiles(id) ON DELETE CASCADE,
  display     TEXT NOT NULL,
  launched_at TEXT NOT NULL
);

-- The one saved copy of running_profiles (D4, D5). cause is stop_all or core_stop, and
-- every row of one set has the same cause and saved_at.
CREATE TABLE IF NOT EXISTS restore_set (
  profile_id  TEXT PRIMARY KEY REFERENCES profiles(id) ON DELETE CASCADE,
  display     TEXT NOT NULL,
  launched_at TEXT NOT NULL,
  cause       TEXT NOT NULL,
  saved_at    TEXT NOT NULL
);

-- Export, backup and restore jobs (profile-backup-transfer spec 2.13, D12). A running
-- row is the durable hold mark that every core process reads at launch (2.10).
-- owner is the core process that runs the job; heartbeat_at shows it is alive.
-- No foreign key: a job row outlives its profile.
CREATE TABLE IF NOT EXISTS transfer_jobs (
  id           TEXT PRIMARY KEY,
  kind         TEXT NOT NULL CHECK (kind IN ('export', 'backup', 'restore')),
  profile_id   TEXT NOT NULL,
  state        TEXT NOT NULL CHECK (state IN ('running', 'done', 'failed', 'skipped')),
  bytes_done   INTEGER NOT NULL DEFAULT 0,
  bytes_total  INTEGER NOT NULL DEFAULT 0,
  path         TEXT,
  -- The size of the written file in bytes, once the job is done.
  size         INTEGER,
  error        TEXT,
  owner        TEXT NOT NULL,
  heartbeat_at TEXT NOT NULL,
  started_at   TEXT NOT NULL,
  finished_at  TEXT
);

CREATE INDEX IF NOT EXISTS idx_transfer_jobs_profile_state ON transfer_jobs(profile_id, state);

-- One row per backup file (2.14). manifest_json is the archive manifest, so the
-- list and the preview need no decryption. No foreign key: the backups of a
-- deleted profile stay until the person deletes them (Q5).
CREATE TABLE IF NOT EXISTS profile_backups (
  id            TEXT PRIMARY KEY,
  profile_id    TEXT NOT NULL,
  profile_name  TEXT NOT NULL,
  path          TEXT NOT NULL,
  size          INTEGER NOT NULL,
  kind          TEXT NOT NULL CHECK (kind IN ('scheduled', 'manual', 'before-restore')),
  -- The hex key id of the backup key (2.3).
  key_id        TEXT NOT NULL,
  created_at    TEXT NOT NULL,
  manifest_json TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_profile_backups_profile ON profile_backups(profile_id, created_at);

-- The schedule claims (D13). slot is the epoch hour divided by the interval. The
-- core process whose INSERT OR IGNORE wins runs that backup.
CREATE TABLE IF NOT EXISTS backup_slots (
  profile_id TEXT NOT NULL,
  slot       INTEGER NOT NULL,
  claimed_at TEXT NOT NULL,
  outcome    TEXT,
  PRIMARY KEY (profile_id, slot)
);

-- Devices that a restored archive carried and this machine lacked (2.7, D6). The
-- device resolver reads them after devices.db and the shipped catalog.
CREATE TABLE IF NOT EXISTS transferred_devices (
  id             TEXT PRIMARY KEY,
  label          TEXT NOT NULL,
  os             TEXT NOT NULL,
  chrome_version TEXT NOT NULL,
  row_json       TEXT,
  config_json    TEXT NOT NULL,
  created_at     TEXT NOT NULL
);

-- The pending cookie import of a stopped profile (cookie-import-export spec 2.5,
-- 3.1). The payload sits in the keychain under cookie-import/<profileId>; the row
-- holds no cookie value. A restore on another install queues the archived cookies
-- here (profile-backup-transfer spec 2.6).
CREATE TABLE IF NOT EXISTS cookie_imports (
  id          TEXT PRIMARY KEY,
  profile_id  TEXT NOT NULL,
  created_at  TEXT NOT NULL,
  format      TEXT NOT NULL,
  mode        TEXT NOT NULL,
  state       TEXT NOT NULL CHECK (state IN ('pending', 'applying', 'applied', 'cancelled', 'failed')),
  counts_json TEXT,
  report_json TEXT
);

CREATE INDEX IF NOT EXISTS idx_cookie_imports_profile ON cookie_imports(profile_id, state);

-- The extension library (profile-extensions spec 2.4, D3). One row per Chrome id.
-- The unpacked files live in <dataDir>/extensions/<id>/<version>/. The JSON columns
-- hold string arrays. removed_at is set by Remove from library while a profile
-- still has a purge_pending row: the row then stays hidden from the library and
-- every launch set, and goes once the last purge clears. A new add of the same
-- id revives the row in place, so the purge rows keep their foreign key.
-- managed_settings holds the user's managed storage values as a JSON object, or
-- NULL for the shipped defaults only (extension-settings spec 2.5).
CREATE TABLE IF NOT EXISTS extensions (
  id                           TEXT PRIMARY KEY,
  name                         TEXT NOT NULL,
  source                       TEXT NOT NULL CHECK (source IN ('store', 'crx', 'folder')),
  version                      TEXT NOT NULL,
  previous_version             TEXT,
  available_version            TEXT,
  review_permissions           TEXT,
  manifest_version             INTEGER NOT NULL,
  minimum_chrome_version       TEXT,
  permissions                  TEXT NOT NULL DEFAULT '[]',
  host_permissions             TEXT NOT NULL DEFAULT '[]',
  content_script_matches       TEXT NOT NULL DEFAULT '[]',
  has_web_accessible_resources INTEGER NOT NULL DEFAULT 0,
  icon_path                    TEXT,
  added_at                     TEXT NOT NULL,
  updated_at                   TEXT NOT NULL,
  last_checked_at              TEXT,
  removed_at                   TEXT,
  managed_settings             TEXT
);

CREATE TABLE IF NOT EXISTS group_extensions (
  group_id     TEXT NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
  extension_id TEXT NOT NULL REFERENCES extensions(id) ON DELETE CASCADE,
  PRIMARY KEY (group_id, extension_id)
);

-- One row per extension that every profile inherits, with or without a group.
CREATE TABLE IF NOT EXISTS all_profile_extensions (
  extension_id TEXT PRIMARY KEY REFERENCES extensions(id) ON DELETE CASCADE
);

-- state is the profile's own choice; no row follows the group. A NULL state is a
-- row that only carries purge_pending for a profile that follows its group.
-- purge_pending 1 asks the next launch to clear the extension data (spec 2.10).
CREATE TABLE IF NOT EXISTS profile_extensions (
  profile_id      TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  extension_id    TEXT NOT NULL REFERENCES extensions(id) ON DELETE CASCADE,
  state           TEXT CHECK (state IS NULL OR state IN ('on', 'off')),
  purge_pending   INTEGER NOT NULL DEFAULT 0,
  data_removed_at TEXT,
  PRIMARY KEY (profile_id, extension_id)
);

CREATE INDEX IF NOT EXISTS idx_profile_extensions_extension ON profile_extensions(extension_id);

-- What a Chrome Web Store page said about an extension (extensions-marketplace spec 2.5). One
-- row per Chrome id, in the library or not. The icon route reads icon_url. A NULL column is a
-- value the page did not give.
CREATE TABLE IF NOT EXISTS store_listings (
  id           TEXT PRIMARY KEY,
  name         TEXT NOT NULL,
  description  TEXT NOT NULL DEFAULT '',
  icon_url     TEXT,
  users        INTEGER,
  rating       REAL,
  rating_count INTEGER,
  fetched_at   TEXT NOT NULL
);

-- Team sharing (spec 2026-11-22-team-sharing 2.3, 2.7, 2.8, 2.11, 3.1). New
-- tables only, so the IF NOT EXISTS loader adds them to an existing database.
-- No team secret lives here: the session and the machine key are keychain
-- entries team/session and team/machine-key.

-- The team binding of a shared profile. The profile keeps its local id as its
-- team id (D17). The two highest columns hold the highest values the core has
-- seen, so a lower head or record version from the server is refused (R216).
-- sync_state is a SyncState of contracts/src/teamApi.ts; conflict_json is a
-- ConflictView.
CREATE TABLE IF NOT EXISTS team_profiles (
  profile_id             TEXT PRIMARY KEY REFERENCES profiles(id) ON DELETE CASCADE,
  team_group_id          TEXT NOT NULL,
  local_rev              INTEGER NOT NULL,
  record_version         INTEGER NOT NULL,
  key_version            INTEGER NOT NULL,
  highest_head_rev       INTEGER NOT NULL,
  highest_record_version INTEGER NOT NULL,
  sync_state             TEXT NOT NULL,
  conflict_json          TEXT,
  -- The fence of the run lock this core holds, null when it holds none.
  fence                  INTEGER,
  lock_kind              TEXT,
  checkout_until         TEXT,
  upload_pending_since   TEXT
);

-- One row per running team profile engine, so the next core start closes an
-- engine that an earlier core process left behind (spec 2.7, R211).
CREATE TABLE IF NOT EXISTS team_sessions (
  profile_id  TEXT PRIMARY KEY,
  pid         INTEGER NOT NULL,
  socket_path TEXT,
  core_pid    INTEGER NOT NULL,
  started_at  TEXT NOT NULL
);

-- The last server answers for offline display (spec 2.3): the profile list,
-- the poll cursor, members and groups, each as JSON under one key.
CREATE TABLE IF NOT EXISTS team_cache (
  key        TEXT PRIMARY KEY,
  json       TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

-- Activity events waiting for POST /v1/events (spec 2.11, D14). event_json is a
-- TeamEventIn; sent_at is null until the server accepts it.
CREATE TABLE IF NOT EXISTS activity_outbox (
  id         TEXT PRIMARY KEY,
  at         TEXT NOT NULL,
  event_json TEXT NOT NULL,
  sent_at    TEXT
);

CREATE INDEX IF NOT EXISTS idx_activity_outbox_unsent ON activity_outbox(sent_at, at);

-- Captcha solver attempts (captcha-solvers spec 2.9, D10): one row per attempt.
-- kind, solver_id and outcome are the ids of contracts/src/solvers.ts; solver_id
-- is null when no solver took the captcha. cost_cents is the price-list estimate,
-- 0 for a free solver. The core deletes rows older than 30 days at startup.
-- solver_mode is token or puzzle (captcha puzzle mode spec 2.7), null when no
-- solver took the captcha and on rows from before modes.
CREATE TABLE IF NOT EXISTS solver_events (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  profile_id  TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  tab_id      TEXT NOT NULL,
  at          TEXT NOT NULL,
  host        TEXT NOT NULL,
  kind        TEXT NOT NULL,
  solver_id   TEXT,
  attempt     INTEGER NOT NULL,
  outcome     TEXT NOT NULL,
  error_code  TEXT,
  duration_ms INTEGER NOT NULL,
  cost_cents  REAL NOT NULL DEFAULT 0,
  solver_mode TEXT
);

CREATE INDEX IF NOT EXISTS idx_solver_events_at ON solver_events(at);
CREATE INDEX IF NOT EXISTS idx_solver_events_profile ON solver_events(profile_id, at);
