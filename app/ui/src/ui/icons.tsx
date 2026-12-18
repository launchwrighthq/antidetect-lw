// The line icons of the kit: a 16-unit grid, 1.5 px stroke,
// currentColor. An icon is decorative; the control that holds it carries the name.

import type { ReactElement } from "react";

const FILL = { fill: "currentColor", stroke: "none" } as const;

const PATHS = {
  user: (
    <>
      <circle cx="8" cy="5.5" r="2.8" />
      <path d="M2.5 14a5.5 5.5 0 0 1 11 0" />
    </>
  ),
  laptop: <path d="M3 3.5h10a1 1 0 0 1 1 1V11H2V4.5a1 1 0 0 1 1-1zM1 11h14l-1 1.5H2z" />,
  monitor: <path d="M2.5 2.5h11a1 1 0 0 1 1 1v6.5a1 1 0 0 1-1 1h-11a1 1 0 0 1-1-1V3.5a1 1 0 0 1 1-1zM5.5 13.5h5M8 11v2.5" />,
  phone: <path d="M5.5 1.5h5a1 1 0 0 1 1 1v11a1 1 0 0 1-1 1h-5a1 1 0 0 1-1-1v-11a1 1 0 0 1 1-1zM7 12.5h2" />,
  settings: (
    <>
      <circle cx="8" cy="8" r="2.2" />
      <path d="M8 1.5v2M8 12.5v2M1.5 8h2M12.5 8h2M3.4 3.4l1.4 1.4M11.2 11.2l1.4 1.4M3.4 12.6l1.4-1.4M11.2 4.8l1.4-1.4" />
    </>
  ),
  plus: <path d="M8 3v10M3 8h10" />,
  code: <path d="M5.5 4.5 2 8l3.5 3.5M10.5 4.5 14 8l-3.5 3.5" />,
  close: <path d="M4 4l8 8M12 4l-8 8" />,
  more: (
    <>
      <circle cx="8" cy="3.5" r="1.2" {...FILL} />
      <circle cx="8" cy="8" r="1.2" {...FILL} />
      <circle cx="8" cy="12.5" r="1.2" {...FILL} />
    </>
  ),
  search: (
    <>
      <circle cx="7" cy="7" r="4.5" />
      <path d="M10.5 10.5 14 14" />
    </>
  ),
  download: <path d="M8 2v8.5M4.5 7 8 10.5 11.5 7M2.5 13.5h11" />,
  play: <path d="M5 3.5v9l7.5-4.5z" {...FILL} />,
  stop: <rect x="4" y="4" width="8" height="8" rx="1" {...FILL} />,
  eye: (
    <>
      <path d="M1.5 8S3.9 3.5 8 3.5 14.5 8 14.5 8 12.1 12.5 8 12.5 1.5 8 1.5 8z" />
      <circle cx="8" cy="8" r="2" />
    </>
  ),
  "eye-off": (
    <>
      <path d="M6.4 3.7A6 6 0 0 1 8 3.5c4.1 0 6.5 4.5 6.5 4.5a12 12 0 0 1-1.8 2.4M4.3 4.9C2.5 6.1 1.5 8 1.5 8S3.9 12.5 8 12.5a6 6 0 0 0 3.2-.9" />
      <path d="M6.6 6.6a2 2 0 0 0 2.8 2.8M2 2l12 12" />
    </>
  ),
  copy: (
    <>
      <rect x="5.5" y="5.5" width="8" height="8.5" rx="1.2" />
      <path d="M10.5 5.5V3a1 1 0 0 0-1-1h-6a1 1 0 0 0-1 1v7.5a1 1 0 0 0 1 1h2" />
    </>
  ),
  book: <path d="M8 4.2C6.8 3.2 5 2.8 2 3v9.5c3-.2 4.8.2 6 1.2 1.2-1 3-1.4 6-1.2V3c-3-.2-4.8.2-6 1.2zM8 4.2v9.5" />,
  info: (
    <>
      <circle cx="8" cy="8" r="6" />
      <path d="M8 7.2v4M8 4.8v.1" />
    </>
  ),
  warn: <path d="M8 2.5 14 13H2zM8 6.5v3M8 11.3v.1" />,
  check: <path d="M3 8.5l3 3 7-7" />,
  lock: (
    <>
      <rect x="3.5" y="7" width="9" height="7" rx="1.2" />
      <path d="M5.5 7V5a2.5 2.5 0 0 1 5 0v2" />
    </>
  ),
  chevron: <path d="M4.5 6.5 8 10l3.5-3.5" />,
  history: (
    <>
      <path d="M2.6 6.2A5.75 5.75 0 1 1 2.25 8" />
      <path d="M2.2 3.2v3.2h3.2M8 5v3.2l2.2 1.4" />
    </>
  ),
  // lucide `puzzle`, drawn on its 24-unit grid and scaled to 16. The stroke scales with it.
  puzzle: (
    <g transform="scale(0.6667)" strokeWidth="2.25">
      <path d="M19.44 7.85c-.05.32.06.65.29.88l1.57 1.57c.94.94.94 2.47 0 3.41l-1.61 1.61a.98.98 0 0 1-.84.28c-.47-.07-.8-.48-.97-.93a2.5 2.5 0 1 0-3.21 3.21c.45.17.86.5.93.97a.98.98 0 0 1-.28.84l-1.61 1.61c-.94.94-2.47.94-3.41 0l-1.57-1.57a1.03 1.03 0 0 0-.88-.29c-.49.07-.84.5-1.02.97a2.5 2.5 0 1 1-3.24-3.24c.46-.18.89-.53.97-1.02a1.03 1.03 0 0 0-.29-.88l-1.57-1.57c-.94-.94-.94-2.47 0-3.41L4.23 8.77c.24-.24.58-.35.92-.3.52.08.88.53 1.07 1.01a2.5 2.5 0 1 0 3.26-3.26c-.48-.2-.93-.56-1.01-1.07-.05-.34.06-.68.3-.92l1.53-1.53c.94-.94 2.47-.94 3.41 0l1.57 1.57c.23.23.56.34.88.29.49-.07.84-.5 1.02-.97a2.5 2.5 0 1 1 3.24 3.24c-.46.18-.89.53-.97 1.02z" />
    </g>
  ),
  tag: (
    <>
      <path d="M2 2.5v4.6l6.9 6.9 5.1-5.1L7.1 2H2.5a.5.5 0 0 0-.5.5z" />
      <circle cx="5" cy="5" r="1" />
    </>
  ),
  trash: <path d="M2.5 4h11M6 4V2.5h4V4M4 4l.7 9.5h6.6L12 4M6.8 6.5v4.5M9.2 6.5v4.5" />,
  filter: <path d="M2 3h12L9.5 8.5v4.5l-3-1.5v-3z" />,
  restore: (
    <>
      <path d="M2.8 8a5.2 5.2 0 1 0 1.5-3.7" />
      <path d="M2.5 2.5v3h3" />
    </>
  ),
  note: <path d="M3.5 1.5h6l3 3v10h-9zM9.5 1.5v3h3M5.5 8h5M5.5 10.5h5" />,
  sync: <path d="M13.2 6A5.5 5.5 0 0 0 3.1 5.2M2.8 10a5.5 5.5 0 0 0 10.1.8M13.5 2.5V6H10M2.5 13.5V10H6" />,
  folder: <path d="M1.8 12.5v-9h4.4l1.5 1.8h6.5v7.2z" />,
  star: <path d="M8 1.8l1.9 3.9 4.3.6-3.1 3 .7 4.3L8 11.6 4.2 13.6l.7-4.3-3.1-3 4.3-.6z" />,
  // The lucide pencil, on a 24-unit grid.
  pencil: (
    <g transform="scale(0.6667)" strokeWidth="2.25">
      <path d="M21.174 6.812a1 1 0 0 0-3.986-3.987L3.842 16.174a2 2 0 0 0-.5.83l-1.321 4.352a.5.5 0 0 0 .623.622l4.353-1.32a2 2 0 0 0 .83-.497zM15 5l4 4" />
    </g>
  ),
  // grid and rows: GRID_ICON and TABLE_ICON of the home-layout board script, on a 24-unit grid.
  grid: (
    <g transform="scale(0.6667)" strokeWidth="2.25">
      <path d="M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h7v7h-7z" />
    </g>
  ),
  rows: (
    <g transform="scale(0.6667)" strokeWidth="2.25">
      <path d="M3 4h18M3 9.5h18M3 15h18M3 20.5h18" />
    </g>
  ),
  // The lucide panel-left, on a 24-unit grid.
  sidebar: (
    <g transform="scale(0.6667)" strokeWidth="2.25">
      <rect x="3" y="3" width="18" height="18" rx="2" />
      <path d="M9 3v18" />
    </g>
  ),
  // The lucide minus and square, on a 24-unit grid: the minimize and maximize buttons of a window.
  minus: (
    <g transform="scale(0.6667)" strokeWidth="2.25">
      <path d="M5 12h14" />
    </g>
  ),
  square: (
    <g transform="scale(0.6667)" strokeWidth="2.25">
      <rect x="3" y="3" width="18" height="18" rx="2" />
    </g>
  ),
} satisfies Record<string, ReactElement>;

export type IconName = keyof typeof PATHS;

export function Icon({ name, size = 16 }: { name: IconName; size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      {PATHS[name]}
    </svg>
  );
}

// The yellow warning triangle of the status bar: a filled triangle with a dark
// mark, two colours, so it does not follow currentColor.
export function WarningMark({ size = 16 }: { size?: number }) {
  return (
    <svg className="warning-mark" width={size} height={size} viewBox="0 0 16 16" aria-hidden="true" focusable="false">
      <path className="warning-mark-fill" d="M8 1.75 15 14H1z" strokeLinejoin="round" />
      <path className="warning-mark-line" d="M8 6v3.75M8 11.6v.15" strokeWidth="1.6" strokeLinecap="round" fill="none" />
    </svg>
  );
}
