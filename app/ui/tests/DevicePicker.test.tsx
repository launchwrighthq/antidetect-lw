import { describe, expect, it, vi } from "vitest";
import { fireEvent, screen, within } from "@testing-library/react";
import { sampleDesktopConfig } from "@antidetect/fake-engine";
import { DeviceSurface } from "../src/components/DeviceSurface.tsx";
import { DevicePicker } from "../src/screens/DevicePicker.tsx";
import { makeFakeClient } from "./fakeClient.ts";
import { renderWithClient } from "./renderWithClient.tsx";

describe("DeviceSurface", () => {
  it("reads the reference engine surface", () => {
    renderWithClient(<DeviceSurface config={sampleDesktopConfig()} />, makeFakeClient());

    expect(
      screen.getByText("ANGLE (NVIDIA, NVIDIA GeForce RTX 3060 Direct3D11 vs_5_0 ps_5_0, D3D11)"),
    ).toBeInTheDocument();
    expect(screen.getByText("America/New_York")).toBeInTheDocument();
  });
});

describe("DevicePicker", () => {
  it("lists devices and filters by freshness", async () => {
    renderWithClient(<DevicePicker />, makeFakeClient());

    expect(await screen.findByRole("cell", { name: "Windows laptop" })).toBeInTheDocument();
    expect(screen.getByRole("cell", { name: "Pixel phone" })).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText("Filter by freshness"), { target: { value: "fresh" } });
    expect(screen.getByRole("cell", { name: "Windows laptop" })).toBeInTheDocument();
    expect(screen.queryByRole("cell", { name: "Pixel phone" })).not.toBeInTheDocument();
  });

  it("opens the full surface from View", async () => {
    const client = makeFakeClient();
    renderWithClient(<DevicePicker />, client);
    await screen.findByRole("cell", { name: "Windows laptop" });

    fireEvent.click(screen.getAllByRole("button", { name: "View" })[0]!);

    const dialog = await screen.findByRole("dialog");
    expect(client.getDevice).toHaveBeenCalledWith("dev-win");
    expect(within(dialog).getByText("America/New_York")).toBeInTheDocument();
  });

  it("returns a chosen device through onPick", async () => {
    const onPick = vi.fn();
    renderWithClient(<DevicePicker onPick={onPick} />, makeFakeClient());
    await screen.findByRole("cell", { name: "Windows laptop" });

    fireEvent.click(screen.getAllByRole("button", { name: "Select" })[0]!);
    expect(onPick).toHaveBeenCalledWith(expect.objectContaining({ id: "dev-win" }));
  });
});
