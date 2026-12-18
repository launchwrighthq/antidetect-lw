"""The selector strings behind get_by_role, get_by_text, get_by_label and get_by_placeholder.

The syntax is the one of contracts/src/mcpLocatorTools.ts. An unquoted value matches a
case-insensitive substring; a value in double quotes matches exactly. json.dumps writes the quoted
form, so a quote or a backslash in the value is escaped with a backslash.
"""

from __future__ import annotations

import json


def role_selector(role: str, name: str | None = None, exact: bool = False) -> str:
    _check_value("role", role)
    if role.strip() != role or any(char in role for char in '[]"='):
        raise ValueError(f"role {role!r} is not a plain ARIA role name")
    if name is None:
        return f"role={role}"
    flag = " s" if exact else ""
    return f"role={role}[name={json.dumps(name, ensure_ascii=False)}{flag}]"


def text_selector(text: str, exact: bool = False) -> str:
    return _quoted_rule("text", text, exact)


def label_selector(text: str, exact: bool = False) -> str:
    return _quoted_rule("label", text, exact)


def placeholder_selector(text: str, exact: bool = False) -> str:
    return _quoted_rule("placeholder", text, exact)


def _quoted_rule(kind: str, text: str, exact: bool) -> str:
    _check_value(kind, text)
    if exact:
        return f"{kind}={json.dumps(text, ensure_ascii=False)}"
    # The selector engine trims the value and reads a quoted value as an exact match.
    stripped = text.strip()
    if stripped.startswith('"') or (len(stripped) >= 2 and stripped[0] == stripped[-1] == "'"):
        raise ValueError(
            f"a substring {kind}= value cannot start with a double quote or sit in single "
            f"quotes: {text!r}; pass exact=True"
        )
    return f"{kind}={text}"


def _check_value(kind: str, value: str) -> None:
    if not value:
        raise ValueError(f"the {kind} value is empty")
