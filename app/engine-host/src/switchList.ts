// Adds value to the comma list of --name, as the engine does: the last copy of
// a switch wins, so one merged copy replaces every copy in args.
export function appendToSwitchList(args: readonly string[], name: string, value: string): string[] {
  const prefix = `--${name}=`;
  const copies = args.filter((arg) => arg.startsWith(prefix));
  const list = copies.length > 0 ? copies[copies.length - 1]!.slice(prefix.length) : "";
  const merged = list ? `${list},${value}` : value;
  return [...args.filter((arg) => !arg.startsWith(prefix)), `${prefix}${merged}`];
}
