// The IANA time zones the manual time zone field suggests and accepts. The list
// comes from Intl.supportedValuesOf when the runtime has it. Intl.DateTimeFormat
// decides validity, because the list leaves out names it accepts, such as UTC
// and Asia/Kolkata in Node 22.

export function timeZoneSuggestions(): string[] {
  const intl = Intl as { supportedValuesOf?: (key: "timeZone") => string[] };
  return typeof intl.supportedValuesOf === "function" ? intl.supportedValuesOf("timeZone") : [];
}

// The name with the runtime's letter case ("america/new_york" gives
// "America/New_York"), or null when no time zone has that name. An alias keeps
// its own name: Node resolves Asia/Kolkata to Asia/Calcutta and EST to
// America/Panama, which would surprise the user.
export function canonicalTimeZone(name: string): string | null {
  const trimmed = name.trim();
  if (trimmed.length === 0) return null;
  try {
    const resolved = new Intl.DateTimeFormat("en-US", { timeZone: trimmed }).resolvedOptions().timeZone;
    return resolved.toLowerCase() === trimmed.toLowerCase() ? resolved : trimmed;
  } catch (caught) {
    if (caught instanceof RangeError) return null;
    throw caught;
  }
}
