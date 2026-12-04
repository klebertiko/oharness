"use client";
import { forwardRef, type ButtonHTMLAttributes, type ReactNode } from "react";
import { useT } from "@/i18n/store";
import { cn } from "@/lib/utils";

export type ButtonVariant = "primary" | "secondary" | "ghost" | "danger";
export type ButtonSize = "xs" | "sm" | "md" | "lg";

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  /** primary = the one main action in a view; secondary = default; ghost = toolbars; danger = destructive. */
  variant?: ButtonVariant;
  size?: ButtonSize;
  /** Keeps the button's width, hides the label, shows a spinner, ignores clicks. */
  loading?: boolean;
  /** Leading icon; inherits currentColor. */
  icon?: ReactNode;
  /** Square button with an icon and no label. Requires `aria-label`. */
  iconOnly?: boolean;
}

/* Heights are control-xs/sm/md/lg (24/28/32/36); narrow layouts raise every
   size to 36px and a touch pointer to 44px (experience.md, Targets; ADR 0033).
   Labels use the interface face at 13 to 15px: Sora is for titles only. */
const SIZE: Record<ButtonSize, string> = {
  xs: "h-control-xs px-1.5 text-ui max-sm:h-control-lg pointer-coarse:h-control-touch",
  sm: "h-control-sm px-2 text-ui max-sm:h-control-lg pointer-coarse:h-control-touch",
  md: "h-control-md px-3 text-body max-sm:h-control-lg pointer-coarse:h-control-touch",
  lg: "h-control-lg px-4 text-heading pointer-coarse:h-control-touch",
};
const SQUARE: Record<ButtonSize, string> = {
  xs: "w-control-xs px-0 max-sm:w-control-lg pointer-coarse:w-control-touch",
  sm: "w-control-sm px-0 max-sm:w-control-lg pointer-coarse:w-control-touch",
  md: "w-control-md px-0 max-sm:w-control-lg pointer-coarse:w-control-touch",
  lg: "w-control-lg px-0 pointer-coarse:w-control-touch",
};

const VARIANT: Record<ButtonVariant, string> = {
  primary: "bg-signal-fill text-signal-fill-ink hover:bg-[color-mix(in_oklab,var(--signal-fill)_88%,var(--ink-primary))] active:bg-signal-deep disabled:border-line disabled:bg-sub-300 disabled:text-ink-mute disabled:hover:bg-sub-300",
  secondary: "border-line-strong bg-sub-200 text-ink hover:bg-sub-300 active:bg-sub-400 disabled:border-line disabled:text-ink-mute disabled:hover:bg-sub-200",
  ghost: "text-ink-dim hover:bg-sub-200 hover:text-ink active:bg-sub-300 disabled:text-ink-mute disabled:hover:bg-transparent",
  danger: "border-fault bg-transparent text-fault-text hover:bg-[color-mix(in_oklab,var(--fault)_14%,transparent)] disabled:border-line disabled:text-ink-mute disabled:hover:bg-transparent",
};

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(function Button(
  { variant = "secondary", size = "md", loading = false, icon, iconOnly = false, className, children, disabled, onClick, type = "button", ...rest },
  ref,
) {
  const t = useT();
  return (
    <button
      ref={ref}
      type={type}
      disabled={disabled}
      aria-busy={loading || undefined}
      onClick={loading ? (e) => e.preventDefault() : onClick}
      className={cn(
        "relative inline-flex flex-none select-none items-center justify-center gap-2 whitespace-nowrap rounded-control border border-transparent font-medium transition-colors",
        "disabled:cursor-not-allowed aria-busy:cursor-progress",
        SIZE[size],
        iconOnly && SQUARE[size],
        VARIANT[variant],
        className,
      )}
      {...rest}
    >
      {/* The label stays in layout while loading so the width never changes. */}
      <span className={cn("inline-flex items-center gap-2", loading && "invisible")}>
        {icon}
        {children}
      </span>
      {loading && (
        <span
          role="status"
          aria-label={t("ui.working")}
          className="absolute inset-0 m-auto size-(--icon) animate-spin rounded-full border-2 border-current border-r-transparent motion-reduce:animate-none"
        />
      )}
    </button>
  );
});
