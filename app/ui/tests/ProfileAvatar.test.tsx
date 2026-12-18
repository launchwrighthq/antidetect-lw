import { describe, expect, it } from "vitest";
import { render } from "@testing-library/react";
import { profileColor } from "@antidetect/contracts";
import { ProfileAvatar } from "../src/ui/ProfileAvatar.tsx";

function avatar(container: HTMLElement): HTMLElement {
  const element = container.querySelector<HTMLElement>(".avatar");
  if (element === null) throw new Error("no .avatar element rendered");
  return element;
}

describe("ProfileAvatar", () => {
  it("shows the initials on the chosen color", () => {
    const { container } = render(
      <ProfileAvatar id="p-1" name="alpha shop" color="#DC2626" size="lg" />,
    );
    const element = avatar(container);
    expect(element).toHaveTextContent("AS");
    expect(element).toHaveStyle({ backgroundColor: "#DC2626" });
    expect(element).toHaveClass("avatar-lg");
  });

  it("uses the palette color of the id when no color is chosen", () => {
    const { container } = render(<ProfileAvatar id="p-2" name="alpha" color={null} />);
    const element = avatar(container);
    expect(element).toHaveTextContent("AL");
    expect(element).toHaveStyle({ backgroundColor: profileColor("p-2", null) });
    expect(element).toHaveClass("avatar-md");
  });
});
