// Navigations of the fake tab. A main-frame navigation sends the document
// request, swaps the page, attaches and loads the child frames, sends the load
// requests, and records each frame event and load phase on the way. Frame ids
// come from one counter, so a new frame never reuses the id of a gone one.

import type { CaptureSource, DeviceConfig, FrameEventKind, FrameId } from "@antidetect/contracts";
import { navigationCookies } from "./cookieJar.ts";
import { routeDocument, type DocumentRoute } from "./documentRoutes.ts";
import { downloadContentFor } from "./fixtureRequests.ts";
import { frameDocument } from "./frameFixture.ts";
import type { LoadTracker } from "./loadTracker.ts";
import { buildPage, titleForUrl, type BuildOptions } from "./pageFixtures.ts";
import type { ChildFrame, DocumentModel, DownloadContent, PageModel } from "./pageModel.ts";
import { renderDocument } from "./pageRender.ts";
import type { PageTraffic, RequestContext } from "./pageTraffic.ts";
import type { RequestSpec } from "./traffic.ts";

// The main frame of the launch tab. A tab from newTab draws its main frame id
// from the shared frame counter.
export const MAIN_FRAME_ID: FrameId = "f1";

// The frame ids and refs of one tab. nextFrameId is shared by every tab of the
// engine, so a frame id names one frame of one tab only.
export interface TabFrames {
  mainFrameId: FrameId;
  nextFrameId: () => FrameId;
  refPrefix: string;
}

export const FRAMELESS_SOURCES: CaptureSource[] = ["sharedWorker", "serviceWorker"];

export function originOf(url: string): string {
  try {
    return new URL(url).origin;
  } catch {
    return "null";
  }
}

export class PageLoader {
  private navigations = 0;

  constructor(
    private readonly traffic: PageTraffic,
    private readonly tracker: LoadTracker,
    private readonly device: () => DeviceConfig,
    private readonly frames: TabFrames,
  ) {}

  blankPage(): PageModel {
    return buildPage("about:blank", this.buildOptions());
  }

  // The file a download of the URL serves. startDownload reads the bytes.
  downloadFor(url: string): DownloadContent {
    return downloadContentFor(url);
  }

  // The request context of a document: worker sources outside a frame carry
  // no frameId.
  contextFor(doc: DocumentModel, source: CaptureSource): RequestContext {
    const context: RequestContext = { device: this.device(), initiatorUrl: doc.url };
    if (!FRAMELESS_SOURCES.includes(source)) context.frameId = doc.frameId;
    return context;
  }

  // initiatorUrl is the URL of the document whose link started it, absent for
  // the navigate method. A net error gives the error page and route.netError.
  navigateMain(previous: PageModel, url: string, initiatorUrl?: string): { page: PageModel; route: DocumentRoute } {
    const navigationId = this.nextNavigationId();
    this.traffic.abortAll("ERR_ABORTED");
    const route = this.routeFor(url);
    this.record("navigationStarted", previous, { url, navigationId });
    for (const hop of route.redirects) this.record("redirected", previous, { url: route.url, navigationId, httpStatus: hop.status });
    const page = route.netError === undefined ? buildPage(route.url, this.buildOptions()) : this.errorPage(url);
    if (route.http) this.sendDocument(page, route, { device: this.device(), frameId: this.frames.mainFrameId, navigationId, ...(initiatorUrl === undefined ? {} : { initiatorUrl }) });
    for (const frame of previous.frames) this.record("detached", frame, {});
    if (route.netError !== undefined) {
      this.record("failed", page, { url, navigationId, netError: route.netError });
      this.tracker.mainFailed(url, route.netError);
      this.tracker.mainCommitted(url, undefined, false);
      this.tracker.mainPhase("load");
      return { page, route };
    }
    this.record("committed", page, { url: page.url, navigationId, ...(route.status === undefined ? {} : { httpStatus: route.status }) });
    this.tracker.mainCommitted(page.url, route.status, true);
    this.record("domContentLoaded", page, {});
    this.tracker.mainPhase("domcontentloaded");
    for (const frame of page.frames) {
      this.record("attached", frame, { name: frame.name });
      this.loadChild(frame, page.url);
    }
    this.sendLoadRequests(page);
    this.record("load", page, {});
    this.tracker.mainPhase("load");
    return { page, route };
  }

  // A navigation inside a child frame, started by its own document.
  navigateChild(page: PageModel, frame: ChildFrame, url: string): void {
    const index = page.frames.indexOf(frame);
    const slot = { id: frame.frameId, name: frame.name, src: url, isOOPIF: originOf(url) !== originOf(page.url) };
    const next = frameDocument(slot, frame.parentFrameId, url, "commit");
    page.frames[index] = next;
    this.loadChild(next, frame.url);
  }

  sendLoadRequests(doc: DocumentModel): void {
    for (const spec of doc.loadRequests) this.traffic.send(spec, this.contextFor(doc, spec.source));
  }

  private loadChild(frame: ChildFrame, initiatorUrl: string): void {
    const navigationId = this.nextNavigationId();
    this.record("navigationStarted", frame, { url: frame.url, navigationId });
    const route = this.routeFor(frame.url);
    const context: RequestContext = { device: this.device(), frameId: frame.frameId, navigationId, initiatorUrl };
    this.sendDocument(frame, route, context, "iframe");
    if (route.netError !== undefined) {
      frame.elements = [];
      frame.loadState = "load";
      this.record("failed", frame, { url: frame.url, navigationId, netError: route.netError });
      return;
    }
    this.record("committed", frame, { url: frame.url, navigationId, ...(route.status === undefined ? {} : { httpStatus: route.status }) });
    this.record("domContentLoaded", frame, {});
    this.sendLoadRequests(frame);
    frame.loadState = "load";
    this.record("load", frame, {});
  }

  // A document whose proxy rule is missing fails before any redirect.
  private routeFor(url: string): DocumentRoute {
    const route = routeDocument(url);
    const netError = route.http ? this.traffic.routeError(url) : undefined;
    return netError === undefined ? route : { url, redirects: [], http: true, netError };
  }

  private sendDocument(doc: DocumentModel, route: DocumentRoute, context: RequestContext, resourceType = "document"): void {
    const response: RequestSpec["response"] =
      route.netError !== undefined
        ? { netError: route.netError }
        : {
            status: route.status ?? 200,
            mimeType: "text/html",
            body: Buffer.from(renderDocument(doc)),
            setCookies: navigationCookies(route.url),
          };
    this.traffic.send({ method: "GET", url: route.url, resourceType, source: "navigation", redirects: route.redirects, response }, context);
  }

  private errorPage(url: string): PageModel {
    const page = buildPage("about:blank", this.buildOptions());
    return { ...page, url, title: titleForUrl(url), elements: [] };
  }

  private record(kind: FrameEventKind, doc: DocumentModel, fields: { url?: string; name?: string; navigationId?: string; httpStatus?: number; netError?: string }): void {
    const parentFrameId = (doc as Partial<ChildFrame>).parentFrameId;
    this.tracker.record({
      kind,
      frameId: doc.frameId,
      isMainFrame: parentFrameId === undefined,
      ...(parentFrameId === undefined ? {} : { parentFrameId }),
      ...fields,
    });
  }

  private nextNavigationId(): string {
    this.navigations += 1;
    return `nav-${this.navigations}`;
  }

  private buildOptions(): BuildOptions {
    const { availWidth, availHeight } = this.device().screen;
    return {
      mainFrameId: this.frames.mainFrameId,
      nextFrameId: this.frames.nextFrameId,
      viewport: { width: availWidth, height: availHeight },
      refPrefix: this.frames.refPrefix,
    };
  }
}
