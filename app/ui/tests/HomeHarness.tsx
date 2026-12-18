// The profile list with the sidebar and the shared ProfilesNav, the way the app shell wires
// them, for a test that drives the home without the whole app. The ToastProvider stands in for
// the one of the app root.

import { ToastProvider } from "../src/ui/ToastProvider.tsx";
import { Sidebar } from "../src/app/Sidebar.tsx";
import { useProfilesNav } from "../src/app/useProfilesNav.ts";
import { ProfileList, type ProfileListProps } from "../src/screens/ProfileList.tsx";

export type HomeHarnessProps = Omit<ProfileListProps, "nav">;

export function HomeHarness(props: HomeHarnessProps) {
  return (
    <ToastProvider>
      <HomeWithNav {...props} />
    </ToastProvider>
  );
}

function HomeWithNav(props: HomeHarnessProps) {
  const nav = useProfilesNav(props.reloadToken);
  return (
    <>
      <Sidebar
        view="profiles"
        inTeam={false}
        nav={nav}
        pinned={false}
        onNavigate={() => undefined}
        onFilter={nav.showProfiles}
        onTrash={nav.showTrash}
      />
      <ProfileList nav={nav} {...props} />
    </>
  );
}
