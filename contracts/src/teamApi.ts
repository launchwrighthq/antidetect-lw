// The team server wire contract and the core-to-UI team types (team-sharing spec
// 2.2 to 2.12). The server routes sit under /v1 and carry camelCase JSON. Every
// time field is ISO 8601 text. A field that ends in Ct is AES-256-GCM ciphertext
// under the group key, base64; the server never reads it (D6).

// Run lock timing in seconds (spec 2.7, D8, Q7).
export const TEAM_LOCK_LEASE_SECONDS = 150;
export const TEAM_HEARTBEAT_SECONDS = 30;
export const TEAM_SELF_STOP_SECONDS = 120;
export const TEAM_CALL_TIMEOUT_SECONDS = 10;
export const TEAM_TAKEOVER_WAIT_SECONDS = 180;

// Core polling and state (spec 2.3, 2.8).
export const TEAM_POLL_SECONDS = 10;
export const TEAM_ONLINE_WINDOW_SECONDS = 60;
export const TEAM_UPLOAD_RETRY_SECONDS = 60;

// Checkout, activity and retention (spec 2.2, 2.9, 2.11, 2.12, Q3, Q4, Q9).
export const TEAM_CHECKOUT_MAX_DAYS = 7;
export const TEAM_EVENT_SKEW_SECONDS = 120;
export const TEAM_REVISIONS_KEPT = 10;
export const TEAM_EVENT_RETENTION_DAYS = 365;
export const TEAM_PURGE_DAYS = 30;
export const TEAM_CONFLICT_KEEP_DAYS = 30;

// Accounts and tokens (spec 2.2, 2.4).
export const TEAM_INVITE_DAYS = 7;
export const TEAM_SESSION_DAYS = 30;
export const TEAM_LOGIN_MAX_FAILURES = 10;
export const TEAM_LOGIN_WINDOW_MINUTES = 15;
export const TEAM_TOKEN_CACHE_MINUTES = 10;
export const TEAM_TOKEN_OFFLINE_CACHE_HOURS = 24;
export const TEAM_SCHEDULER_INTERVAL_MINUTES = 10;

export const TEAM_ROLES = ["owner", "admin", "member", "viewer"] as const;
export type TeamRole = (typeof TEAM_ROLES)[number];

export const GROUP_LEVELS = ["admin", "member", "viewer"] as const;
export type GroupLevel = (typeof GROUP_LEVELS)[number];

export const TEAM_STATES = ["off", "signed_out", "pending_approval", "online", "offline"] as const;
export type TeamState = (typeof TEAM_STATES)[number];

export const LOCK_STATES = ["free", "mine", "other", "stopping", "stale"] as const;
export type LockState = (typeof LOCK_STATES)[number];

export const LOCK_KINDS = ["run", "checkout"] as const;
export type LockKind = (typeof LOCK_KINDS)[number];

export const SYNC_STATES = [
  "synced",
  "downloading",
  "uploading",
  "upload_pending",
  "conflict",
  "waiting_key",
  "not_on_machine",
  "offline",
] as const;
export type SyncState = (typeof SYNC_STATES)[number];

export const ACTIVITY_VIAS = ["ui", "local-api", "mcp", "agent-token", "warmup", "bulk", "server"] as const;
export type ActivityVia = (typeof ACTIVITY_VIAS)[number];

export const STOP_REASONS = ["user", "takeover", "self_stop", "engine_exit"] as const;
export type StopReason = (typeof STOP_REASONS)[number];

// The action table of spec 2.11.
export const ACTIVITY_ACTIONS = [
  "profile.shared",
  "profile.launched",
  "profile.stopped",
  "profile.edited",
  "profile.exported",
  "profile.deleted",
  "profile.restored",
  "lock.takeover_requested",
  "lock.taken_stale",
  "sync.conflict",
  "sync.resolved",
  "member.invited",
  "member.joined",
  "member.role_changed",
  "member.removed",
  "group.grant_changed",
  "machine.enrolled",
  "machine.approved",
  "machine.revoked",
  "token.created",
  "token.revoked",
  "auth.signed_in",
  "auth.sign_in_failed",
] as const;
export type ActivityAction = (typeof ACTIVITY_ACTIONS)[number];

export const TEAM_ERROR_CODES = [
  "forbidden_role",
  "unauthorized",
  "setup_done",
  "login_blocked",
  "invalid_credentials",
  "invite_invalid",
  "locked_elsewhere",
  "stale_parent",
  "stale_fence",
  "sync_conflict",
  "team_offline",
  "record_changed",
  "stop_first",
  "waiting_key",
  "checkout_too_long",
  "not_found",
  "machine_not_approved",
  "invalid_request",
  "email_taken",
] as const;
export type TeamErrorCode = (typeof TEAM_ERROR_CODES)[number];

// The error body of the server and of the core team routes. More fields ride
// along per code: action and role on forbidden_role, and LockedElsewhereFields
// on locked_elsewhere.
export interface TeamErrorBody {
  code: TeamErrorCode;
  message: string;
  [field: string]: unknown;
}

export interface LockedElsewhereFields {
  machineName: string;
  userName: string;
  since: string;
}

export function isTeamRole(value: unknown): value is TeamRole {
  return typeof value === "string" && (TEAM_ROLES as readonly string[]).includes(value);
}

export function isGroupLevel(value: unknown): value is GroupLevel {
  return typeof value === "string" && (GROUP_LEVELS as readonly string[]).includes(value);
}

export function isActivityAction(value: unknown): value is ActivityAction {
  return typeof value === "string" && (ACTIVITY_ACTIONS as readonly string[]).includes(value);
}

export function isActivityVia(value: unknown): value is ActivityVia {
  return typeof value === "string" && (ACTIVITY_VIAS as readonly string[]).includes(value);
}

// The acting user as the permission check sees it (spec 2.5). grants maps a
// group id to the level of a member or viewer in it.
export interface TeamSubject {
  role: TeamRole;
  grants: Record<string, GroupLevel>;
}

// The cap of an agent token (spec 2.4 step 5).
export interface TokenCap {
  roleCap: TeamRole;
  groupIds: string[];
}

// A group key wrap. machineId null is the wrap to the recovery key (spec 2.6).
export interface KeyWrap {
  groupId: string;
  version: number;
  machineId: string | null;
  wrapped: string;
}

export interface TeamUser {
  id: string;
  email: string;
  role: TeamRole;
}

export interface MachineEnrollment {
  name: string;
  publicKey: string;
  os: string;
}

export interface GroupGrant {
  groupId: string;
  level: GroupLevel;
}

// GET /v1/health
export interface HealthResponse {
  status: "ok";
  replicaId: string;
  version: string;
}

// POST /v1/setup: 201, or 410 setup_done once a user exists.
export interface SetupRequest {
  setupToken: string;
  email: string;
  password: string;
}
export interface SetupResponse {
  userId: string;
}

// POST /v1/auth/login
export interface LoginRequest {
  email: string;
  password: string;
  machine: MachineEnrollment;
}
export interface LoginResponse {
  sessionToken: string;
  user: TeamUser;
  machine: { id: string; name: string; approved: boolean };
}

// POST /v1/auth/register answers LoginResponse.
export interface RegisterRequest {
  inviteCode: string;
  email: string;
  password: string;
  machine: MachineEnrollment;
}

// POST /v1/auth/logout has no body and answers 204.

// GET /v1/me
export interface MeResponse {
  user: TeamUser;
  role: TeamRole;
  grants: Record<string, GroupLevel>;
  machine: { id: string; name: string; approved: boolean; revoked: boolean };
}

// POST /v1/invites
export interface CreateInviteRequest {
  role: TeamRole;
}
export interface CreateInviteResponse {
  code: string;
  expiresAt: string;
}

// GET /v1/members answers TeamMember[].
export interface TeamMember {
  id: string;
  email: string;
  role: TeamRole;
  disabledAt: string | null;
  grants: GroupGrant[];
}

// PATCH /v1/members/:id answers TeamMember. DELETE /v1/members/:id answers 204.
export interface UpdateMemberRequest {
  role?: TeamRole;
  disabled?: boolean;
}

// PUT /v1/members/:id/grants answers TeamMember.
export interface SetGrantsRequest {
  grants: GroupGrant[];
}

// GET /v1/machines answers TeamMachine[].
export interface TeamMachine {
  id: string;
  userId: string;
  userEmail: string;
  name: string;
  os: string;
  publicKey: string;
  approvedAt: string | null;
  revokedAt: string | null;
  lastSeenAt: string | null;
}

// POST /v1/machines/:id/approve answers TeamMachine. POST .../revoke answers TeamMachine.
export interface ApproveMachineRequest {
  wraps: KeyWrap[];
}

// GET /v1/groups answers TeamGroup[].
export interface TeamGroup {
  id: string;
  nameCt: string;
  isDefault: boolean;
  keyVersion: number;
  rotationDue: boolean;
}

// POST /v1/groups answers TeamGroup.
export interface CreateGroupRequest {
  id: string;
  nameCt: string;
  isDefault: boolean;
  wraps: KeyWrap[];
}

// GET /v1/keys answers KeyWrap[] of the calling machine.

// GET /v1/keys/pending: wraps an admin core still owes, and groups due a new key version.
export interface MissingWrap {
  groupId: string;
  version: number;
  machineId: string;
  machinePublicKey: string;
}
export interface PendingKeysResponse {
  missing: MissingWrap[];
  rotations: { groupId: string; currentVersion: number }[];
}

// POST /v1/keys/wraps answers 204.
export interface PostWrapsRequest {
  wraps: KeyWrap[];
}

// POST /v1/groups/:id/rotate answers TeamGroup.
export interface RotateGroupRequest {
  version: number;
  wraps: KeyWrap[];
}

// GET /v1/recovery answers RecoveryBundle; POST /v1/recovery stores one (owner only).
// GET /v1/recovery/wraps answers KeyWrap[] with machineId null (owner only).
// GET /v1/recovery/public-key answers RecoveryPublicKey (owner and admin): a
// new or rotated group key is wrapped to recovery with the public key alone.
export interface RecoveryKdf {
  salt: string;
  n: number;
  r: number;
  p: number;
}
export interface RecoveryPublicKey {
  publicKey: string;
}
export interface RecoveryBundle {
  publicKey: string;
  sealedPrivateKey: string;
  kdf: RecoveryKdf;
}

// GET /v1/tokens answers AgentTokenRecord[]. DELETE /v1/tokens/:id answers 204.
export interface AgentTokenRecord {
  id: string;
  name: string;
  roleCap: TeamRole;
  groupIds: string[];
  expiresAt: string;
  revokedAt: string | null;
  lastUsedAt: string | null;
}

// POST /v1/tokens. The token text shows once.
export interface CreateTokenRequest {
  name: string;
  roleCap: TeamRole;
  groupIds: string[];
  expiresInDays: number;
}
export interface CreateTokenResponse {
  token: string;
  record: AgentTokenRecord;
}

// POST /v1/tokens/introspect. Only active is set when the token is not active.
export interface IntrospectRequest {
  token: string;
}
export interface IntrospectResponse {
  active: boolean;
  tokenId?: string;
  name?: string;
  userId?: string;
  roleCap?: TeamRole;
  groupIds?: string[];
  expiresAt?: string;
}

export interface TeamLockInfo {
  kind: LockKind;
  machineId: string;
  machineName: string;
  userId: string;
  userName: string;
  acquiredAt: string;
  expiresAt: string;
  stale: boolean;
  stopRequested: boolean;
}

export interface TeamProfileState {
  id: string;
  groupId: string;
  recordCt: string;
  recordVersion: number;
  keyVersion: number;
  headRev: number;
  headSizeBytes: number | null;
  deletedAt: string | null;
  lock: TeamLockInfo | null;
}

// GET /v1/profiles?since=<cursor>
export interface ListProfilesResponse {
  cursor: string;
  profiles: TeamProfileState[];
}

// POST /v1/profiles answers TeamProfileState. DELETE /v1/profiles/:id answers 204.
export interface CreateProfileRequest {
  id: string;
  groupId: string;
  recordCt: string;
  keyVersion: number;
}

// PATCH /v1/profiles/:id/record, or 409 record_changed.
export interface UpdateRecordRequest {
  recordCt: string;
  expectedRecordVersion: number;
  keyVersion: number;
}
export interface UpdateRecordResponse {
  recordVersion: number;
}

// POST /v1/profiles/:id/lock, or 409 locked_elsewhere with LockedElsewhereFields.
export interface AcquireLockRequest {
  kind: LockKind;
  days?: number;
}
export interface AcquireLockResponse {
  fence: number;
  expiresAt: string;
  kind: LockKind;
}

// POST /v1/profiles/:id/lock/heartbeat
export interface HeartbeatRequest {
  fence: number;
}
export interface HeartbeatResponse {
  expiresAt: string;
  stopRequested: boolean;
}

// DELETE /v1/profiles/:id/lock answers 204.
export interface ReleaseLockRequest {
  fence: number;
}

// POST /v1/profiles/:id/lock/takeover. force takes a stale lock and answers
// AcquireLockResponse; without force the server sets stop_requested_by and answers 202.
export interface TakeoverRequest {
  force: boolean;
}

// DELETE /v1/profiles/:id/checkout (admin cancel) answers 204.

// POST /v1/profiles/:id/revisions
export interface CreateRevisionRequest {
  parentRev: number;
  fence: number;
  sizeBytes: number;
  sha256: string;
  keyVersion: number;
}
export interface CreateRevisionResponse {
  rev: number;
  uploadUrl: string;
}

// POST /v1/profiles/:id/revisions/:rev/commit, or 409 stale_parent or stale_fence.
export interface CommitRevisionRequest {
  fence: number;
}
export interface CommitRevisionResponse {
  headRev: number;
}

// GET /v1/profiles/:id/revisions answers RevisionInfo[], newest first.
export interface RevisionInfo {
  rev: number;
  parentRev: number | null;
  sizeBytes: number;
  sha256: string;
  keyVersion: number;
  machineId: string;
  machineName: string;
  userId: string;
  userEmail: string;
  createdAt: string;
}

// GET /v1/profiles/:id/revisions/:rev/download
export interface DownloadRevisionResponse {
  url: string;
  sha256: string;
  sizeBytes: number;
  keyVersion: number;
}

// An event as the core sends it (spec 2.11). id is a core UUID, so a resend
// is a duplicate. detail never holds a secret value.
export interface TeamEventIn {
  id: string;
  at: string;
  actorTokenId: string | null;
  via: ActivityVia;
  action: ActivityAction;
  profileId: string | null;
  groupId: string | null;
  nameCt: string | null;
  detail: Record<string, unknown>;
}

export interface TeamEventOut extends TeamEventIn {
  receivedAt: string;
  actorUserId: string;
  actorEmail: string;
  machineId: string | null;
  machineName: string | null;
}

// POST /v1/events
export interface PostEventsRequest {
  events: TeamEventIn[];
}
export interface PostEventsResponse {
  accepted: number;
  duplicates: number;
}

// GET /v1/events?profile&user&machine&action&from&to&cursor
export interface ListEventsQuery {
  profile?: string;
  user?: string;
  machine?: string;
  action?: ActivityAction;
  from?: string;
  to?: string;
  cursor?: string;
}
export interface ListEventsResponse {
  events: TeamEventOut[];
  cursor: string | null;
}

// GET /api/team on the local core.
export interface TeamStatus {
  state: TeamState;
  serverUrl: string | null;
  user: { id: string; email: string } | null;
  role: TeamRole | null;
  machine: { id: string; name: string; fingerprint: string; approved: boolean } | null;
  lastContactAt: string | null;
}

export interface ConflictSide {
  machineName: string;
  userName: string;
  at: string;
  sizeBytes: number;
}

export interface ConflictView {
  mine: ConflictSide;
  server: ConflictSide;
}

// The team field of ProfileSummary; null for a local profile (spec 2.3).
export interface ProfileTeamView {
  groupId: string;
  groupName: string | null;
  lock: {
    state: LockState;
    kind: LockKind | null;
    machineName: string | null;
    userName: string | null;
    since: string | null;
    until: string | null;
  };
  sync: {
    state: SyncState;
    localRev: number;
    headRev: number;
    progress: number | null;
  };
  conflict: ConflictView | null;
}

// One row of GET /api/activity, names decrypted by the core. The user and
// machine filters of GET /api/activity take userId and machineId.
export interface ActivityEventView {
  id: string;
  at: string;
  receivedAt: string | null;
  userId: string;
  user: string;
  tokenName: string | null;
  via: ActivityVia;
  machineId: string | null;
  machineName: string | null;
  action: ActivityAction;
  profileId: string | null;
  profileName: string | null;
  groupId: string | null;
  detail: Record<string, unknown>;
}

// One row of GET /api/profiles/:id/revisions on the local core.
export interface RevisionView {
  rev: number;
  parentRev: number | null;
  sizeBytes: number;
  machineName: string;
  userEmail: string;
  createdAt: string;
  isHead: boolean;
  isLocal: boolean;
}
