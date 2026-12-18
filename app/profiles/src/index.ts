// @antidetect/profiles manages browser profiles (spec section 2.4). It stores
// every profile in the app SQLite database, so the state is in the database and
// no replica keeps it in memory (instance-agnostic). A profile binds one device
// profile and one proxy reference at creation. The device is fixed for life. A
// clone copies the settings and issues fresh storage and fresh noise seeds, so
// a clone is a new identity. This file is the public type surface.

import type { NoiseSeeds } from "@antidetect/contracts";
import type { ArchiveKey } from "./archive/header.ts";
import type { ArchiveTree } from "./archive/archiveWriter.ts";

// A profile_statuses id (organisation spec 2.4). The seeded ids are new,
// warming, active, flagged and retired; a user status gets a fresh id.
export type ProfileStatus = string;

export interface ProfileTag {
  id: string;
  name: string;
  color: string;
}

// count counts live profiles only (organisation spec 2.3).
export interface TagRecord extends ProfileTag {
  count: number;
}

export interface CreateTagInput {
  name: string;
  color?: string;
}

export interface UpdateTagInput {
  name?: string;
  color?: string;
}

export type TagAssignMode = "add" | "remove";

export interface StatusRecord {
  id: string;
  name: string;
  color: string;
  position: number;
  // Live profiles that hold the status.
  count: number;
}

export interface CreateStatusInput {
  name: string;
  color: string;
}

export interface UpdateStatusInput {
  name?: string;
  color?: string;
}

export interface GeoOverride {
  lat: number;
  lon: number;
}

export interface BrowserProfile {
  id: string;
  name: string;
  groupId?: string;
  color?: string;
  notes?: string;
  status: ProfileStatus;
  // By name. The store always sets it; a profile built by hand in a test may not.
  tags?: ProfileTag[];
  // ISO 8601 time of the move to the trash. Absent on a live profile.
  deletedAt?: string;
  // The bound device profile id in the device database. Fixed at creation (D3).
  deviceProfileId: string;
  proxyId?: string;
  userDataDir: string;
  // Per-profile canvas, audio, WebGL and rects noise seeds, fixed at creation.
  seeds: NoiseSeeds;
  timezoneOverride?: string;
  geoOverride?: GeoOverride;
  createdAt: string;
  lastLaunchedAt?: string;
  lastProxyCheckAt?: string;
  lastSelfTestScore?: number;
  // Set only on a profile the core deletes with its data when it stops.
  ephemeral?: true;
}

export interface CreateProfileInput {
  name: string;
  deviceProfileId: string;
  groupId?: string;
  proxyId?: string;
  color?: string;
  notes?: string;
  ephemeral?: boolean;
  // Absent takes the status at position 0.
  status?: ProfileStatus;
  tagIds?: string[];
}

// The mutable fields of a profile. deviceProfileId, the seeds and the
// user-data-dir are absent, so the device stays immutable. A field set to null
// clears the column. A field left out keeps the current value.
export interface UpdateProfileInput {
  name?: string;
  groupId?: string | null;
  color?: string | null;
  notes?: string | null;
  status?: ProfileStatus;
  // Replaces the tag set.
  tagIds?: string[];
  proxyId?: string | null;
  timezoneOverride?: string | null;
  geoOverride?: GeoOverride | null;
  lastLaunchedAt?: string | null;
  lastProxyCheckAt?: string | null;
  lastSelfTestScore?: number | null;
}

export interface CloneOverrides {
  name?: string;
}

export interface ProfileFilter {
  groupId?: string;
  status?: ProfileStatus;
  // A case-insensitive substring match on the profile name.
  search?: string;
  ephemeral?: boolean;
  // false or absent lists live profiles only, true lists trashed profiles only.
  trashed?: boolean;
}

export interface ProfileGroup {
  id: string;
  name: string;
  color?: string;
  isDefault: boolean;
  createdAt: string;
}

export interface CreateGroupInput {
  name: string;
  color?: string;
}

export interface ExportProfileInput {
  key: ArchiveKey;
  manifest: object;
  secrets: object | null;
  cookies: unknown[];
  extensions?: ArchiveTree[];
  // The folder to archive in place of the profile's user-data-dir, such as the
  // staging copy of a live backup. Absent archives the user-data-dir.
  sourceDir?: string;
  onProgress?(bytesDone: number, bytesTotal: number): void;
}

export interface ProfileStore {
  create(input: CreateProfileInput): Promise<BrowserProfile>;
  get(id: string): Promise<BrowserProfile | null>;
  list(filter?: ProfileFilter): Promise<BrowserProfile[]>;
  update(id: string, patch: UpdateProfileInput): Promise<BrowserProfile>;
  clone(id: string, overrides?: CloneOverrides): Promise<BrowserProfile>;
  remove(id: string): Promise<void>;
  // Write archive format 3 of the profile's user-data-dir to destPath (spec
  // section 2.2). The caller builds the manifest, the secrets and the cookies.
  exportProfile(id: string, destPath: string, input: ExportProfileInput): Promise<string>;
  createGroup(input: CreateGroupInput): Promise<ProfileGroup>;
  listGroups(): Promise<ProfileGroup[]>;
  // Marks the group as the default for new profiles, or clears it. Marking one
  // clears any previous default (default-group spec D2).
  setGroupDefault(id: string, isDefault: boolean): Promise<ProfileGroup>;
  // Trims the name and refuses an empty, long or taken one (group-rename spec 2.2).
  renameGroup(id: string, name: string): Promise<ProfileGroup>;
  removeGroup(id: string): Promise<void>;
  listTags(): Promise<TagRecord[]>;
  createTag(input: CreateTagInput): Promise<TagRecord>;
  updateTag(id: string, patch: UpdateTagInput): Promise<TagRecord>;
  removeTag(id: string): Promise<void>;
  setProfileTags(profileId: string, tagIds: string[]): Promise<BrowserProfile>;
  // Adds the tag to, or removes it from, every listed profile in one
  // transaction. Returns the number of profiles that changed.
  assignTag(tagId: string, profileIds: string[], mode: TagAssignMode): Promise<number>;
  listStatuses(): Promise<StatusRecord[]>;
  createStatus(input: CreateStatusInput): Promise<StatusRecord>;
  updateStatus(id: string, patch: UpdateStatusInput): Promise<StatusRecord>;
  reorderStatuses(ids: string[]): Promise<StatusRecord[]>;
  // Moves every profile with the status, trashed ones too, to replaceWith.
  removeStatus(id: string, replaceWith?: string): Promise<void>;
  // An ISO 8601 time moves the profile to the trash; null restores it.
  setDeletedAt(id: string, deletedAt: string | null): Promise<BrowserProfile>;
}

export { openDatabase, type Db } from "./db.ts";
export { SqliteProfileStore, createProfileStore, type ProfileStoreOptions } from "./profileStore.ts";
export { insertProfileRow } from "./rowMapper.ts";
export { backupKeyId, MIN_PASSPHRASE_LENGTH } from "./crypto.ts";
export { ArchiveError, type ArchiveErrorCode } from "./archive/archiveErrors.ts";
export {
  ARCHIVE_FORMAT_VERSION,
  type ArchiveHeader,
  type ArchiveKey,
  type ArchiveKeyKind,
} from "./archive/header.ts";
export { encodeRecoveryKey, decodeRecoveryKey } from "./archive/recoveryKey.ts";
export {
  EXCLUSION_RULES,
  excludedBy,
  listKeptFiles,
  listTreeFiles,
  type ExclusionRule,
  type KeptFile,
  type KeptFiles,
} from "./archive/exclusions.ts";
export {
  MANIFEST_MAX_BYTES,
  writeProfileArchive,
  type ArchiveTree,
  type WriteArchiveInput,
  type WriteArchiveOptions,
} from "./archive/archiveWriter.ts";
export {
  PREVIEW_SLICE_BYTES,
  extractProfileArchive,
  readArchiveHeader,
  readArchiveManifest,
  type ExtractedArchive,
  type ExtractOptions,
  type KeyResolver,
} from "./archive/archiveReader.ts";
export { SEEDED_STATUSES } from "./organisationMigration.ts";
export { MAX_TAGS_PER_PROFILE } from "./tags.ts";
export { MAX_STATUSES } from "./statuses.ts";
export { MAX_GROUP_NAME } from "./groups.ts";
export {
  ProfileNotFoundError,
  GroupNotFoundError,
  InvalidGroupNameError,
  GroupNameTakenError,
  OrganisationError,
  TagNotFoundError,
  TagExistsError,
  UnknownTagError,
  TooManyTagsError,
  InvalidTagError,
  StatusNotFoundError,
  StatusExistsError,
  UnknownStatusError,
  StatusInUseError,
  LastStatusError,
  OrderMismatchError,
  InvalidStatusError,
} from "./errors.ts";
