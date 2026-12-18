-- Team profiles, revisions, run locks and the activity log of team-sharing spec
-- 2.2, 2.7 and 2.11. record_ct and name_ct are ciphertext made by a core (D6).
-- User and machine ids carry no foreign key here: removing a user or a machine
-- never deletes a revision or an event.

CREATE TABLE profiles (
  id text PRIMARY KEY,
  group_id text NOT NULL REFERENCES groups (id),
  record_ct text NOT NULL,
  record_version integer NOT NULL DEFAULT 1,
  key_version integer NOT NULL,
  head_rev integer NOT NULL DEFAULT 0,
  fence_seq bigint NOT NULL DEFAULT 0,
  created_by uuid NOT NULL,
  created_at timestamptz NOT NULL,
  deleted_at timestamptz
);
CREATE INDEX profiles_group ON profiles (group_id);

CREATE TABLE profile_revisions (
  profile_id text NOT NULL REFERENCES profiles (id) ON DELETE CASCADE,
  rev integer NOT NULL CHECK (rev >= 1),
  parent_rev integer,
  object_key text NOT NULL UNIQUE,
  size_bytes bigint NOT NULL CHECK (size_bytes >= 0),
  sha256 text NOT NULL,
  key_version integer NOT NULL,
  machine_id uuid NOT NULL,
  user_id uuid NOT NULL,
  state text NOT NULL CHECK (state IN ('pending', 'committed')),
  created_at timestamptz NOT NULL,
  committed_at timestamptz,
  PRIMARY KEY (profile_id, rev)
);
CREATE INDEX profile_revisions_pending ON profile_revisions (created_at) WHERE state = 'pending';

CREATE TABLE run_locks (
  profile_id text PRIMARY KEY REFERENCES profiles (id) ON DELETE CASCADE,
  kind text NOT NULL CHECK (kind IN ('run', 'checkout')),
  machine_id uuid NOT NULL,
  user_id uuid NOT NULL,
  fence bigint NOT NULL,
  acquired_at timestamptz NOT NULL,
  renewed_at timestamptz NOT NULL,
  expires_at timestamptz NOT NULL,
  stop_requested_by uuid
);

-- Append-only: no route updates or deletes a row; only log retention deletes.
CREATE TABLE activity_events (
  id uuid PRIMARY KEY,
  at timestamptz NOT NULL,
  received_at timestamptz NOT NULL,
  actor_user_id uuid NOT NULL,
  actor_token_id text,
  via text NOT NULL,
  machine_id uuid,
  action text NOT NULL,
  profile_id text,
  group_id text,
  name_ct text,
  detail jsonb NOT NULL DEFAULT '{}'::jsonb
);
CREATE INDEX activity_events_at ON activity_events (at DESC, id DESC);
CREATE INDEX activity_events_received ON activity_events (received_at);
CREATE INDEX activity_events_group ON activity_events (group_id);
CREATE INDEX activity_events_profile ON activity_events (profile_id);
