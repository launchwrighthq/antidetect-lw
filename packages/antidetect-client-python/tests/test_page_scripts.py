"""The selector scripts run in a JavaScript engine and see the exact selector (spec D6)."""

from __future__ import annotations

import json
import shutil
import subprocess

import pytest

from antidetect_client_python import page_scripts

NODE = shutil.which("node")

# Runs each script in a fresh vm context whose document records the selectors it gets.
RUNNER = r"""
const vm = require("node:vm");
const scripts = JSON.parse(process.argv[1]);
const out = scripts.map((script) => {
  const seen = [];
  const el = { value: "v", innerText: "t" };
  const document = {
    querySelector: (s) => { seen.push(s); return el; },
    querySelectorAll: (s) => { seen.push(s); return [el, el]; },
  };
  const context = { document };
  const result = vm.runInNewContext(script, context);
  return { result, seen, escaped: context.escaped === true };
});
process.stdout.write(JSON.stringify(out));
"""

SELECTORS = [
    "body",
    'a[title="x\'y"]',
    '"); escaped = true; ("',
    "'); escaped = true; ('",
    "`${escaped = true}`",
    "</script>\\\n ",
]


@pytest.mark.skipif(NODE is None, reason="node is not on PATH")
@pytest.mark.parametrize("selector", SELECTORS)
def test_script_passes_the_selector_unchanged(selector):
    scripts = [
        page_scripts.input_value_script(selector),
        page_scripts.count_script(selector),
        page_scripts.inner_text_script(selector),
    ]
    run = subprocess.run(
        [NODE, "-e", RUNNER, json.dumps(scripts)], capture_output=True, text=True, check=True
    )
    results = json.loads(run.stdout)
    assert [r["result"] for r in results] == ["v", 2, "t"]
    for r in results:
        assert r["seen"] == [selector]
        assert r["escaped"] is False
