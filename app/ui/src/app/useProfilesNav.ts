// The profile filters that the sidebar and the profile list share (organisation spec 2.6): the
// home query, the list or trash view, and the groups, statuses, tags and facet counts. The shell
// holds them, so the sidebar shows the filters and their counts on every section. A group write
// shows its result as a toast (home-layout spec 2.7).

import { useCallback, useEffect, useState } from "react";
import type { CoreClient } from "../api/client.ts";
import type { GroupRecord, ProfileFacets, StatusRecord, TagRecord } from "../api/types.ts";
import { loadHomeQuery, saveHomeQuery, type HomeQuery } from "../screens/profileFilter.ts";
import { useToasts } from "../ui/ToastProvider.tsx";
import { useCoreClient } from "./CoreClientContext.tsx";
import { toError } from "./useAsync.ts";

// The core reports a status change within a second or two, so a slow poll keeps every tile and
// count live without hammering the daemon.
export const POLL_MS = 2500;

const viewerStorage = () => window.localStorage;

export type HomeView = "profiles" | "trash";

export interface ProfileLookups {
  groups: GroupRecord[];
  statuses: StatusRecord[];
  tags: TagRecord[];
  facets: ProfileFacets;
}

export interface ProfilesNav {
  query: HomeQuery;
  homeView: HomeView;
  lookups: ProfileLookups | null;
  // The last failed read of the lookups. The next good read clears it.
  lookupsError: Error | null;
  // A search or sort edit: the view and the shown set stay.
  editQuery(next: HomeQuery): void;
  // A filter: the profile list shows with this query.
  showProfiles(next: HomeQuery): void;
  showTrash(): void;
  reloadLookups(): void;
  createGroup(name: string): void;
  setGroupDefault(id: string, isDefault: boolean): void;
  // Rejects with the refusal of the core, so the rename field stays open and shows it.
  renameGroup(id: string, name: string): Promise<void>;
  // The filter on the deleted group falls back to All.
  deleteGroup(id: string): void;
}

async function readLookups(client: CoreClient): Promise<ProfileLookups> {
  const [groups, statuses, tags, facets] = await Promise.all([
    client.listGroups(),
    client.listStatuses(),
    client.listTags(),
    client.profileFacets(),
  ]);
  return { groups, statuses, tags, facets };
}

// reloadToken bumps when another view wrote a profile, so the lookups re-read.
export function useProfilesNav(reloadToken: unknown): ProfilesNav {
  const client = useCoreClient();
  const [query, setQuery] = useState<HomeQuery>(() => loadHomeQuery(viewerStorage));
  const [homeView, setHomeView] = useState<HomeView>("profiles");
  const [lookups, setLookups] = useState<ProfileLookups | null>(null);
  const [lookupsError, setLookupsError] = useState<Error | null>(null);
  const toasts = useToasts();
  const [nonce, setNonce] = useState(0);
  const reloadLookups = useCallback(() => setNonce((value) => value + 1), []);

  useEffect(() => {
    saveHomeQuery(viewerStorage, query);
  }, [query]);

  useEffect(() => {
    let active = true;
    readLookups(client).then(
      (next) => {
        if (!active) return;
        setLookups(next);
        setLookupsError(null);
      },
      (error: unknown) => active && setLookupsError(toError(error)),
    );
    return () => {
      active = false;
    };
  }, [client, reloadToken, nonce]);

  useEffect(() => {
    let active = true;
    const timer = setInterval(() => {
      client.profileFacets().then(
        (facets) => {
          if (!active) return;
          setLookups((current) => (current ? { ...current, facets } : current));
          setLookupsError(null);
        },
        (error: unknown) => active && setLookupsError(toError(error)),
      );
    }, POLL_MS);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [client]);

  const showProfiles = useCallback((next: HomeQuery) => {
    setHomeView("profiles");
    setQuery(next);
  }, []);
  const showTrash = useCallback(() => setHomeView("trash"), []);

  async function writeGroups(runWrite: () => Promise<unknown>, done: string) {
    try {
      await runWrite();
    } catch (error) {
      toasts.show({ tone: "danger", text: toError(error).message });
      return;
    }
    toasts.show({ tone: "ok", text: done });
    reloadLookups();
  }

  const groupName = (id: string) => lookups?.groups.find((group) => group.id === id)?.name ?? "the group";

  return {
    query,
    homeView,
    lookups,
    lookupsError,
    editQuery: setQuery,
    showProfiles,
    showTrash,
    reloadLookups,
    createGroup: (name) => void writeGroups(() => client.createGroup(name), `Created group ${name}`),
    setGroupDefault: (id, isDefault) =>
      void writeGroups(
        () => client.setGroupDefault(id, isDefault),
        isDefault ? `${groupName(id)} is now the default group` : `${groupName(id)} is no longer the default group`,
      ),
    renameGroup: async (id, name) => {
      const before = groupName(id);
      await client.renameGroup(id, name);
      toasts.show({ tone: "ok", text: `Renamed group ${before} to ${name}` });
      reloadLookups();
    },
    deleteGroup: (id) =>
      void writeGroups(async () => {
        await client.deleteGroup(id);
        setQuery((current) => (current.groupId === id ? { ...current, groupId: null } : current));
      }, `Deleted group ${groupName(id)}`),
  };
}
