// Frames, frame events and load state of the engine IPC (browser-client spec
// 2.5 and 2.6). engine-ipc.md documents each method.

import type { Box } from "./engineIpc.ts";

// "f<FrameTreeNodeId>". It stays the same across navigations of the frame, and
// a snapshot ref "f12n34" names a node of frame "f12".
export type FrameId = string;

export const FRAME_EVENT_RING_ENTRIES = 1000;

export type LoadPhase = "commit" | "domcontentloaded" | "load";

export interface FrameInfo {
  frameId: FrameId;
  // Absent for the main frame.
  parentFrameId?: FrameId;
  url: string;
  name: string;
  origin: string;
  isOOPIF: boolean;
  // Top-level viewport CSS pixels. Absent when the frame has no layout box.
  box?: Box;
  visible: boolean;
  loadState: LoadPhase;
}

export interface ListFramesResult {
  // The main frame first, then each child in document order, depth first.
  frames: FrameInfo[];
}

export type FrameEventKind =
  | "attached"
  | "detached"
  | "navigationStarted"
  | "redirected"
  | "committed"
  | "failed"
  | "domContentLoaded"
  | "load";

export interface FrameEvent {
  seq: number;
  kind: FrameEventKind;
  frameId: FrameId;
  parentFrameId?: FrameId;
  isMainFrame: boolean;
  url?: string;
  name?: string;
  navigationId?: string;
  httpStatus?: number;
  netError?: string;
  // Milliseconds since the Unix epoch.
  timestamp: number;
}

// The shared shape of a cursor read: entries with seq above since, in seq
// order. truncated is true when entries after since left the ring.
export interface CursorParams {
  since?: number;
  limit?: number;
}

export interface ReadFrameEventsResult {
  events: FrameEvent[];
  cursor: number;
  truncated: boolean;
}

export interface LoadState {
  // Committed cross-document navigations of the main frame. An error page
  // does not count.
  navigationCount: number;
  url: string;
  phase: LoadPhase;
  // No request of the readNetwork log in flight for 500 ms.
  idle: boolean;
  // The ERR_* name of the last failed main-frame navigation.
  lastNetError?: string;
  // The HTTP status of the committed main document, when it came over HTTP.
  status?: number;
}

export type LoadWaitState = LoadPhase | "networkidle";

export interface WaitForLoadStateParams {
  state: LoadWaitState;
  // Wait for navigationCount to reach this value first (expect_navigation).
  minNavigationCount?: number;
  timeoutMs: number;
}
