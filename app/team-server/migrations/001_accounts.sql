-- Accounts, machines, groups and keys of team-sharing spec 2.2. No column holds
-- a plain key, a group name or a profile name: name_ct, wrapped and
-- sealed_private_key are ciphertext made by a core (D6, D7).

CREATE TABLE users (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email text NOT NULL UNIQUE,
  password_hash text NOT NULL,
  role text NOT NULL CHECK (role IN ('owner', 'admin', 'member', 'viewer')),
  disabled_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX users_one_owner ON users (role) WHERE role = 'owner';

CREATE TABLE machines (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users (id),
  name text NOT NULL,
  public_key text NOT NULL,
  os text NOT NULL,
  approved_by uuid REFERENCES users (id),
  approved_at timestamptz,
  revoked_at timestamptz,
  last_seen_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (user_id, public_key)
);

CREATE TABLE sessions (
  token_sha256 text PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  machine_id uuid NOT NULL REFERENCES machines (id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL,
  last_used_at timestamptz NOT NULL,
  expires_at timestamptz NOT NULL
);
CREATE INDEX sessions_user ON sessions (user_id);
CREATE INDEX sessions_machine ON sessions (machine_id);

CREATE TABLE invites (
  code_sha256 text PRIMARY KEY,
  role text NOT NULL CHECK (role IN ('admin', 'member', 'viewer')),
  created_by uuid NOT NULL REFERENCES users (id),
  created_at timestamptz NOT NULL,
  expires_at timestamptz NOT NULL,
  used_by uuid REFERENCES users (id),
  used_at timestamptz
);

CREATE TABLE login_attempts (
  id bigserial PRIMARY KEY,
  email text NOT NULL,
  at timestamptz NOT NULL,
  ok boolean NOT NULL
);
CREATE INDEX login_attempts_email_at ON login_attempts (email, at DESC);

CREATE TABLE groups (
  id text PRIMARY KEY,
  name_ct text NOT NULL,
  is_default boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX groups_one_default ON groups (is_default) WHERE is_default;

CREATE TABLE group_grants (
  group_id text NOT NULL REFERENCES groups (id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  level text NOT NULL CHECK (level IN ('admin', 'member', 'viewer')),
  PRIMARY KEY (group_id, user_id)
);

CREATE TABLE group_keys (
  group_id text NOT NULL REFERENCES groups (id) ON DELETE CASCADE,
  version integer NOT NULL CHECK (version >= 1),
  created_at timestamptz NOT NULL DEFAULT now(),
  rotation_due boolean NOT NULL DEFAULT false,
  PRIMARY KEY (group_id, version)
);

-- A wrap targets one machine, or the recovery key when recovery is true.
CREATE TABLE key_wraps (
  id bigserial PRIMARY KEY,
  group_id text NOT NULL,
  version integer NOT NULL,
  machine_id uuid REFERENCES machines (id) ON DELETE CASCADE,
  recovery boolean NOT NULL DEFAULT false,
  wrapped text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (group_id, version) REFERENCES group_keys (group_id, version) ON DELETE CASCADE,
  CHECK ((machine_id IS NULL) = recovery)
);
CREATE UNIQUE INDEX key_wraps_machine ON key_wraps (group_id, version, machine_id) WHERE machine_id IS NOT NULL;
CREATE UNIQUE INDEX key_wraps_recovery ON key_wraps (group_id, version) WHERE recovery;

CREATE TABLE recovery (
  id boolean PRIMARY KEY DEFAULT true CHECK (id),
  public_key text NOT NULL,
  sealed_private_key text NOT NULL,
  kdf jsonb NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE agent_tokens (
  id text PRIMARY KEY,
  name text NOT NULL,
  token_sha256 text NOT NULL UNIQUE,
  user_id uuid NOT NULL REFERENCES users (id),
  role_cap text NOT NULL CHECK (role_cap IN ('owner', 'admin', 'member', 'viewer')),
  group_ids text[] NOT NULL,
  created_at timestamptz NOT NULL,
  expires_at timestamptz NOT NULL,
  revoked_at timestamptz,
  last_used_at timestamptz
);
CREATE INDEX agent_tokens_user ON agent_tokens (user_id);

-- The last run of each scheduled job, so a job runs once per interval across
-- every replica (D15).
CREATE TABLE scheduler_runs (
  job text PRIMARY KEY,
  last_run_at timestamptz NOT NULL,
  replica_id text NOT NULL
);
