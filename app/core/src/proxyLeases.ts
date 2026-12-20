// The lease side of a provider or script proxy (spec 2026-11-19-programmable-proxy
// 2.3, 2.4, 2.9). A launch builds a lease manager over the source, reuses or
// acquires a lease, and hands the manager to the engine host, which runs the relay.
// Renew, the lease read, the event log and the proxy state go through here too.
// With an exit gate in effect, each lease check also runs the gate (exit gate D1, D2).
// A lease belongs to the profile proxy, rule id PROFILE_LEASE, or to one proxy rule
// (tab-and-domain-proxy D10). Each has its own manager and renews alone.

import {
  DEFAULT_LEASE_POLICY,
  GATED_MAX_ATTEMPTS,
  createLeaseManager,
  leaseToProxyConfig,
  resolveGate,
  type GateConfig,
  type GateReport,
  type GateRunDeps,
  type Lease,
  type LeaseCheckResult,
  type LeaseClock,
  type LeaseManager,
  type LeasePolicy,
  type LeaseRecoveryPolicy,
  type LeaseRecoveryState,
  type ProxyChecker,
  type ProxyCheckResult,
} from "@antidetect/proxy";
import type { ProxyConfig } from "@antidetect/contracts";
import type { LaunchProxyRecovery } from "./dto.ts";
import { HttpError, notFound, unprocessable } from "./errors.ts";
import type { ProbeIdentity } from "./launchDevice.ts";
import { PROFILE_LEASE, type LeaseDto, type LeaseEventDto, type LeaseState, type LeaseStore } from "./leaseStore.ts";
import type { ExitRegion } from "./localeConfig.ts";
import type { AccountLeaseSettings } from "./proxyAccounts.ts";
import type { SourceConfig } from "./proxySourceConfig.ts";
import { runGateCheck } from "./proxyGate.ts";
import { buildProxySource, type LeaseSlot, type ProxySourceDeps } from "./proxySources.ts";
import type { ProxyRecord, ProxyStore } from "./proxyStore.ts";

export interface ProxyLeaseServiceDeps {
  proxyStore: ProxyStore;
  leases: LeaseStore;
  sources: ProxySourceDeps;
  checker: ProxyChecker;
  // The recovery of the core settings, read at each launch.
  recoverySettings: () => LeaseRecoveryPolicy;
  // The User-Agent and Accept-Language the gate probes send for a profile.
  identityFor: (profileId: string) => Promise<ProbeIdentity>;
  // How the gate probes reach the exit: through the lease, or a fake in tests.
  gateRun: GateRunDeps;
  // A fake clock and sleep for tests. Absent, the real ones run.
  clock?: LeaseClock;
  sleep?: (ms: number) => Promise<void>;
}

export interface LeaseLaunch {
  manager: LeaseManager;
  // The exit time zone and location the check of the installed lease read, or null.
  exit: ExitRegion | null;
  // The check of the installed lease. null for a plain PAC script, which holds no lease, and
  // for a launch that opened while its stored lease recovers.
  checked: ProxyCheckResult | null;
  // Set when the launch opened while its stored lease recovers. exit is then the region of the
  // last passed check of that lease.
  recovery: LeaseRecoveryState | null;
}

interface SourceSetting {
  kind: "provider" | "script";
  config: SourceConfig;
}

interface LeaseRun {
  manager: LeaseManager;
  slot: LeaseSlot;
  checked(): ProxyCheckResult | null;
}

function slotKey(profileId: string, ruleId: string): string {
  return `${profileId}/${ruleId}`;
}

function regionOf(result: ProxyCheckResult | null): ExitRegion | null {
  return result ? { timezone: result.timezone || null, geo: result.intel?.geo ?? null } : null;
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

// A check that did not reach the exit. code and status carry the socket code and the proxy's
// HTTP status, so the manager can tell a fault of the host network or a deadline from a
// rejected login.
function unreachable(result: ProxyCheckResult): Error {
  const error: Error & { code?: string; status?: number } = new Error(result.error ?? "the proxy check did not reach the exit");
  if (result.errorCode !== undefined) error.code = result.errorCode;
  if (result.errorStatus !== undefined) error.status = result.errorStatus;
  return error;
}

// The narrowest level that sets a field wins: the core recovery, then the provider account,
// then the profile. readPolicy stores the default maxAttempts when a profile sets none, so a
// gated lease reads that default as unset and gets GATED_MAX_ATTEMPTS. launchAllowed is false
// when the launch has no stored lease and exit region to open on.
function leasePolicy(
  config: SourceConfig,
  gate: GateConfig | null,
  core: LeaseRecoveryPolicy,
  account: AccountLeaseSettings | null,
  launchAllowed: boolean,
): LeasePolicy {
  const stored = config.policy;
  const policy: LeasePolicy = {
    onLaunch: stored.onLaunch ?? DEFAULT_LEASE_POLICY.onLaunch,
    leadSeconds: stored.leadSeconds ?? DEFAULT_LEASE_POLICY.leadSeconds,
    maxAttempts: stored.maxAttempts ?? DEFAULT_LEASE_POLICY.maxAttempts,
  };
  const onFault = stored.onFault ?? account?.onFault;
  if (onFault !== undefined) policy.onFault = onFault;
  const firstSeconds = stored.recoverySeconds ?? core.firstSeconds;
  // A profile first gap over the core longest gap raises the longest gap to it.
  const maxSeconds = Math.max(firstSeconds, stored.recoveryMaxSeconds ?? core.maxSeconds);
  const atLaunch = launchAllowed && (stored.launchRecovery ?? account?.launchRecovery ?? core.atLaunch ?? false);
  policy.recovery = { enabled: stored.recovery ?? core.enabled, firstSeconds, maxSeconds, atLaunch };
  if (gate !== null && policy.maxAttempts === DEFAULT_LEASE_POLICY.maxAttempts) policy.maxAttempts = GATED_MAX_ATTEMPTS;
  return policy;
}

function isWebshare(setting: SourceSetting): boolean {
  return setting.kind === "provider" && setting.config.provider === "webshare";
}

export class ProxyLeaseService {
  // The lease managers of running profiles, for the renew route. The map is per
  // process: the relay runs in this process and the browser is its child process,
  // so another replica cannot reach either. Lease state itself is in the database.
  private readonly running = new Map<string, LeaseRun>();

  constructor(private readonly deps: ProxyLeaseServiceDeps) {}

  setting(proxyId: string | undefined): SourceSetting | null {
    const record = proxyId ? this.deps.proxyStore.record(proxyId) : null;
    if (!record || record.source === "static" || record.sourceConfig === null) return null;
    return { kind: record.source, config: record.sourceConfig };
  }

  // Start the lease of a provider or script proxy. null means a static proxy. The signal
  // stops the manager and its running check, also while it starts.
  async launch(
    profileId: string,
    proxyId: string,
    timezoneOverride: string | null,
    ruleId = PROFILE_LEASE,
    signal?: AbortSignal,
  ): Promise<LeaseLaunch | null> {
    const setting = this.setting(proxyId);
    if (!setting) return null;
    const { leases } = this.deps;
    const stored = await leases.load(profileId, ruleId);
    const displaced = stored !== null && this.sharedOverCap(profileId, ruleId, setting, stored);
    const fromExit = displaced ? (leases.dto(profileId, ruleId)?.exitIp ?? null) : null;
    const run = await this.build(profileId, proxyId, setting, timezoneOverride, displaced ? null : stored, ruleId, signal);
    signal?.addEventListener("abort", () => run.manager.stop(), { once: true });
    try {
      signal?.throwIfAborted();
      await run.manager.start();
      signal?.throwIfAborted();
    } catch (error) {
      run.manager.stop();
      if (isWebshare(setting)) this.restoreHold(profileId, ruleId);
      throw new HttpError(502, `profile ${profileId} got no working proxy lease: ${messageOf(error)}`);
    }
    this.running.set(slotKey(profileId, ruleId), run);
    if (displaced) {
      const toExit = leases.dto(profileId, ruleId)?.exitIp ?? null;
      leases.recordEvent(profileId, { at: this.now(), fault: "exit_changed", fromExit, toExit, reason: "unique" }, ruleId);
    }
    const recovery = run.manager.recovery();
    if (recovery !== null) return { manager: run.manager, exit: leases.exitRegion(profileId, ruleId), checked: null, recovery };
    return { manager: run.manager, exit: regionOf(run.checked()), checked: run.checked(), recovery: null };
  }

  // A failed launch leaves the hold on the last candidate it claimed. The hold goes back to
  // the stored lease with its first claim time, or away when the slot has none.
  private restoreHold(profileId: string, ruleId: string): void {
    const stored = this.deps.leases.dto(profileId, ruleId);
    if (stored) this.deps.sources.holds.set(profileId, ruleId, stored, stored.acquiredAt ?? undefined);
    else this.deps.sources.holds.release(profileId, ruleId);
  }

  // Gives the lease of one rule to another, which loses its own. A running manager keeps running.
  async adopt(profileId: string, fromRule: string, toRule: string): Promise<void> {
    const run = this.running.get(slotKey(profileId, fromRule));
    if (run) {
      run.slot.ruleId = toRule;
      this.running.delete(slotKey(profileId, fromRule));
      this.running.set(slotKey(profileId, toRule), run);
    }
    await this.deps.leases.move(profileId, fromRule, toRule);
  }

  // A running profile switches its relay. A stopped one acquires and stores a lease. An abort
  // of limit ends the renewal with its reason, and the lease of before stays.
  async renew(
    profileId: string,
    proxyId: string | undefined,
    timezoneOverride: string | null,
    ruleId = PROFILE_LEASE,
    limit?: AbortSignal,
  ): Promise<LeaseDto> {
    const setting = this.setting(proxyId);
    if (!proxyId || !setting) throw unprocessable(`profile ${profileId} has no provider or script proxy to renew`);
    const running = this.running.get(slotKey(profileId, ruleId))?.manager;
    if (running) {
      if (running.source.plainPac) throw this.plainPacRenew(profileId);
      if (!(await running.renewNow(limit))) throw this.renewFailed(profileId, ruleId);
      return this.lease(profileId, ruleId);
    }
    const run = await this.build(profileId, proxyId, setting, timezoneOverride, null, ruleId);
    run.slot.leaving = true;
    try {
      if (run.manager.source.plainPac) throw this.plainPacRenew(profileId);
      if (!(await run.manager.renewNow(limit))) throw this.renewFailed(profileId, ruleId);
    } catch (error) {
      if (isWebshare(setting)) this.restoreHold(profileId, ruleId);
      throw error;
    } finally {
      run.manager.stop();
    }
    return this.lease(profileId, ruleId);
  }

  lease(profileId: string, ruleId = PROFILE_LEASE): LeaseDto {
    const lease = this.deps.leases.dto(profileId, ruleId);
    if (!lease) throw notFound(`profile ${profileId} has no stored proxy lease`);
    const setting = this.setting(this.deps.leases.proxyIdOf(profileId, ruleId) ?? undefined);
    if (!setting) return { ...lease, pinned: false, assignment: null };
    const account = this.accountSettings(setting);
    const policy = leasePolicy(setting.config, null, this.deps.recoverySettings(), account, false);
    return { ...lease, pinned: policy.onFault === "same", assignment: account?.assignment ?? null };
  }

  events(profileId: string): LeaseEventDto[] {
    return this.deps.leases.events(profileId);
  }

  state(profileId: string, ruleId = PROFILE_LEASE): LeaseState {
    return this.deps.leases.state(profileId, ruleId);
  }

  // The proxy part of a launch answer: set while the lease of the profile proxy recovers.
  launchRecovery(profileId: string): LaunchProxyRecovery | null {
    const lease = this.deps.leases.dto(profileId);
    if (!lease?.recovering) return null;
    return { state: "recovering", recoveringSince: lease.recoveringSince, nextAttemptAt: lease.nextAttemptAt };
  }

  // When a recovering lease of the profile proxy tries next, else null.
  nextAttemptAt(profileId: string): string | null {
    return this.deps.leases.dto(profileId)?.nextAttemptAt ?? null;
  }

  // The message of the last lease event, which says why a renewal failed.
  lastMessage(profileId: string, ruleId: string): string | null {
    return this.deps.leases.events(profileId, 1, ruleId)[0]?.message ?? null;
  }

  // The stored lease as a launch config, password included, for a manual check.
  async leaseConfig(profileId: string, ruleId = PROFILE_LEASE): Promise<ProxyConfig | null> {
    const lease = await this.deps.leases.load(profileId, ruleId);
    return lease ? leaseToProxyConfig(lease) : null;
  }

  // A provider or script record shows the stored lease endpoint.
  withLease(record: ProxyRecord, profileId: string): ProxyRecord {
    if (record.source === "static") return record;
    const lease = this.deps.leases.dto(profileId);
    return { ...record, type: lease?.type ?? "HTTP", host: lease?.host ?? "", port: lease?.port ?? 0 };
  }

  // Drop the stored lease, for a deleted profile or a changed source.
  forget(profileId: string, withEvents: boolean, ruleId = PROFILE_LEASE): Promise<void> {
    return this.deps.leases.clear(profileId, withEvents, ruleId);
  }

  private now(): number {
    return this.deps.clock?.now() ?? Date.now();
  }

  // The settings of the provider account of a provider source. null for a script.
  private accountSettings(setting: SourceSetting): AccountLeaseSettings | null {
    const provider = setting.config.provider;
    if (setting.kind !== "provider" || provider === undefined) return null;
    return this.deps.sources.accountSettings(provider, setting.config.account);
  }

  // A unique launch does not reuse a stored address that maxProfilesPerAddress older
  // holders already hold. The oldest holders keep it, and this slot moves.
  private sharedOverCap(profileId: string, ruleId: string, setting: SourceSetting, stored: Lease): boolean {
    const account = isWebshare(setting) ? this.accountSettings(setting) : null;
    if (account?.assignment !== "unique") return false;
    const holders = this.deps.sources.holds.holdersOf(stored);
    const own = holders.findIndex((holder) => holder.profileId === profileId && holder.ruleId === ruleId);
    // holdersOf sorts the oldest claim first. A slot with no hold is the newest.
    const older = own === -1 ? holders.length : own;
    return older >= account.maxProfilesPerAddress;
  }

  private plainPacRenew(profileId: string): HttpError {
    return unprocessable(`profile ${profileId} routes through a plain PAC script, which holds no lease to renew; add acquire to the script`);
  }

  private renewFailed(profileId: string, ruleId: string): HttpError {
    const reason = this.lastMessage(profileId, ruleId) ?? "no reason was recorded";
    return new HttpError(502, `every lease renewal attempt for profile ${profileId} failed: ${reason}`);
  }

  private async build(
    profileId: string,
    proxyId: string,
    setting: SourceSetting,
    timezoneOverride: string | null,
    storedLease: Lease | null,
    ruleId: string,
    signal?: AbortSignal,
  ): Promise<LeaseRun> {
    const { leases, proxyStore, checker } = this.deps;
    const { holds } = this.deps.sources;
    const slot: LeaseSlot = { ruleId };
    const built = await buildProxySource(setting.kind, setting.config, profileId, this.deps.sources, slot);
    const holdsAddress = isWebshare(setting);
    const gate = resolveGate(setting.config.gate, built.scriptGate);
    const identity = gate === null ? null : await this.deps.identityFor(profileId);
    // The gate report of each checked candidate, until onLease stores the installed one.
    const reports = new Map<Lease, GateReport>();
    let checked: ProxyCheckResult | null = null;
    const check = async (lease: Lease, renewal?: AbortSignal): Promise<LeaseCheckResult> => {
      const ends = AbortSignal.any([signal, renewal].filter((end) => end !== undefined));
      const result = await checker.check(leaseToProxyConfig(lease), timezoneOverride ?? undefined, ends);
      if (!result.reachable) throw unreachable(result);
      checked = result;
      const at = new Date().toISOString();
      const exitIp = result.exitIp ?? null;
      const intel = result.intel ?? null;
      proxyStore.recordCheck(proxyId, exitIp, result.country ?? null, result.latencyMs ?? null, at, intel);
      const passed: LeaseCheckResult = { exitIp, country: result.country ?? null, timezoneMismatch: result.timezoneMismatch };
      if (gate === null || identity === null) return passed;
      const input = { exitIp, intel, ...identity };
      const report = await runGateCheck(gate, lease, input, this.deps.gateRun, built.accept);
      reports.set(lease, report);
      return { ...passed, gate: report, rejected: report.rejected };
    };
    // Only the profile proxy opens in recovery, and only on a stored lease whose last passed
    // check saved the exit time zone that the fingerprint needs.
    const launchAllowed = storedLease !== null && ruleId === PROFILE_LEASE && leases.exitRegion(profileId, ruleId)?.timezone != null;
    const policy = leasePolicy(setting.config, gate, this.deps.recoverySettings(), this.accountSettings(setting), launchAllowed);
    const manager: LeaseManager = createLeaseManager({
      source: built.source,
      request: built.request,
      policy,
      storedLease,
      storedExitIp: storedLease ? (leases.dto(profileId, ruleId)?.exitIp ?? null) : null,
      check,
      onLease: async (lease, exitIp) => {
        const report = reports.get(lease) ?? null;
        reports.clear();
        await leases.save(profileId, setting.kind, lease, exitIp, report, slot.ruleId);
        leases.setExitRegion(profileId, slot.ruleId, regionOf(checked));
        if (holdsAddress) holds.set(profileId, slot.ruleId, lease);
      },
      // A recovering manager keeps the row: it is the base of each round. A failed launch that
      // kept the stored lease keeps it as the base of the next launch, and a refused renew of a
      // stopped pinned profile keeps the address it had.
      onEvent: async (event) => {
        leases.recordEvent(profileId, event, slot.ruleId);
        const kept = event.storedKept === true || (slot.leaving === true && policy.onFault === "same");
        if (manager.state() === "fail" && !kept) await leases.clear(profileId, false, slot.ruleId);
      },
      // A failed round may have picked another address, so the hold goes back to the base.
      onRecovery: (state) => {
        leases.setRecovery(profileId, slot.ruleId, state);
        if (state !== null && holdsAddress) holds.set(profileId, slot.ruleId, state.base);
      },
      ...(this.deps.clock ? { clock: this.deps.clock } : {}),
      ...(this.deps.sleep ? { sleep: this.deps.sleep } : {}),
    });
    const tracked: LeaseManager = {
      ...manager,
      stop: () => {
        manager.stop();
        built.dispose();
        const key = slotKey(profileId, slot.ruleId);
        const owner = this.running.get(key)?.manager;
        if (owner === tracked) this.running.delete(key);
        // Another manager of the slot may recover it now, so only the owner ends the recovery.
        if (owner === undefined || owner === tracked) leases.setRecovery(profileId, slot.ruleId, null);
      },
    };
    return { manager: tracked, slot, checked: () => checked };
  }
}
