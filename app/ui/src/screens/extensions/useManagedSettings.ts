// The managed settings of each library entry (extension-settings spec 2.8). The summary does not
// say whether an extension has a managed schema, so the screen reads every entry once per
// version. A row offers Settings only when its schema is not null.

import { useCallback, useEffect, useState } from "react";
import type { ExtensionManagedSettings, ExtensionSummary } from "../../api/types.ts";
import { useCoreClient } from "../../app/CoreClientContext.tsx";
import { useToasts } from "../../ui/ToastProvider.tsx";

export interface ManagedSettingsState {
  // The entries with a managed schema, by extension id.
  withSchema: Map<string, ExtensionManagedSettings>;
  // Keeps the answer of a write, so the next open of the dialog shows it.
  put(answer: ExtensionManagedSettings): void;
}

export function useManagedSettings(extensions: ExtensionSummary[] | null): ManagedSettingsState {
  const client = useCoreClient();
  const toasts = useToasts();
  const [withSchema, setWithSchema] = useState<Map<string, ExtensionManagedSettings>>(new Map());
  // A new version can bring a new schema, so the version is part of the key.
  const key = (extensions ?? []).map((entry) => `${entry.id}@${entry.version}`).join(",");

  useEffect(() => {
    if (extensions === null) return;
    let active = true;
    const entries = extensions.map((entry) => ({ id: entry.id, name: entry.name }));
    void Promise.all(
      entries.map(async (entry) => {
        try {
          return { id: entry.id, answer: await client.getExtensionManagedSettings(entry.id) };
        } catch (caught) {
          const reason = caught instanceof Error ? caught.message : String(caught);
          if (active) toasts.show({ tone: "danger", text: `Could not read the settings of ${entry.name}: ${reason}` });
          return null;
        }
      }),
    ).then((answers) => {
      if (!active) return;
      const found = answers.flatMap((read) =>
        read !== null && read.answer.schema !== null ? [[read.id, read.answer] as const] : [],
      );
      setWithSchema(new Map(found));
    });
    return () => {
      active = false;
    };
    // key stands for the id and version list of extensions.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [client, key, toasts]);

  const put = useCallback((answer: ExtensionManagedSettings) => {
    setWithSchema((current) => new Map(current).set(answer.extensionId, answer));
  }, []);

  return { withSchema, put };
}
