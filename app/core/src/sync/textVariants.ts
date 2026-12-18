// "Send text" variation (window-synchronizer spec 2.7, D16). Spintax {a|b|c}
// picks one option with the profile's random source, nested groups first, and
// {profile} becomes the profile name. A profile name is never read as spintax.

const PROFILE_TOKEN = "\u0000profile\u0000";
const INNER_GROUP = /\{([^{}]*)\}/;

export function expandText(text: string, profileName: string, random: () => number): string {
  let out = text.split("{profile}").join(PROFILE_TOKEN);
  for (let match = INNER_GROUP.exec(out); match; match = INNER_GROUP.exec(out)) {
    const options = (match[1] ?? "").split("|");
    const pick = options[Math.min(options.length - 1, Math.floor(random() * options.length))] ?? "";
    out = out.slice(0, match.index) + pick + out.slice(match.index + match[0].length);
  }
  return out.split(PROFILE_TOKEN).join(profileName);
}
