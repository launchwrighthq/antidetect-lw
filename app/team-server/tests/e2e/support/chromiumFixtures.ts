// A test cookie in the jar file of the fake engine and a Login Data database
// with one saved login in the table layout of Chromium 141. The fake engine's
// headless cookie read returns the jar as the plaintext cookie list of the
// archive, so a scan that finds no plaintext proves the archive encrypts it
// (R106, R215), and core B queues it as a pending import (R210).
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";

export interface TestCookie {
  host: string;
  name: string;
  value: string;
}

// Chromium time: microseconds since 1601-01-01.
function chromiumTime(date: Date): bigint {
  return (BigInt(date.getTime()) + 11_644_473_600_000n) * 1000n;
}

// The format of engine/fake-engine/src/cookieFile.ts at <userDataDir>/Default/Cookies.
export async function seedCookies(userDataDir: string, cookie: TestCookie): Promise<void> {
  await mkdir(join(userDataDir, "Default"), { recursive: true });
  const jar = {
    format: "antidetect-fake-cookies",
    version: 1,
    cookies: [
      {
        name: cookie.name,
        value: cookie.value,
        domain: cookie.host,
        path: "/",
        expires: Math.floor(Date.now() / 1000) + 30 * 86_400,
        httpOnly: false,
        secure: true,
        sameSite: "Lax",
      },
    ],
  };
  await writeFile(join(userDataDir, "Default", "Cookies"), JSON.stringify(jar), { mode: 0o600 });
}

export async function seedSavedLogin(userDataDir: string, origin: string, username: string): Promise<void> {
  await mkdir(join(userDataDir, "Default"), { recursive: true });
  const db = new DatabaseSync(join(userDataDir, "Default", "Login Data"));
  try {
    db.exec(`
      CREATE TABLE meta(key LONGVARCHAR NOT NULL UNIQUE PRIMARY KEY, value LONGVARCHAR);
      INSERT INTO meta VALUES ('version', '43'), ('last_compatible_version', '40');
      CREATE TABLE logins(origin_url VARCHAR NOT NULL, action_url VARCHAR, username_element VARCHAR,
        username_value VARCHAR, password_element VARCHAR, password_value BLOB, submit_element VARCHAR,
        signon_realm VARCHAR NOT NULL, date_created INTEGER NOT NULL, blacklisted_by_user INTEGER NOT NULL,
        scheme INTEGER NOT NULL, password_type INTEGER, times_used INTEGER, form_data BLOB,
        display_name VARCHAR, icon_url VARCHAR, federation_url VARCHAR, skip_zero_click INTEGER,
        generation_upload_status INTEGER, possible_username_pairs BLOB, id INTEGER PRIMARY KEY AUTOINCREMENT,
        date_last_used INTEGER NOT NULL DEFAULT 0, moving_blocked_for BLOB, date_password_modified INTEGER NOT NULL DEFAULT 0,
        sender_email VARCHAR, sender_name VARCHAR, date_received INTEGER, sharing_notification_displayed INTEGER NOT NULL DEFAULT 0,
        keychain_identifier BLOB, sender_profile_image_url VARCHAR, date_last_filled INTEGER NOT NULL DEFAULT 0,
        actor_login_approved INTEGER NOT NULL DEFAULT 0);
    `);
    db.prepare(
      `INSERT INTO logins (origin_url, action_url, username_element, username_value, password_element, password_value,
        signon_realm, date_created, blacklisted_by_user, scheme)
       VALUES (?, ?, 'user', ?, 'pass', x'763130deadbeef', ?, ?, 0, 0)`,
    ).run(`${origin}/login`, `${origin}/login`, username, `${origin}/`, chromiumTime(new Date()));
  } finally {
    db.close();
  }
}
