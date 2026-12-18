"""The extensions of FakeSession, kept as the fake engine keeps them (extension-automation spec).

The switch starts off, as on a new profile: every extension tool raises ExtensionAutomationOff,
and list_tabs hides the extension surfaces. add_extension scripts an extension, and the tools
open its surfaces in the tab set. install_extension takes the id of a scripted extension.
evaluate_extension_background needs an answer.
"""

from __future__ import annotations

from collections.abc import Callable
from typing import Any

from . import errors
from .fake_page import Handler
from .fake_tabs import FakeTabSet

# The surface kinds that a tool opens in a window, and those that show beside its tabs.
WINDOW_KINDS = ("extension_page", "extension_window")


class FakeExtensions:
    def __init__(self, tab_set: FakeTabSet) -> None:
        self.automation = False
        self.entries: dict[str, dict[str, Any]] = {}
        self.permissions: dict[str, list[str]] = {}
        self.prompts: list[dict[str, Any]] = []
        self.menu_items: list[dict[str, Any]] = []
        # (extensionId, kind, url) that the next wait_for_extension_surface opens.
        self.queued: list[tuple[str, str, str]] = []
        self._tab_set = tab_set

    def tools(self) -> dict[str, Handler]:
        tools: dict[str, Handler] = {
            "list_extensions": lambda args: {"extensions": list(map(dict, self.entries.values()))},
            "install_extension": self._install,
            "set_extension_enabled": self._set_enabled,
            "remove_extension_data": self._remove_data,
            "click_extension_action": self._click_action,
            "open_extension_page": self._open_page,
            "open_extension_side_panel": self._open_side_panel,
            "wait_for_extension_surface": self._wait_for_surface,
            "evaluate_extension_background": self._evaluate_background,
            "read_extension_prompts": lambda args: {"prompts": list(self.prompts)},
            "answer_extension_prompt": self._answer_prompt,
            "set_extension_site_access": self._set_site_access,
            "run_extension_command": self._run_command,
            "list_extension_menu_items": lambda args: {"items": list(self.menu_items)},
            "run_extension_menu_item": self._run_menu_item,
        }
        return {name: self._gated(handler) for name, handler in tools.items()}

    def _url(self, extension_id: str, path: str) -> str:
        return f"chrome-extension://{extension_id}/{path}"

    def _gated(self, handler: Handler) -> Callable[[dict[str, Any]], Any]:
        def run(args: dict[str, Any]) -> Any:
            if not self.automation:
                raise errors.ExtensionAutomationOff(
                    "extension_automation_off",
                    "the extension switch of this profile is off: turn on \"Let agents drive "
                    "extensions\" in the Automation group",
                    422,
                )
            return handler(args)

        return run

    def _in_library(self, extension_id: str) -> dict[str, Any]:
        entry = self.entries.get(extension_id)
        if entry is None:
            raise errors.ExtensionNotInLibrary(
                "extension_not_in_library", f"no extension {extension_id} in the library", 422,
            )
        return entry

    def _loaded(self, extension_id: str) -> dict[str, Any]:
        entry = self.entries.get(extension_id)
        if entry is None or not entry["loaded"]:
            raise errors.ExtensionNotLoaded(
                "extension_not_loaded", f"extension {extension_id} is not loaded", 422
            )
        return entry

    def _install(self, args: dict[str, Any]) -> dict[str, Any] | None:
        entry = self.entries.get(args["source"])
        if entry is None:
            return None
        entry.update(loaded=True, inLaunchSet=True, source="profile")
        return {"entry": dict(entry), "permissions": list(self.permissions[entry["id"]])}

    def _set_enabled(self, args: dict[str, Any]) -> dict[str, Any]:
        entry = self._in_library(args["extension"])
        enabled = bool(args["enabled"])
        entry.update(loaded=enabled, inLaunchSet=enabled, source="profile" if enabled else None)
        if not enabled:
            self._tab_set.close_extension(entry["id"])
        return dict(entry)

    def _remove_data(self, args: dict[str, Any]) -> dict[str, Any]:
        self._in_library(args["extension"])
        return {"removesAt": "next_launch"}

    def _click_action(self, args: dict[str, Any]) -> dict[str, Any]:
        entry = self._loaded(args["extension"])
        if entry["action"] is None:
            raise errors.NoAction("no_action", f"extension {entry['id']} has no action", 422)
        if not entry["action"]["popup"]:
            return {"outcome": "clicked"}
        page = self._tab_set.open_beside("extension_popup", entry["id"], args.get("window"))
        page.state.commit(self._url(entry["id"], "popup.html"), 200)
        return {"outcome": "popup", "tab": page.tab_id}

    def _open_page(self, args: dict[str, Any]) -> dict[str, Any]:
        entry = self._loaded(args["extension"])
        path = args.get("path")
        if path is None:
            if not entry["optionsPage"]:
                raise errors.NoOptionsPage(
                    "no_options_page", f"extension {entry['id']} has no options page", 422
                )
            path = "options.html"
        elif path.startswith("/") or any(part in path for part in ("..", ":", "\\")):
            raise errors.InvalidExtensionPath(
                "invalid_extension_path", f"{path!r} is not a relative extension path", 422,
            )
        page = self._tab_set.open(bool(args.get("window", True)), "extension_page", entry["id"])
        page.state.commit(self._url(entry["id"], path), 200)
        return {"tab": page.tab_id}

    def _open_side_panel(self, args: dict[str, Any]) -> dict[str, Any]:
        entry = self._loaded(args["extension"])
        if not entry["sidePanel"]:
            raise errors.NoSidePanel("no_side_panel", f"extension {entry['id']} has no panel", 422)
        page = self._tab_set.open_beside("side_panel", entry["id"], args.get("window"))
        page.state.commit(self._url(entry["id"], "panel.html"), 200)
        return {"tab": page.tab_id}

    def _wait_for_surface(self, args: dict[str, Any]) -> dict[str, Any]:
        for queued in self.queued:
            extension_id, kind, url = queued
            if args.get("extension", extension_id) != extension_id:
                continue
            if args.get("kind", kind) != kind:
                continue
            self.queued.remove(queued)
            if kind in WINDOW_KINDS:
                page = self._tab_set.open(True, kind, extension_id)
            else:
                page = self._tab_set.open_beside(kind, extension_id, None)
            page.state.commit(url, 200)
            return self._tab_set.info(page.tab_id)
        raise errors.TimeoutError("timeout", "no new extension surface opened", 408)

    def _evaluate_background(self, args: dict[str, Any]) -> None:
        entry = self._loaded(args["extension"])
        if args.get("context", "worker") == "worker" and not entry["worker"]:
            raise errors.NoWorker("no_worker", f"extension {entry['id']} has no worker", 422)

    def _answer_prompt(self, args: dict[str, Any]) -> dict[str, Any]:
        for prompt in self.prompts:
            if prompt["id"] == args["id"]:
                self.prompts.remove(prompt)
                return {"accepted": bool(args["accept"])}
        raise errors.NoPrompt("no_prompt", f"no open prompt {args['id']}", 422)

    def _set_site_access(self, args: dict[str, Any]) -> dict[str, Any]:
        entry = self._loaded(args["extension"])
        if entry["siteAccess"] is None:
            raise errors.NoHostPermissions(
                "no_host_permissions", f"extension {entry['id']} asks for no host access", 422
            )
        if args["access"] == "on_site" and not args.get("url"):
            raise errors.InvalidUrl("invalid_url", "access on_site needs the url of the site", 422)
        entry["siteAccess"] = args["access"]
        return {"access": args["access"]}

    def _run_command(self, args: dict[str, Any]) -> dict[str, Any]:
        entry = self._loaded(args["extension"])
        names = {command["name"] for command in entry["commands"]} | {"_execute_action"}
        if args["command"] not in names:
            raise errors.UnknownCommand(
                "unknown_command", f"extension {entry['id']} has no command {args['command']}", 422
            )
        return {"ran": True}

    def _run_menu_item(self, args: dict[str, Any]) -> dict[str, Any]:
        for item in self.menu_items:
            if (item["extensionId"], item["id"]) == (args["extension"], args["item"]):
                if not item["enabled"]:
                    raise errors.ItemDisabled("item_disabled", f"{args['item']} is disabled", 422)
                return {"ran": True}
        raise errors.UnknownMenuItem(
            "unknown_menu_item", f"the menu has no item {args['item']}", 422
        )
