// The kit button. `primary` is the one main action of a view,
// `secondary` every other action, `quiet` a row or toolbar action, `danger` a destructive action.

import type { ButtonHTMLAttributes } from "react";

export type ButtonVariant = "primary" | "secondary" | "quiet" | "danger";
export type ButtonSize = "sm" | "md";

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: ButtonSize;
  // Square, for an icon-only button. Give it an aria-label.
  icon?: boolean;
}

export function Button({
  variant = "secondary",
  size = "md",
  icon = false,
  className,
  type,
  ...rest
}: ButtonProps) {
  const classes = ["btn", `btn-${variant}`];
  if (size === "sm") classes.push("btn-sm");
  if (icon) classes.push("btn-icon");
  if (className) classes.push(className);
  return <button type={type ?? "button"} className={classes.join(" ")} {...rest} />;
}
