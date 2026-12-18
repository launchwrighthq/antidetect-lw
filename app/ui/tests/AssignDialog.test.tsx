import { describe, expect, it, vi } from "vitest";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { AssignDialog } from "../src/screens/extensions/AssignDialog.tsx";
import { makeFakeClient, sampleExtensions } from "./fakeClient.ts";
import { renderWithClient } from "./renderWithClient.tsx";

describe("AssignDialog", () => {
  it("checks the current groups, counts their profiles and saves the new set", async () => {
    const client = makeFakeClient();
    const onSaved = vi.fn();
    const entry = sampleExtensions()[0]!;
    renderWithClient(<AssignDialog entry={entry} onClose={vi.fn()} onSaved={onSaved} />, client);

    const dialog = screen.getByRole("dialog", { name: "Assign MetaMask" });
    expect(within(dialog).getByText("Every profile of a checked group gets it at its next launch.")).toBeInTheDocument();
    const shopping = await within(dialog).findByRole("checkbox", { name: /Shopping/ });
    const social = within(dialog).getByRole("checkbox", { name: /Social/ });
    expect(shopping).toBeChecked();
    expect(social).not.toBeChecked();
    expect(within(dialog).getAllByText("1 profile")).toHaveLength(2);

    fireEvent.click(social);
    fireEvent.click(shopping);
    fireEvent.click(within(dialog).getByRole("button", { name: "Save" }));

    await waitFor(() => expect(client.setExtensionGroups).toHaveBeenCalledWith(entry.id, ["g-social"]));
    expect(onSaved).toHaveBeenCalled();
  });

  it("shows the core error and stays open", async () => {
    const client = makeFakeClient({
      setExtensionGroups: vi.fn(async () => {
        throw new Error("group g-social does not exist");
      }),
    });
    const onSaved = vi.fn();
    renderWithClient(<AssignDialog entry={sampleExtensions()[0]!} onClose={vi.fn()} onSaved={onSaved} />, client);

    await screen.findByRole("checkbox", { name: /Social/ });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    expect(await screen.findByText("group g-social does not exist")).toBeInTheDocument();
    expect(onSaved).not.toHaveBeenCalled();
  });
});
