// A country flag as an inline 3:2 SVG from country-flag-icons (MIT), bundled,
// so the app loads no image from the network. A code with no flag gives an
// empty box of the same size. The flag is decorative: the text next to it or
// the label of its control names the country.

import * as FLAGS from "country-flag-icons/react/3x2";

type FlagCode = keyof typeof FLAGS;

export function Flag({ country }: { country: string | null }) {
  const code = country?.toUpperCase() ?? "";
  if (!(code in FLAGS)) return <span className="flag flag-none" aria-hidden="true" />;
  const Svg = FLAGS[code as FlagCode];
  return <Svg className="flag" aria-hidden="true" focusable="false" />;
}
