"""Every tool of the client API document has a client method or an exclusion (client-languages
spec D6, 2.4). The scan reads the client source for the tool names that the senders get."""

from __future__ import annotations

import ast
import json
from pathlib import Path
from typing import Any

PACKAGE_DIR = Path(__file__).resolve().parents[1]
DOCUMENT = PACKAGE_DIR.parents[1] / "contracts/openapi/client-api.json"
EXCLUDED = Path(__file__).with_name("excluded-tools.json")
SOURCE = PACKAGE_DIR / "python/antidetect_client_python"
TOOL_PATH = "/api/profiles/{id}/tools/"
# Each function that sends a tool, and the index of the tool name among its arguments.
SENDERS = {"_tool": 0, "_send": 0, "_point_tool": 0, "_act": 0, "_history": 0, "read_after": 1}


def document_tools(document: dict[str, Any]) -> set[str]:
    paths = document["paths"]
    return {path.removeprefix(TOOL_PATH) for path in paths if path.startswith(TOOL_PATH)}


def load_exclusions(path: Path) -> dict[str, str]:
    exclusions: dict[str, str] = {}
    for entry in json.loads(path.read_text()):
        tool, reason = entry["tool"], entry["reason"].strip()
        assert reason, f"{path.name}: {tool} has no reason"
        assert tool not in exclusions, f"{path.name}: {tool} is listed twice"
        exclusions[tool] = reason
    return exclusions


class _SenderScan(ast.NodeVisitor):
    def __init__(self, module: str) -> None:
        self.scope = [module]
        self.sent: dict[str, set[str]] = {}

    def _scoped(self, node: ast.ClassDef | ast.FunctionDef) -> None:
        self.scope.append(node.name)
        self.generic_visit(node)
        self.scope.pop()

    visit_ClassDef = visit_FunctionDef = _scoped

    def visit_Call(self, node: ast.Call) -> None:
        func = node.func
        name = func.attr if isinstance(func, ast.Attribute) else getattr(func, "id", "")
        index = SENDERS.get(name)
        if index is not None and len(node.args) > index:
            argument = node.args[index]
            if isinstance(argument, ast.Constant) and isinstance(argument.value, str):
                self.sent.setdefault(argument.value, set()).add(".".join(self.scope))
        self.generic_visit(node)


def sent_tools(source: Path) -> dict[str, set[str]]:
    """Tool name to the client functions that send it. The fakes answer tools, so the scan skips
    testing.py and fake_*.py."""
    sent: dict[str, set[str]] = {}
    for module in sorted(source.glob("*.py")):
        if module.name == "testing.py" or module.name.startswith("fake_"):
            continue
        scan = _SenderScan(module.stem)
        scan.visit(ast.parse(module.read_text(), str(module)))
        for tool, functions in scan.sent.items():
            sent.setdefault(tool, set()).update(functions)
    return sent


def coverage_problems(
    tools: set[str], sent: dict[str, set[str]], excluded: dict[str, str]
) -> list[str]:
    problems = [
        f"{tool}: no client method sends it and {EXCLUDED.name} does not list it"
        for tool in sorted(tools - sent.keys() - excluded.keys())
    ]
    problems += [
        f"{tool}: {EXCLUDED.name} lists it, but {', '.join(sorted(sent[tool]))} sends it"
        for tool in sorted(excluded.keys() & sent.keys())
    ]
    problems += [
        f"{tool}: {EXCLUDED.name} lists it, but the document has no such tool"
        for tool in sorted(excluded.keys() - tools)
    ]
    problems += [
        f"{tool}: {', '.join(sorted(sent[tool]))} sends it, but the document has no such tool"
        for tool in sorted(sent.keys() - tools)
    ]
    return problems


def _problems_of(document_path: Path) -> list[str]:
    tools = document_tools(json.loads(document_path.read_text()))
    return coverage_problems(tools, sent_tools(SOURCE), load_exclusions(EXCLUDED))


def test_every_document_tool_has_a_client_method_or_an_exclusion():
    assert _problems_of(DOCUMENT) == []


def test_the_scan_names_the_method_that_sends_a_tool():
    sent = sent_tools(SOURCE)
    assert "locator.Locator.click" in sent["locator_click"]
    assert "page.PageMembers.frame_events" in sent["frame_events"]
    assert "page.PageMembers.go_back" in sent["go_back"]


def test_a_test_only_tool_in_a_copy_of_the_document_fails_the_coverage(tmp_path):
    document = json.loads(DOCUMENT.read_text())
    document["paths"][f"{TOOL_PATH}coverage_probe"] = document["paths"][f"{TOOL_PATH}navigate"]
    copy = tmp_path / "client-api.json"
    copy.write_text(json.dumps(document))
    assert _problems_of(copy) == [
        f"coverage_probe: no client method sends it and {EXCLUDED.name} does not list it"
    ]
