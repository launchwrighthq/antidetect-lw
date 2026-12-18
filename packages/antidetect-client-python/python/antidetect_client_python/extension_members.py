"""The extension members that act on the whole profile (extension-automation spec 2.4 to 2.8).

Session and FakeSession share this code through ProfileMembers. Each tool fails with
ExtensionAutomationOff while the extension switch of the profile is off. The tab-scoped extension
tools are members of PageMembers.
"""

from __future__ import annotations

from typing import TYPE_CHECKING, Any, Literal

from .driver import evaluate_value, field, without_none

if TYPE_CHECKING:
    from .tab import Tab

SurfaceKind = Literal["extension_page", "extension_window", "extension_popup", "side_panel"]
SiteAccess = Literal["on_click", "on_site", "on_all_sites"]
BackgroundContext = Literal["worker", "offscreen"]
# WAIT_FOR_EXTENSION_SURFACE_TIMEOUT_MS of contracts/src/extensionAutomation.ts.
WAIT_FOR_EXTENSION_SURFACE_TIMEOUT_MS = 30000

# The extension tools that take no tab: the tools of mcpExtensionTools.ts that act on the profile.
EXTENSION_PROFILE_TOOLS = frozenset({
    "list_extensions", "install_extension", "set_extension_enabled", "remove_extension_data",
    "click_extension_action", "open_extension_page", "open_extension_side_panel",
    "wait_for_extension_surface", "evaluate_extension_background", "read_extension_prompts",
    "answer_extension_prompt", "set_extension_site_access",
})


class ExtensionMembers:
    def _tool(self, name: str, args: dict[str, Any], wait_ms: int | None = None) -> Any:
        raise NotImplementedError

    def _tab_for(self, info: dict[str, Any]) -> Any:
        raise NotImplementedError

    def tab(self, id: str) -> Tab:
        raise NotImplementedError

    def extensions(self) -> list[dict[str, Any]]:
        """The extensions of the launch set and the extensions the browser holds now. Each entry
        has id, name, version, manifestVersion, loaded, inLaunchSet, source, action, sidePanel,
        worker, optionsPage, commands and siteAccess. It also works on a stopped profile."""
        return field(self._tool("list_extensions", {}), "extensions", "list_extensions")

    def install_extension(self, source: str) -> dict[str, Any]:
        """Add a store link, a store id, or an absolute .crx or folder path on the daemon host to
        the library, on for this profile only. Returns {"entry", "permissions"}."""
        result = self._tool("install_extension", {"source": source})
        field(result, "entry", "install_extension")
        return result

    def set_extension_enabled(self, extension: str, enabled: bool) -> dict[str, Any]:
        """Turn the extension on or off for this profile. A running profile loads or unloads it at
        once. Returns the extensions() entry."""
        result = self._tool("set_extension_enabled", {"extension": extension, "enabled": enabled})
        field(result, "id", "set_extension_enabled")
        return result

    def remove_extension_data(self, extension: str) -> str:
        """Clear the data of the extension in this profile at its next launch. Returns
        "next_launch"."""
        result = self._tool("remove_extension_data", {"extension": extension})
        return field(result, "removesAt", "remove_extension_data")

    def click_extension_action(self, extension: str, window: str | None = None) -> Tab | None:
        """Click the toolbar button, as a person does. Returns the popup as a Tab, or None when
        the extension got action.onClicked."""
        args = without_none({"extension": extension, "window": window})
        result = self._tool("click_extension_action", args)
        if field(result, "outcome", "click_extension_action") == "clicked":
            return None
        return self.tab(field(result, "tab", "click_extension_action"))

    def open_extension_page(
        self, extension: str, path: str | None = None, window: bool = True
    ) -> Tab:
        """Open the options page, or path in the extension, in a new window or a background tab."""
        args = without_none({"extension": extension, "path": path, "window": window})
        result = self._tool("open_extension_page", args)
        return self.tab(field(result, "tab", "open_extension_page"))

    def open_extension_side_panel(self, extension: str, window: str | None = None) -> Tab:
        args = without_none({"extension": extension, "window": window})
        result = self._tool("open_extension_side_panel", args)
        return self.tab(field(result, "tab", "open_extension_side_panel"))

    def wait_for_extension_surface(
        self,
        extension: str | None = None,
        kind: SurfaceKind | None = None,
        timeout_ms: int = WAIT_FOR_EXTENSION_SURFACE_TIMEOUT_MS,
    ) -> Tab:
        """Wait for a surface that is not open at the call, such as the confirm window of a
        wallet. A wait that runs out raises TimeoutError."""
        args = without_none({"extension": extension, "kind": kind, "timeoutMs": timeout_ms})
        result = self._tool("wait_for_extension_surface", args, wait_ms=timeout_ms)
        field(result, "id", "wait_for_extension_surface")
        return self._tab_for(result)

    def evaluate_extension_background(
        self, extension: str, script: str, context: BackgroundContext = "worker"
    ) -> Any:
        """Run script in the service worker or the offscreen document, with chrome.* access, and
        return its JSON value. A stopped worker starts first."""
        args = {"extension": extension, "script": script, "context": context}
        result = self._tool("evaluate_extension_background", args)
        return evaluate_value("evaluate_extension_background", result)

    def read_extension_prompts(self) -> list[dict[str, Any]]:
        """The open permission prompts: id, extensionId, kind, permissions, origins and since."""
        result = self._tool("read_extension_prompts", {})
        return field(result, "prompts", "read_extension_prompts")

    def answer_extension_prompt(self, id: str, accept: bool) -> bool:
        result = self._tool("answer_extension_prompt", {"id": id, "accept": accept})
        return field(result, "accepted", "answer_extension_prompt")

    def set_extension_site_access(
        self, extension: str, access: SiteAccess, url: str | None = None
    ) -> str:
        """Set the host access as the puzzle menu does. on_site needs the url of the site."""
        args = without_none({"extension": extension, "access": access, "url": url})
        result = self._tool("set_extension_site_access", args)
        return field(result, "access", "set_extension_site_access")
