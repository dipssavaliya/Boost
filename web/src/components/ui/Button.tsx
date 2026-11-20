import type { ButtonHTMLAttributes, ReactNode } from "react";
import { Link, type LinkProps } from "react-router";
import { Icon, type IconName } from "./Icon";

type Variant = "primary" | "secondary" | "quiet" | "danger";
type Size = "md" | "sm";

interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: Variant;
  size?: Size;
  icon?: IconName;
  /** While true the button is disabled and shows busyLabel, so people know something is happening. */
  busy?: boolean;
  busyLabel?: string;
  children: ReactNode;
}

const classes = (variant: Variant, size: Size, extra?: string) =>
  ["btn", `btn--${variant}`, size === "sm" ? "btn--sm" : "", extra ?? ""].filter(Boolean).join(" ");

/** Buttons always say what they do ("Save changes", not "Submit"). */
export function Button({ variant = "secondary", size = "md", icon, busy, busyLabel, className, children, type = "button", disabled, ...rest }: ButtonProps) {
  return (
    <button type={type} className={classes(variant, size, className)} disabled={disabled || busy} aria-busy={busy || undefined} {...rest}>
      {icon && <Icon name={icon} size={size === "sm" ? 18 : 20} />}
      <span>{busy && busyLabel ? busyLabel : children}</span>
    </button>
  );
}

interface LinkButtonProps extends LinkProps {
  variant?: Variant;
  size?: Size;
  icon?: IconName;
}

export function LinkButton({ variant = "secondary", size = "md", icon, className, children, ...rest }: LinkButtonProps) {
  return (
    <Link className={classes(variant, size, className)} {...rest}>
      {icon && <Icon name={icon} size={size === "sm" ? 18 : 20} />}
      <span>{children}</span>
    </Link>
  );
}

/**
 * For compact controls (like "move earlier"). The label is required: it's read by screen
 * readers and shown as a tooltip.
 */
export function IconButton({ icon, label, className, ...rest }: Omit<ButtonHTMLAttributes<HTMLButtonElement>, "children"> & { icon: IconName; label: string }) {
  return (
    <button type="button" className={["icon-btn", className].filter(Boolean).join(" ")} aria-label={label} title={label} {...rest}>
      <Icon name={icon} size={20} />
    </button>
  );
}
