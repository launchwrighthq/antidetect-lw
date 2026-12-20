// The tabs of the profile bar in launch order until a person moves one, and the active tab.

import type { ProfileBarStep, ProfileBarTab, ProfileBarTabState } from "@antidetect/contracts";

export class BarTabs {
  private readonly tabs: ProfileBarTab[] = [];
  activeId: string | null = null;

  list(): ProfileBarTab[] {
    return this.tabs.map((tab) => ({ ...tab }));
  }

  get size(): number {
    return this.tabs.length;
  }

  find(id: string): ProfileBarTab | undefined {
    return this.tabs.find((tab) => tab.id === id);
  }

  // A relaunch of a stopped tab keeps its place in the order.
  set(id: string, state: ProfileBarTabState): void {
    const tab = this.find(id);
    if (tab) tab.state = state;
    else this.tabs.push({ id, state });
  }

  // The tab to the left of a removed active tab becomes active (spec 2.6).
  remove(id: string): void {
    const index = this.tabs.findIndex((tab) => tab.id === id);
    if (index < 0) return;
    this.tabs.splice(index, 1);
    if (this.activeId !== id) return;
    this.activeId = (this.tabs[index - 1] ?? this.tabs[0])?.id ?? null;
  }

  // Puts the tab at the 0-based place index, or last past the end. False for an unknown id.
  move(id: string, index: number): boolean {
    const from = this.tabs.findIndex((tab) => tab.id === id);
    if (from < 0) return false;
    const [tab] = this.tabs.splice(from, 1);
    this.tabs.splice(Math.min(index, this.tabs.length), 0, tab!);
    return true;
  }

  clear(): void {
    this.tabs.length = 0;
    this.activeId = null;
  }

  // Tab n of the shortcut Ctrl+Alt+n, from 1. undefined past the end.
  at(index: number): ProfileBarTab | undefined {
    return index >= 1 ? this.tabs[index - 1] : undefined;
  }

  // The next or previous tab, with wrap. With no active tab, next is the first tab.
  stepTarget(direction: ProfileBarStep): ProfileBarTab | undefined {
    const count = this.tabs.length;
    if (count === 0) return undefined;
    const index = this.tabs.findIndex((tab) => tab.id === this.activeId);
    if (index < 0) return direction === "next" ? this.tabs[0] : this.tabs[count - 1];
    const offset = direction === "next" ? 1 : count - 1;
    return this.tabs[(index + offset) % count];
  }
}
