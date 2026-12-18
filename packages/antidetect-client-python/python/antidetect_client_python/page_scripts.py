"""The isolated-world scripts behind the selector helpers (spec D6) and the evaluate argument.

json.dumps writes the selector as a JavaScript string literal, so a quote in it cannot end the
string. Each script is one expression; the engine returns its completion value as JSON.
"""

from __future__ import annotations

import json


def input_value_script(selector: str) -> str:
    return (
        f"(() => {{ const el = document.querySelector({json.dumps(selector)}); "
        'return el && "value" in el ? String(el.value) : null; })()'
    )


def count_script(selector: str) -> str:
    return f"document.querySelectorAll({json.dumps(selector)}).length"


def inner_text_script(selector: str) -> str:
    return (
        f"(() => {{ const el = document.querySelector({json.dumps(selector)}); "
        "return el ? el.innerText : null; })()"
    )


TITLE_SCRIPT = "document.title"


def with_arg(script: str, arg: object) -> str:
    """Call the function expression script with arg as a JSON literal. None leaves script as is."""
    if arg is None:
        return script
    return f"({script})({json.dumps(arg, allow_nan=False)})"
