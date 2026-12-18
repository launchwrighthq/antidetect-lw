"""Print the public surface of the Python client as JSON, from its source and with no import.

Usage: python3 -I python_surface.py <package folder>
Output: {"exports", "testing", "classes": {name: [member, ...]}, "errorClasses": {code: class},
"codeByStatus": {status: code}}. A member is a public method, property, class attribute, or a
self.<name> that __init__ assigns, inherited members of package classes included.
"""

import ast
import json
import sys
from pathlib import Path

# Classes a public property hands out, with no export of their own.
REACHED = ["Keyboard", "Mouse", "Touch"]
TESTING_CLASSES = ["FakeSession", "FakeTab", "FakeClient", "FakeElement", "FakeExchange"]


def all_names(tree: ast.Module) -> list[str]:
    for node in tree.body:
        if isinstance(node, ast.Assign) and any(
            isinstance(target, ast.Name) and target.id == "__all__" for target in node.targets
        ):
            return [element.value for element in node.value.elts]
    raise SystemExit("the package __init__.py has no __all__")


def own_members(node: ast.ClassDef) -> set[str]:
    members: set[str] = set()
    for item in node.body:
        if isinstance(item, (ast.FunctionDef, ast.AsyncFunctionDef)):
            members.add(item.name)
            if item.name == "__init__":
                members |= init_attributes(item)
        elif isinstance(item, ast.AnnAssign) and isinstance(item.target, ast.Name):
            members.add(item.target.id)
        elif isinstance(item, ast.Assign):
            members |= {t.id for t in item.targets if isinstance(t, ast.Name)}
    return {name for name in members if not name.startswith("_")}


def init_attributes(init: ast.FunctionDef) -> set[str]:
    names = set()
    for node in ast.walk(init):
        targets = node.targets if isinstance(node, ast.Assign) else [getattr(node, "target", None)]
        for target in targets:
            if (isinstance(target, ast.Attribute) and isinstance(target.value, ast.Name)
                    and target.value.id == "self"):
                names.add(target.attr)
    return names


def module_dict(path: Path, name: str) -> dict[str, str]:
    """The literal dict that module path assigns to name, with each Name value as its id."""
    for node in ast.parse(path.read_text(encoding="utf-8")).body:
        target = node.target if isinstance(node, ast.AnnAssign) else (
            node.targets[0] if isinstance(node, ast.Assign) else None)
        if isinstance(target, ast.Name) and target.id == name and isinstance(node.value, ast.Dict):
            return {
                str(ast.literal_eval(key)): value.id if isinstance(value, ast.Name)
                else ast.literal_eval(value)
                for key, value in zip(node.value.keys, node.value.values, strict=True)
            }
    raise SystemExit(f"{path} assigns no dict {name}")


def base_name(base: ast.expr) -> str | None:
    if isinstance(base, ast.Subscript):
        base = base.value
    return base.id if isinstance(base, ast.Name) else None


def main() -> None:
    package = Path(sys.argv[1])
    classes: dict[str, ast.ClassDef] = {}
    for path in sorted(package.glob("*.py")):
        for node in ast.parse(path.read_text(encoding="utf-8")).body:
            if isinstance(node, ast.ClassDef):
                classes.setdefault(node.name, node)

    def members(name: str) -> set[str]:
        node = classes[name]
        found = own_members(node)
        for base in node.bases:
            parent = base_name(base)
            if parent in classes:
                found |= members(parent)
        return found

    exports = all_names(ast.parse((package / "__init__.py").read_text(encoding="utf-8")))
    wanted = [name for name in exports if name in classes] + REACHED + TESTING_CLASSES
    print(json.dumps({
        "exports": exports,
        "testing": TESTING_CLASSES,
        "classes": {name: sorted(members(name)) for name in wanted},
        "errorClasses": module_dict(package / "errors.py", "ERROR_CLASSES"),
        "codeByStatus": module_dict(package / "transport.py", "CODE_BY_STATUS"),
    }))


main()
