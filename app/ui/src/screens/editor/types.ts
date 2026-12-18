// The shapes the profile editor groups share (spec section 2.5). EditorDraft is
// the whole working copy of a profile: the identity, the bound device, the proxy
// and the four option groups. Each group reads the draft and sends a patch back
// through the shell, so one state lives in ProfileEditor.

import type {
  DeviceSummary,
  EngineDto,
  ProfileEngine,
  ProfileOptions,
  ProfileStatus,
  ProxyInput,
  TagRef,
} from "../../api/types.ts";
import type { DomainRulesDraft } from "../../app/domainRules.ts";
import type { ProxySourceDraft } from "../../app/proxySourceDraft.ts";

export type RegionMode = "locale" | "proxy" | "manual";

export type EditorSection = "identity" | "device" | "proxy" | "automation" | "extensions" | "self-test";

export interface EditorDraft {
  name: string;
  groupId: string | null;
  color: string;
  notes: string;
  status: ProfileStatus;
  // The save sends their ids as tagIds.
  tags: TagRef[];
  deviceProfileId: string | null;
  device: DeviceSummary | null;
  // The manual proxy. It is saved only when proxySource.source is "static".
  proxy: ProxyInput | null;
  proxySource: ProxySourceDraft;
  // The changes of the domain proxies. Save sends them after the profile.
  domainRules: DomainRulesDraft;
  // "locale" and "proxy" set options.regionSource and send no override.
  // "manual" sends timezoneOverride and geoOverride.
  regionMode: RegionMode;
  // False until the user picks a source. Until then a new profile follows its proxy.
  regionPicked: boolean;
  timezoneOverride: string;
  geoLat: string;
  geoLon: string;
  options: ProfileOptions;
}

export interface GroupProps {
  draft: EditorDraft;
  patch(part: Partial<EditorDraft>): void;
}

// The Chrome version row of an existing profile (engine-version-updates 2.8, 2.9).
// engine is the stored state; the pick of the row lives in draft.options.engineMajor.
export interface EngineRowProps {
  engines: EngineDto[];
  engine: ProfileEngine;
  restoring: boolean;
  onRestore(): void;
}
