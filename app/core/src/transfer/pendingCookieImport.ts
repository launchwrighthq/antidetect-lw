// The pending cookie import of a stopped profile (cookie-import-export spec 2.5,
// 3.1). The payload goes to the keychain under cookie-import/<profileId>, and a
// cookie_imports row in state pending holds the mode, the format and the counts,
// never a value. The engine applies it at the next start, before any tab loads.
// A restore on another install queues the archived cookies with mode replace.

import { randomUUID } from "node:crypto";
import type { Db } from "@antidetect/profiles";
import type { KeychainStore } from "@antidetect/proxy";

export interface PendingCookieImport {
  id: string;
  // Puts the keychain entry and the pending rows back as they were before the queue.
  undo(): Promise<void>;
}

export function cookieImportKey(profileId: string): string {
  return `cookie-import/${profileId}`;
}

function pendingIds(db: Db, profileId: string): string[] {
  const rows = db.prepare("SELECT id FROM cookie_imports WHERE profile_id = ? AND state = 'pending'").all(profileId) as {
    id: string;
  }[];
  return rows.map((row) => row.id);
}

// A second import while one is pending replaces it (cookie-import-export 2.5).
export async function queuePendingCookieImport(
  db: Db,
  keychain: KeychainStore,
  profileId: string,
  cookies: readonly unknown[],
): Promise<PendingCookieImport> {
  const key = cookieImportKey(profileId);
  const previousPayload = await keychain.get(key);
  const replaced = pendingIds(db, profileId);
  const id = randomUUID();
  db.transaction(() => {
    db.prepare("UPDATE cookie_imports SET state = 'cancelled' WHERE profile_id = ? AND state = 'pending'").run(profileId);
    db.prepare(
      `INSERT INTO cookie_imports (id, profile_id, created_at, format, mode, state, counts_json, report_json)
       VALUES (?, ?, ?, 'json', 'replace', 'pending', ?, NULL)`,
    ).run(id, profileId, new Date().toISOString(), JSON.stringify({ accepted: cookies.length, skipped: 0 }));
  })();
  await keychain.set(key, JSON.stringify(cookies));
  return {
    id,
    async undo() {
      db.transaction(() => {
        db.prepare("DELETE FROM cookie_imports WHERE id = ?").run(id);
        const back = db.prepare("UPDATE cookie_imports SET state = 'pending' WHERE id = ?");
        for (const old of replaced) back.run(old);
      })();
      if (previousPayload === null) await keychain.remove(key);
      else await keychain.set(key, previousPayload);
    },
  };
}

// Cancel removes the payload and marks the row, as the person's Cancel does.
export async function cancelPendingCookieImport(db: Db, keychain: KeychainStore, profileId: string): Promise<void> {
  db.prepare("UPDATE cookie_imports SET state = 'cancelled' WHERE profile_id = ? AND state = 'pending'").run(profileId);
  await keychain.remove(cookieImportKey(profileId));
}
