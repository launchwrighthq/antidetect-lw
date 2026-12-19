// The result type test of client-languages spec 2.5 and D7, run by tsc --noEmit in the typecheck
// script. Each type of src/types/results.ts and the type of the same name in @antidetect/contracts
// must accept each other. A field that differs makes its line fail to compile.

import type * as Contracts from "@antidetect/contracts";
import type * as Node from "../../src/types/results.ts";

/** true when A and B accept each other, else false. */
type Mutual<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false;

export const accepted = {
  Box: true satisfies Mutual<Node.Box, Contracts.Box>,
  SnapshotState: true satisfies Mutual<Node.SnapshotState, Contracts.SnapshotState>,
  A11yNode: true satisfies Mutual<Node.A11yNode, Contracts.A11yNode>,
  SnapshotElement: true satisfies Mutual<Node.SnapshotElement, Contracts.SnapshotElement>,
  Snapshot: true satisfies Mutual<Node.Snapshot, Contracts.Snapshot>,
  ConsoleLevel: true satisfies Mutual<Node.ConsoleLevel, Contracts.ConsoleLevel>,
  ConsoleMessage: true satisfies Mutual<Node.ConsoleMessage, Contracts.ConsoleMessage>,
  NetworkRequest: true satisfies Mutual<Node.NetworkRequest, Contracts.NetworkRequest>,
  EvaluateWorld: true satisfies Mutual<Node.EvaluateWorld, Contracts.EvaluateWorld>,
  KeyModifier: true satisfies Mutual<Node.KeyModifier, Contracts.KeyModifier>,
  PointerButton: true satisfies Mutual<Node.PointerButton, Contracts.PointerButton>,
  CookieSameSite: true satisfies Mutual<Node.CookieSameSite, Contracts.CookieSameSite>,
  CookiePartitionKey: true satisfies Mutual<Node.CookiePartitionKey, Contracts.CookiePartitionKey>,
  Cookie: true satisfies Mutual<Node.Cookie, Contracts.Cookie>,
  CookieInput: true satisfies Mutual<Node.CookieInput, Contracts.CookieInput>,
  SetCookieResult: true satisfies Mutual<Node.SetCookieResult, Contracts.SetCookieResult>,
  TabInfo: true satisfies Mutual<Node.TabInfo, Contracts.TabInfo>,
  ProxyRuleKind: true satisfies Mutual<Node.ProxyRuleKind, Contracts.ProxyRuleKind>,
  ProxyRuleState: true satisfies Mutual<Node.ProxyRuleState, Contracts.ProxyRuleState>,
  ProxyRuleWarning: true satisfies Mutual<Node.ProxyRuleWarning, Contracts.ProxyRuleWarning>,
  ProxyRuleProxy: true satisfies Mutual<Node.ProxyRuleProxy, Contracts.ProxyRuleProxy>,
  ProxyRuleDto: true satisfies Mutual<Node.ProxyRuleDto, Contracts.ProxyRuleDto>,
  ProxyRulesDto: true satisfies Mutual<Node.ProxyRulesDto, Contracts.ProxyRulesDto>,
  SetDomainProxyResult: true satisfies Mutual<Node.SetDomainProxyResult, Contracts.SetDomainProxyResult>,
  LoadPhase: true satisfies Mutual<Node.LoadPhase, Contracts.LoadPhase>,
  LoadWaitState: true satisfies Mutual<Node.LoadWaitState, Contracts.LoadWaitState>,
  FrameInfo: true satisfies Mutual<Node.FrameInfo, Contracts.FrameInfo>,
  FrameEventKind: true satisfies Mutual<Node.FrameEventKind, Contracts.FrameEventKind>,
  FrameEvent: true satisfies Mutual<Node.FrameEvent, Contracts.FrameEvent>,
  LoadState: true satisfies Mutual<Node.LoadState, Contracts.LoadState>,
  CaptureSource: true satisfies Mutual<Node.CaptureSource, Contracts.CaptureSource>,
  HeaderEntry: true satisfies Mutual<Node.HeaderEntry, Contracts.HeaderEntry>,
  HeaderList: true satisfies Mutual<Node.HeaderList, Contracts.HeaderList>,
  RequestBodyPart: true satisfies Mutual<Node.RequestBodyPart, Contracts.RequestBodyPart>,
  CaptureState: true satisfies Mutual<Node.CaptureState, Contracts.CaptureState>,
  BodyState: true satisfies Mutual<Node.BodyState, Contracts.BodyState>,
  RedirectHop: true satisfies Mutual<Node.RedirectHop, Contracts.RedirectHop>,
  CapturedRequest: true satisfies Mutual<Node.CapturedRequest, Contracts.CapturedRequest>,
  CapturedBody: true satisfies Mutual<Node.CapturedBody, Contracts.CapturedBody>,
  ResponseWaitOutcome: true satisfies Mutual<Node.ResponseWaitOutcome, Contracts.ResponseWaitOutcome>,
  DownloadState: true satisfies Mutual<Node.DownloadState, Contracts.DownloadState>,
  DownloadRecord: true satisfies Mutual<Node.DownloadRecord, Contracts.DownloadRecord>,
  DownloadBodyChunk: true satisfies Mutual<Node.DownloadBodyChunk, Contracts.DownloadBodyChunk>,
  LocatorQueryResult: true satisfies Mutual<Node.LocatorQueryResult, Contracts.LocatorQueryResult>,
  DialogType: true satisfies Mutual<Node.DialogType, Contracts.DialogType>,
  DialogAction: true satisfies Mutual<Node.DialogAction, Contracts.DialogAction>,
  DialogOutcome: true satisfies Mutual<Node.DialogOutcome, Contracts.DialogOutcome>,
  DialogRecord: true satisfies Mutual<Node.DialogRecord, Contracts.DialogRecord>,
  SolverKind: true satisfies Mutual<Node.SolverKind, Contracts.SolverKind>,
  SolverId: true satisfies Mutual<Node.SolverId, Contracts.SolverId>,
  SolverOutcome: true satisfies Mutual<Node.SolverOutcome, Contracts.SolverOutcome>,
  SolverEntryMode: true satisfies Mutual<Node.SolverEntryMode, Contracts.SolverEntryMode>,
  SolverEntryRef: true satisfies Mutual<Node.SolverEntryRef, Contracts.SolverEntryRef>,
  CaptchaStateEntry: true satisfies Mutual<Node.CaptchaStateEntry, Contracts.CaptchaStateEntry>,
  SolveCaptchaResult: true satisfies Mutual<Node.SolveCaptchaResult, Contracts.SolveCaptchaResult>,
  TabKind: true satisfies Mutual<Node.TabKind, Contracts.TabKind>,
  ExtensionSurfaceKind: true satisfies Mutual<Node.ExtensionSurfaceKind, Contracts.ExtensionSurfaceKind>,
  ExtensionSiteAccess: true satisfies Mutual<Node.ExtensionSiteAccess, Contracts.ExtensionSiteAccess>,
  ExtensionBackgroundContext: true satisfies Mutual<Node.ExtensionBackgroundContext, Contracts.ExtensionBackgroundContext>,
  ExtensionActionInfo: true satisfies Mutual<Node.ExtensionActionInfo, Contracts.ExtensionActionInfo>,
  ExtensionCommandInfo: true satisfies Mutual<Node.ExtensionCommandInfo, Contracts.ExtensionCommandInfo>,
  ExtensionEntry: true satisfies Mutual<Node.ExtensionEntry, Contracts.ExtensionEntry>,
  InstallExtensionToolResult: true satisfies Mutual<Node.InstallExtensionToolResult, Contracts.InstallExtensionToolResult>,
  ExtensionPrompt: true satisfies Mutual<Node.ExtensionPrompt, Contracts.ExtensionPrompt>,
  ExtensionMenuItemType: true satisfies Mutual<Node.ExtensionMenuItemType, Contracts.ExtensionMenuItemType>,
  ExtensionMenuItem: true satisfies Mutual<Node.ExtensionMenuItem, Contracts.ExtensionMenuItem>,
  CookieFileFormat: true satisfies Mutual<Node.CookieFileFormat, Contracts.CookieFileFormat>,
  CookieFileFormatOption: true satisfies Mutual<Node.CookieFileFormatOption, Contracts.CookieFileFormatOption>,
  CookieImportMode: true satisfies Mutual<Node.CookieImportMode, Contracts.CookieImportMode>,
  CookieReportStatus: true satisfies Mutual<Node.CookieReportStatus, Contracts.CookieReportStatus>,
  CookieReportEntry: true satisfies Mutual<Node.CookieReportEntry, Contracts.CookieReportEntry>,
  CookieImportWarning: true satisfies Mutual<Node.CookieImportWarning, Contracts.CookieImportWarning>,
  CookieImportSummary: true satisfies Mutual<Node.CookieImportSummary, Contracts.CookieImportSummary>,
  CookieImportReport: true satisfies Mutual<Node.CookieImportReport, Contracts.CookieImportReport>,
  CookieExportLeftOut: true satisfies Mutual<Node.CookieExportLeftOut, Contracts.CookieExportLeftOut>,
};

// An optional field missing from a copy still passes Mutual, so the state fields are read here.
export function readStates(element: Node.SnapshotElement, node: Node.A11yNode): (boolean | "mixed" | undefined)[] {
  const checked: boolean | "mixed" | undefined = element.checked;
  const pressed: boolean | "mixed" | undefined = element.pressed;
  const disabled: true | undefined = element.disabled;
  const expanded: boolean | undefined = node.expanded;
  const selected: boolean | undefined = node.selected;
  return [checked, pressed, disabled, expanded, selected];
}

export function readProxyLabels(tab: Node.TabInfo, contract: Contracts.TabInfo): (string | undefined)[] {
  return [tab.proxyRule, tab.proxy, contract.proxyRule, contract.proxy];
}

// The control: a copy with one changed field must fail, or the checks above prove nothing.
type ChangedBox = Omit<Node.Box, "x"> & { x: string };
// @ts-expect-error a Box whose x is a string does not accept the contracts Box.
export const changed: Mutual<ChangedBox, Contracts.Box> = true;
