// One store listing (marketplace spec 2.2): the icon, the name, the user count when the listing
// has one, and a description of two lines at most. The action is Install. A listing that the
// library holds shows the Installed chip in its place (R1).

import type { StoreListing } from "../../api/types.ts";
import { useCoreClient } from "../../app/CoreClientContext.tsx";
import { Button } from "../../ui/Button.tsx";
import { Icon } from "../../ui/icons.tsx";
import { Chip } from "../../ui/layout.tsx";
import { ExtensionIcon } from "./ExtensionIcon.tsx";

export interface StoreCardProps {
  listing: StoreListing;
  installed: boolean;
  onInstall(listing: StoreListing): void;
}

export function StoreCard({ listing, installed, onInstall }: StoreCardProps) {
  const client = useCoreClient();
  return (
    <li className="ext-card" aria-label={listing.name}>
      <div className="ext-card-head">
        <ExtensionIcon size="lg" name={listing.name} src={client.storeIconUrl(listing.id)} />
        <span className="ext-name-text">
          <span className="ext-name">{listing.name}</span>
          {listing.users !== null ? (
            <span className="ext-sub">{listing.users.toLocaleString("en-US")} users</span>
          ) : null}
        </span>
        {installed ? (
          <Chip tone="ok">Installed</Chip>
        ) : (
          <Button size="sm" aria-label={`Install ${listing.name}`} onClick={() => onInstall(listing)}>
            <Icon name="download" />
            Install
          </Button>
        )}
      </div>
      <p className="ext-card-text">{listing.description}</p>
    </li>
  );
}
