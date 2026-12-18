// One create item of a CSV or "Create several" batch (bulk-actions spec 2.9,
// D9). It calls the CoreApi.createProfile of the single route, then the start
// pages, tags and cookies file of the sibling services. A failure after the
// profile row exists removes that profile with its proxy row and user-data-dir,
// so a second import of the fixed file makes no duplicate.

import { parseProxy, proxyEndpointLabel } from "@antidetect/contracts";
import type { BatchDeps, ItemOutcome } from "./batchPlan.ts";
import { proxyInputFromLine } from "./proxyAssign.ts";
import type { StaticProxyInput } from "./proxyStore.ts";
import type { ProxyInput } from "./dto.ts";
import { removeProfileData } from "./profileRemoval.ts";

export interface CreateSpec {
  name: string;
  deviceProfileId: string;
  groupName: string | null;
  groupId: string | null;
  notes: string | null;
  proxy: ProxyInput | null;
  locale: string | null;
  tags: string[];
  startPages: string[];
  cookiesFile: string | null;
  // A device_shortfall warning that the item reports with its result.
  warning: string | null;
}

export type ProxyLineResult = { ok: true; input: StaticProxyInput; label: string } | { ok: false; reason: string };

// One proxy line with its endpoint label. The reason never holds the line.
export function proxyFromLine(line: string): ProxyLineResult {
  const parsed = parseProxy(line);
  if (!parsed.ok) return { ok: false, reason: "the proxy line does not parse in any accepted format" };
  const input = proxyInputFromLine(parsed.proxy);
  return { ok: true, input, label: proxyEndpointLabel(input) };
}

// Groups or tags by name for one batch. An existing name matches without regard
// to case; a new name is created once.
export class NamedRecords {
  private readonly ids = new Map<string, Promise<string>>();

  constructor(
    private readonly list: () => Promise<Array<{ id: string; name: string }>>,
    private readonly create: (name: string) => Promise<{ id: string }>,
  ) {}

  resolve(name: string): Promise<string> {
    const key = name.toLowerCase();
    let id = this.ids.get(key);
    if (!id) {
      id = this.findOrCreate(name);
      this.ids.set(key, id);
    }
    return id;
  }

  private async findOrCreate(name: string): Promise<string> {
    const found = (await this.list()).find((record) => record.name.toLowerCase() === name.toLowerCase());
    return found ? found.id : (await this.create(name)).id;
  }
}

export class CreateExecutor {
  private readonly groups: NamedRecords;
  private readonly tags: NamedRecords | null;

  constructor(private readonly deps: BatchDeps) {
    const { api, organisation } = deps;
    this.groups = new NamedRecords(() => api.listGroups(), (name) => api.createGroup(name));
    this.tags = organisation ? new NamedRecords(() => organisation.listTags(), (name) => organisation.createTag({ name })) : null;
  }

  async run(spec: CreateSpec): Promise<ItemOutcome> {
    const groupId = spec.groupId ?? (spec.groupName ? await this.groups.resolve(spec.groupName) : null);
    const created = await this.deps.api.createProfile({
      name: spec.name,
      deviceProfileId: spec.deviceProfileId,
      groupId,
      notes: spec.notes,
      proxy: spec.proxy,
      ...(spec.locale ? { options: { locale: spec.locale } } : {}),
    });
    try {
      await this.afterCreate(created.id, spec);
    } catch (error) {
      await this.removeCreated(created.id, error);
      throw error;
    }
    return { resultProfileId: created.id, message: spec.warning };
  }

  private async afterCreate(profileId: string, spec: CreateSpec): Promise<void> {
    if (spec.startPages.length > 0) await this.requireOrganisation().writeStartPages(profileId, spec.startPages);
    if (spec.tags.length > 0) {
      const organisation = this.requireOrganisation();
      for (const name of spec.tags) await organisation.assignTag(await this.tags!.resolve(name), [profileId], "add");
    }
    if (spec.cookiesFile) {
      if (!this.deps.cookies) throw new Error("the cookies file import of cookie-import-export is not installed");
      await this.deps.cookies.importCookiesFile(profileId, spec.cookiesFile);
    }
  }

  private requireOrganisation(): NonNullable<BatchDeps["organisation"]> {
    if (!this.deps.organisation) throw new Error("tags and start pages need profile-organisation, which is not installed");
    return this.deps.organisation;
  }

  // A cleanup failure keeps the first error and names the profile left behind.
  private async removeCreated(profileId: string, cause: unknown): Promise<void> {
    const { ctx } = this.deps;
    try {
      const profile = await ctx.profiles.get(profileId);
      if (profile) await ctx.sessions.whileIdle(profileId, () => removeProfileData(ctx, profile));
    } catch (cleanup) {
      const reason = cleanup instanceof Error ? cleanup.message : String(cleanup);
      const first = cause instanceof Error ? cause.message : String(cause);
      throw new Error(`${first}; the half-made profile ${profileId} was not removed: ${reason}`, { cause });
    }
  }
}
