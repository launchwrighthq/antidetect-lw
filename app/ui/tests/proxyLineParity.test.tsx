// The "Parser moved" check of the bulk-actions spec, UI half: each shared proxy
// line, pasted or typed into the editor paste field, gives the fixture fields.

import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { ProxyPaste } from "../src/components/ProxyPaste.tsx";
import { PROXY_LINE_CASES } from "../../../contracts/tests/proxyLineCases.ts";

afterEach(cleanup);

describe("ProxyPaste parses the shared proxy lines", () => {
  it.each(PROXY_LINE_CASES)("pasted $line", ({ line, expected }) => {
    const onParsed = vi.fn();
    render(<ProxyPaste onParsed={onParsed} />);
    fireEvent.paste(screen.getByLabelText("Paste proxy"), {
      clipboardData: { getData: () => line },
    });
    expect(onParsed).toHaveBeenCalledTimes(1);
    expect(onParsed).toHaveBeenCalledWith(expected);
  });

  it.each(PROXY_LINE_CASES)("typed and filled $line", ({ line, expected }) => {
    const onParsed = vi.fn();
    render(<ProxyPaste onParsed={onParsed} />);
    const field = screen.getByLabelText("Paste proxy");
    fireEvent.change(field, { target: { value: line } });
    fireEvent.keyDown(field, { key: "Enter" });
    expect(onParsed).toHaveBeenCalledWith(expected);
    expect(field).toHaveValue("");
  });
});
