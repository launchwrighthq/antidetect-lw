// The selector strings behind getByRole, getByText, getByLabel and getByPlaceholder. The syntax is
// the one of contracts/src/mcpLocatorTools.ts. An unquoted value matches a case-insensitive
// substring; a value in double quotes matches exactly. JSON.stringify writes the quoted form, so a
// quote or a backslash in the value is escaped with a backslash.

export function roleSelector(role: string, name?: string, exact = false): string {
  checkValue("role", role);
  if (role.trim() !== role || /[[\]"=]/.test(role)) {
    throw new TypeError(`role ${JSON.stringify(role)} is not a plain ARIA role name`);
  }
  if (name === undefined) return `role=${role}`;
  return `role=${role}[name=${JSON.stringify(name)}${exact ? " s" : ""}]`;
}

export function textSelector(text: string, exact = false): string {
  return quotedRule("text", text, exact);
}

export function labelSelector(text: string, exact = false): string {
  return quotedRule("label", text, exact);
}

export function placeholderSelector(text: string, exact = false): string {
  return quotedRule("placeholder", text, exact);
}

function quotedRule(kind: string, text: string, exact: boolean): string {
  checkValue(kind, text);
  if (exact) return `${kind}=${JSON.stringify(text)}`;
  // The selector engine trims the value and reads a quoted value as an exact match.
  const stripped = text.trim();
  if (stripped.startsWith('"') || (stripped.length >= 2 && stripped.startsWith("'") && stripped.endsWith("'"))) {
    throw new TypeError(
      `a substring ${kind}= value cannot start with a double quote or sit in single quotes: ${JSON.stringify(text)}; pass exact: true`,
    );
  }
  return `${kind}=${text}`;
}

function checkValue(kind: string, value: string): void {
  if (!value) throw new TypeError(`the ${kind} value is empty`);
}
