// Opens the dialog of a team action on a tile. Check in needs no dialog, so the list runs it
// directly; every other action opens its dialog here.

import type { ProfileSummary } from "../../api/types.ts";
import { ConflictDialog } from "./ConflictDialog.tsx";
import { CancelCheckoutDialog, CheckoutDialog, RevisionsDialog, ShareDialog } from "./ProfileTeamDialogs.tsx";
import { TakeoverDialog } from "./TakeoverDialog.tsx";
import type { TeamTileAction } from "./tileTeam.ts";

export interface TeamTileDialogProps {
  profile: ProfileSummary;
  action: Exclude<TeamTileAction, "checkin">;
  onDone(message: string): void;
  onClose(): void;
}

export function TeamTileDialog({ profile, action, onDone, onClose }: TeamTileDialogProps) {
  const props = { profile, onDone, onClose };
  switch (action) {
    case "takeover":
      return <TakeoverDialog {...props} />;
    case "resolve":
      return <ConflictDialog {...props} />;
    case "checkout":
      return <CheckoutDialog {...props} />;
    case "cancel_checkout":
      return <CancelCheckoutDialog {...props} />;
    case "share":
      return <ShareDialog {...props} />;
    case "revisions":
      return <RevisionsDialog {...props} />;
  }
}
