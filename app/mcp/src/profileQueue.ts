// Tool calls to one tab of one profile run in order, so two gestures never
// interleave on one page; calls to two tabs or two profiles run at once
// (agent-control spec 2.10, 2.13). The engine sessions belong to this core
// process, so a per-process chain is the right scope. One queue lives per
// dispatcher, never at module scope.

// The lane of a tool that acts on the whole profile: list_tabs, new_tab,
// get_cookies, set_cookies and clear_cookies. It waits for no tab.
export const PROFILE_LANE = "profile";

export type Lane = typeof PROFILE_LANE | { tab: string };

export class ProfileQueue {
  private readonly tails = new Map<string, Promise<void>>();

  run<T>(profileId: string, lane: Lane, task: () => Promise<T>): Promise<T> {
    const key = queueKey(profileId, lane);
    const previous = this.tails.get(key) ?? Promise.resolve();
    const result = previous.then(task);
    // The caller reads the task's error from result. The tail only orders the
    // next task, so it settles to void either way.
    const tail = result.then(
      () => undefined,
      () => undefined,
    );
    this.tails.set(key, tail);
    void tail.then(() => {
      if (this.tails.get(key) === tail) this.tails.delete(key);
    });
    return result;
  }

  get activeLanes(): number {
    return this.tails.size;
  }
}

// JSON keeps a tab id the engine happens to name "profile" apart from the
// profile lane, and a profile id that holds a separator apart from its tab.
function queueKey(profileId: string, lane: Lane): string {
  return JSON.stringify([profileId, lane]);
}
