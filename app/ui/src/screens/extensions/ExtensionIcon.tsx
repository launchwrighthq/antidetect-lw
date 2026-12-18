// The icon of a store listing, a staged package or a library entry (marketplace spec 2.5, R8). The
// caller names the core route in src. With no src, or after a load error, the first letter of the
// name shows, so no row shows a broken image.

import { useState } from "react";

export interface ExtensionIconProps {
  name: string;
  src: string | null;
  size?: "md" | "lg";
}

export function ExtensionIcon({ name, src, size = "md" }: ExtensionIconProps) {
  const [failedSrc, setFailedSrc] = useState<string | null>(null);
  const className = size === "lg" ? "ext-icon ext-icon-lg" : "ext-icon";
  if (src !== null && failedSrc !== src) {
    return <img className={className} src={src} alt="" onError={() => setFailedSrc(src)} />;
  }
  return (
    <span className={className} aria-hidden="true">
      {name.trim().charAt(0) || "?"}
    </span>
  );
}
