// A round profile mark: two initials in white on the profile color. The browser
// window reads the same helpers from @antidetect/contracts, so a window and its
// tile match. The mark is decorative: the profile name always sits next to it.

import { profileColor, profileInitials } from "@antidetect/contracts";

export type AvatarSize = "sm" | "md" | "lg";

export interface ProfileAvatarProps {
  id: string;
  name: string;
  // The chosen color, or null for the automatic palette color of the id.
  color: string | null;
  size?: AvatarSize;
}

export function ProfileAvatar({ id, name, color, size = "md" }: ProfileAvatarProps) {
  return (
    <span
      className={`avatar avatar-${size}`}
      style={{ backgroundColor: profileColor(id, color) }}
      aria-hidden="true"
    >
      {profileInitials(name)}
    </span>
  );
}
