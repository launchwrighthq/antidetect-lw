// Reads the toast stack: the toast frame that holds a text, and the texts of every shown toast.

import { screen } from "@testing-library/react";

export async function findToast(text: string | RegExp): Promise<HTMLElement> {
  const node = await screen.findByText(text, { selector: ".toast *" });
  const frame = node.closest<HTMLElement>(".toast");
  if (!frame) throw new Error(`The text ${String(text)} is not inside a toast.`);
  return frame;
}

export function toastTexts(): string[] {
  return [...document.querySelectorAll(".toast")].map((toast) => toast.textContent ?? "");
}
