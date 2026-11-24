import { Slot } from "radix-ui";
import type { ComponentProps } from "react";

export type ButtonProps = ComponentProps<"button"> & {
  asChild?: boolean;
  variant?: "default" | "outline" | "ghost" | "danger";
  size?: "default" | "icon" | "small";
};

export function Button({
  asChild,
  variant = "outline",
  size = "default",
  className = "",
  type = "button",
  ...props
}: ButtonProps) {
  const styles = `button button-${variant} button-size-${size} ${className}`.trim();
  if (asChild) {
    return <Slot.Root className={styles} {...props} />;
  }
  return <button type={type} className={styles} {...props} />;
}
