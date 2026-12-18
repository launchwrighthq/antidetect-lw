import { describe, expect, it, vi } from "vitest";
import { fireEvent, screen, within } from "@testing-library/react";
import { SendText } from "../src/screens/sync/SendText.tsx";
import { makeFakeClient, sampleFollowers } from "./fakeClient.ts";
import { renderWithClient } from "./renderWithClient.tsx";

const TEXT = "{Hi|Hello}, is this still available?";

function typeText(value: string) {
  fireEvent.change(screen.getByLabelText("Text to send"), { target: { value } });
}

describe("SendText", () => {
  it("shows one variant per profile before Send and sends the previewed variants", async () => {
    const client = makeFakeClient();
    renderWithClient(<SendText followers={sampleFollowers().slice(0, 1)} />, client);

    expect(screen.queryByRole("button", { name: "Send" })).not.toBeInTheDocument();
    typeText(TEXT);
    fireEvent.click(screen.getByRole("button", { name: "Preview" }));

    const list = await screen.findByRole("list", { name: "Variants" });
    expect(client.previewSyncText).toHaveBeenCalledWith(TEXT);
    expect(within(list).getByRole("listitem", { name: "Shopper-US-01" })).toHaveTextContent("Hi, is this still available?");
    expect(within(list).getByRole("listitem", { name: "Shopper-US-02" })).toHaveTextContent("Hello, is this still available?");

    fireEvent.click(screen.getByRole("button", { name: "Send" }));
    expect(client.sendSyncText).toHaveBeenCalledExactlyOnceWith([
      { profileId: "p-shop", text: "Hi, is this still available?" },
      { profileId: "p-second", text: "Hello, is this still available?" },
    ]);
    expect(await within(list).findAllByText("Typed")).toHaveLength(2);
  });

  it("draws again and drops the preview when the text changes", async () => {
    const client = makeFakeClient();
    renderWithClient(<SendText followers={[]} />, client);
    typeText(TEXT);
    fireEvent.click(screen.getByRole("button", { name: "Preview" }));
    await screen.findByRole("list", { name: "Variants" });

    fireEvent.click(screen.getByRole("button", { name: "Draw again" }));
    expect(client.previewSyncText).toHaveBeenCalledTimes(2);

    typeText("Thanks");
    expect(screen.queryByRole("list", { name: "Variants" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Send" })).not.toBeInTheDocument();
  });

  it("shows text_input_unavailable on the row of a profile with no focused field", async () => {
    const client = makeFakeClient({
      sendSyncText: vi.fn(async () => [
        { profileId: "p-shop", ok: true },
        { profileId: "p-second", ok: false, code: "text_input_unavailable" },
      ]),
    });
    renderWithClient(<SendText followers={[]} />, client);
    typeText(TEXT);
    fireEvent.click(screen.getByRole("button", { name: "Preview" }));
    await screen.findByRole("list", { name: "Variants" });

    fireEvent.click(screen.getByRole("button", { name: "Send" }));
    const second = screen.getByRole("listitem", { name: "Shopper-US-02" });
    expect(await within(second).findByRole("alert")).toHaveTextContent("No focused text field: nothing was typed.");
    expect(within(screen.getByRole("listitem", { name: "Shopper-US-01" })).getByText("Typed")).toBeInTheDocument();
  });

  it("names a follower that gets no variant", async () => {
    renderWithClient(<SendText followers={sampleFollowers()} />, makeFakeClient());
    typeText(TEXT);
    fireEvent.click(screen.getByRole("button", { name: "Preview" }));

    expect(await screen.findByText("Shopper-US-05 is skipped: it has an error.")).toBeInTheDocument();
  });
});
