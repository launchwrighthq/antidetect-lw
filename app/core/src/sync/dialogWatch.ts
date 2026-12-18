// The dialog outcome check of a sync (window-synchronizer spec 2.8, D20). Each
// poll reads readDialogs of every tab of the leader and the followers by
// cursor. A follower dialog of the leader dialog's type, opened within 10 s
// of it, with another outcome diverges that follower with dialog_outcome.

import type { DialogRecord, TabId } from "@antidetect/contracts";
import type { EngineController } from "@antidetect/mcp";

export const DIALOG_MATCH_MS = 10000;

export interface DialogWatchFollower {
  profileId: string;
  controller: EngineController;
}

export interface DialogWatchOptions {
  leader: EngineController;
  followers: () => DialogWatchFollower[];
  onDiverge: (profileId: string, detail: string) => void;
  now?: () => number;
}

export interface DialogWatch {
  poll(): Promise<void>;
}

// A tab's cursor. A pending record is read again until it closes.
interface TabCursor {
  since: number;
  pending: Set<number>;
}

type Settled = DialogRecord & { outcome: "accepted" | "dismissed" };

class DialogReader {
  private readonly tabs = new Map<TabId, TabCursor>();

  constructor(private readonly controller: () => EngineController) {}

  // The records that closed since the last read.
  async settled(): Promise<Settled[]> {
    const controller = this.controller();
    const { tabs } = await controller.call("listTabs", {});
    const out: Settled[] = [];
    for (const tab of tabs) out.push(...(await this.readTab(controller, tab.id)));
    return out;
  }

  private async readTab(controller: EngineController, tab: TabId): Promise<Settled[]> {
    const cursor = this.tabs.get(tab) ?? { since: 0, pending: new Set<number>() };
    this.tabs.set(tab, cursor);
    const from = cursor.pending.size > 0 ? Math.min(...cursor.pending) - 1 : cursor.since;
    const { dialogs, cursor: next } = await controller.call("readDialogs", { since: from, tab });
    const out: Settled[] = [];
    for (const record of dialogs) {
      const fresh = record.seq > cursor.since || cursor.pending.has(record.seq);
      if (!fresh) continue;
      if (record.outcome === "pending") {
        cursor.pending.add(record.seq);
      } else {
        cursor.pending.delete(record.seq);
        out.push(record as Settled);
      }
    }
    cursor.since = Math.max(cursor.since, next);
    return out;
  }
}

export function createDialogWatch(options: DialogWatchOptions): DialogWatch {
  const now = options.now ?? Date.now;
  const leaderReader = new DialogReader(() => options.leader);
  const followerReaders = new Map<string, DialogReader>();
  let leaderDialogs: Settled[] = [];
  // Follower dialogs that wait for a leader dialog to compare with.
  const waiting = new Map<string, Settled[]>();

  function readerFor(follower: DialogWatchFollower): DialogReader {
    let reader = followerReaders.get(follower.profileId);
    if (!reader) {
      reader = new DialogReader(() => follower.controller);
      followerReaders.set(follower.profileId, reader);
    }
    return reader;
  }

  function counterpart(record: Settled): Settled | undefined {
    return leaderDialogs.find((leader) => leader.type === record.type && Math.abs(leader.openedAt - record.openedAt) <= DIALOG_MATCH_MS);
  }

  function compare(profileId: string, records: Settled[]): Settled[] {
    const still: Settled[] = [];
    for (const record of records) {
      const leader = counterpart(record);
      if (!leader) {
        if (now() - record.openedAt <= DIALOG_MATCH_MS) still.push(record);
        continue;
      }
      if (leader.outcome !== record.outcome) {
        options.onDiverge(profileId, `a ${record.type} dialog was ${record.outcome} here and ${leader.outcome} in the leader`);
      }
    }
    return still;
  }

  return {
    async poll() {
      leaderDialogs.push(...(await leaderReader.settled()));
      leaderDialogs = leaderDialogs.filter((record) => now() - record.openedAt <= 2 * DIALOG_MATCH_MS);
      const followers = options.followers();
      for (const follower of followers) {
        const records = [...(waiting.get(follower.profileId) ?? []), ...(await readerFor(follower).settled())];
        waiting.set(follower.profileId, compare(follower.profileId, records));
      }
      const current = new Set(followers.map((follower) => follower.profileId));
      for (const id of [...followerReaders.keys()]) {
        if (current.has(id)) continue;
        followerReaders.delete(id);
        waiting.delete(id);
      }
    },
  };
}
