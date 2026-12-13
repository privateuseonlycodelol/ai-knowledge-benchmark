import type { ButtonHTMLAttributes, HTMLAttributes, ReactNode } from "react";
import { clsx, type ClassValue } from "clsx";
import { twMerge } from "tailwind-merge";

export function cn(...inputs: ClassValue[]): string {
  return twMerge(clsx(inputs));
}

/* ------------------------------------------------------------------ */
/* PageHeader                                                          */
/* ------------------------------------------------------------------ */

export interface PageHeaderProps {
  title: string;
  description?: string;
  eyebrow?: string;
  actions?: ReactNode;
  children?: ReactNode;
}

export function PageHeader({
  title,
  description,
  eyebrow,
  actions,
  children,
}: PageHeaderProps) {
  return (
    <div className="mb-8 flex flex-col gap-4 border-b border-neutral-200/80 pb-6 sm:flex-row sm:items-end sm:justify-between dark:border-neutral-800/80">
      <div className="min-w-0">
        {eyebrow ? (
          <p className="mb-2 inline-flex items-center gap-2 text-[11px] font-semibold tracking-[0.14em] text-[#741a67] uppercase dark:text-purple-300">
            <span className="inline-block h-1.5 w-1.5 rounded-[2px] bg-[#7c42fe]" aria-hidden />
            {eyebrow}
          </p>
        ) : null}
        <h1 className="font-serif text-3xl leading-[1.1] font-normal tracking-tight text-neutral-950 sm:text-[2.5rem] dark:text-neutral-50">
          {title}
        </h1>
        {description ? (
          <p className="mt-2.5 max-w-3xl text-sm leading-relaxed text-neutral-600 sm:text-[15px] dark:text-neutral-400">
            {description}
          </p>
        ) : null}
        {children}
      </div>
      {actions ? (
        <div className="flex shrink-0 flex-wrap items-center gap-2">{actions}</div>
      ) : null}
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* SectionHeading (Artificial Analysis square-marker section header)   */
/* ------------------------------------------------------------------ */

export interface SectionHeadingProps {
  id?: string;
  title: string;
  description?: string;
  markerColor?: string;
  badge?: ReactNode;
  action?: ReactNode;
  className?: string;
}

export function SectionHeading({
  id,
  title,
  description,
  markerColor = "#171717",
  badge,
  action,
  className,
}: SectionHeadingProps) {
  return (
    <div
      className={cn(
        "mb-4 flex flex-wrap items-start justify-between gap-3",
        className
      )}
    >
      <div className="min-w-0">
        <div className="flex flex-wrap items-center gap-2.5">
          <span
            className="inline-block h-2.5 w-2.5 shrink-0 rounded-[2px]"
            style={{ backgroundColor: markerColor }}
            aria-hidden
          />
          <h2
            id={id}
            className="text-xl font-semibold tracking-tight text-neutral-950 sm:text-2xl dark:text-neutral-50"
          >
            {title}
          </h2>
          {badge}
        </div>
        {description ? (
          <p className="mt-1.5 max-w-2xl text-sm leading-relaxed text-neutral-600 dark:text-neutral-400">
            {description}
          </p>
        ) : null}
      </div>
      {action ? <div className="shrink-0">{action}</div> : null}
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* PillTabs (AA-style segmented view switcher above chart cards)       */
/* ------------------------------------------------------------------ */

export interface PillTabOption<T extends string> {
  id: T;
  label: string;
  badge?: string;
}

export interface PillTabsProps<T extends string> {
  options: readonly PillTabOption<T>[];
  value: T;
  onChange: (value: T) => void;
  className?: string;
  size?: "sm" | "md";
}

export function PillTabs<T extends string>({
  options,
  value,
  onChange,
  className,
  size = "md",
}: PillTabsProps<T>) {
  return (
    <div
      role="tablist"
      className={cn(
        "inline-flex flex-wrap items-center gap-1 rounded-lg border border-neutral-200 bg-neutral-100/80 p-1 dark:border-neutral-800 dark:bg-neutral-900",
        className
      )}
    >
      {options.map((opt) => {
        const selected = opt.id === value;
        return (
          <button
            key={opt.id}
            type="button"
            role="tab"
            aria-selected={selected}
            onClick={() => onChange(opt.id)}
            className={cn(
              "inline-flex items-center gap-1.5 rounded-md font-medium transition-all outline-none focus-visible:ring-2 focus-visible:ring-[#7c42fe]",
              size === "sm" ? "px-2.5 py-1 text-xs" : "px-3 py-1.5 text-xs",
              selected
                ? "bg-white text-neutral-950 shadow-xs ring-1 ring-neutral-200/80 dark:bg-neutral-800 dark:text-neutral-50 dark:ring-neutral-700"
                : "text-neutral-600 hover:text-neutral-950 dark:text-neutral-400 dark:hover:text-neutral-100"
            )}
          >
            <span>{opt.label}</span>
            {opt.badge ? (
              <span
                className={cn(
                  "rounded-full px-1.5 py-0.25 text-[10px] font-semibold",
                  selected
                    ? "bg-[#7c42fe]/15 text-[#741a67] dark:bg-purple-500/25 dark:text-purple-200"
                    : "bg-neutral-200/80 text-neutral-600 dark:bg-neutral-800 dark:text-neutral-400"
                )}
              >
                {opt.badge}
              </span>
            ) : null}
          </button>
        );
      })}
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Card                                                                */
/* ------------------------------------------------------------------ */

export function Card({ className, ...props }: HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      className={cn(
        "rounded-xl border border-neutral-200/90 bg-white shadow-[0_1px_2px_rgba(0,0,0,0.03)] dark:border-neutral-800 dark:bg-neutral-950/90",
        className
      )}
      {...props}
    />
  );
}

export function CardHeader({
  className,
  ...props
}: HTMLAttributes<HTMLDivElement>) {
  return <div className={cn("px-5 pt-5 pb-3", className)} {...props} />;
}

export function CardTitle({
  className,
  ...props
}: HTMLAttributes<HTMLHeadingElement>) {
  return (
    <h3
      className={cn(
        "text-[15px] font-semibold tracking-tight text-neutral-950 dark:text-neutral-50",
        className
      )}
      {...props}
    />
  );
}

export function CardDescription({
  className,
  ...props
}: HTMLAttributes<HTMLParagraphElement>) {
  return (
    <p
      className={cn(
        "mt-1 text-xs leading-relaxed text-neutral-500 sm:text-sm dark:text-neutral-400",
        className
      )}
      {...props}
    />
  );
}

export function CardContent({
  className,
  ...props
}: HTMLAttributes<HTMLDivElement>) {
  return <div className={cn("px-5 pb-5", className)} {...props} />;
}

/* ------------------------------------------------------------------ */
/* MetricCard                                                          */
/* ------------------------------------------------------------------ */

export interface MetricCardProps {
  label: string;
  value: ReactNode;
  description?: string;
  delta?: ReactNode;
  icon?: ReactNode;
  className?: string;
}

export function MetricCard({
  label,
  value,
  description,
  delta,
  icon,
  className,
}: MetricCardProps) {
  return (
    <Card className={cn("p-5", className)}>
      <div className="flex items-start justify-between gap-3">
        <p className="text-[11px] font-semibold tracking-wider text-neutral-500 uppercase dark:text-neutral-400">
          {label}
        </p>
        {icon ? (
          <span className="shrink-0 text-neutral-400 dark:text-neutral-500">
            {icon}
          </span>
        ) : null}
      </div>
      <p className="tnum mt-2 text-3xl font-semibold tracking-tight text-neutral-950 dark:text-neutral-50">
        {value}
      </p>
      {description ? (
        <p className="mt-1.5 text-xs leading-relaxed text-neutral-500 dark:text-neutral-400">
          {description}
        </p>
      ) : null}
      {delta ? <div className="mt-2 text-sm">{delta}</div> : null}
    </Card>
  );
}

/* ------------------------------------------------------------------ */
/* Badge                                                               */
/* ------------------------------------------------------------------ */

export type BadgeVariant =
  | "default"
  | "verified"
  | "external"
  | "warning"
  | "error"
  | "info"
  | "neutral"
  | "plum";

const badgeVariants: Record<BadgeVariant, string> = {
  default:
    "border-neutral-950 bg-neutral-950 text-white dark:border-neutral-100 dark:bg-neutral-100 dark:text-neutral-950",
  plum:
    "border-[#741a67]/20 bg-[#741a67] text-white dark:border-purple-400/30 dark:bg-purple-700 dark:text-white",
  verified:
    "border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-900 dark:bg-emerald-950/60 dark:text-emerald-300",
  external:
    "border-sky-200 bg-sky-50 text-sky-700 dark:border-sky-900 dark:bg-sky-950/60 dark:text-sky-300",
  warning:
    "border-amber-200 bg-amber-50 text-amber-800 dark:border-amber-900 dark:bg-amber-950/60 dark:text-amber-300",
  error:
    "border-red-200 bg-red-50 text-red-700 dark:border-red-900 dark:bg-red-950/60 dark:text-red-300",
  info: "border-violet-200 bg-violet-50 text-violet-700 dark:border-violet-900 dark:bg-violet-950/60 dark:text-violet-300",
  neutral:
    "border-neutral-200 bg-neutral-50 text-neutral-600 dark:border-neutral-800 dark:bg-neutral-900 dark:text-neutral-300",
};

export interface BadgeProps extends HTMLAttributes<HTMLSpanElement> {
  variant?: BadgeVariant;
}

export function Badge({
  variant = "neutral",
  className,
  ...props
}: BadgeProps) {
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-[11px] font-medium whitespace-nowrap",
        badgeVariants[variant],
        className
      )}
      {...props}
    />
  );
}

/* ------------------------------------------------------------------ */
/* EmptyState                                                          */
/* ------------------------------------------------------------------ */

export interface EmptyStateProps {
  title: string;
  description?: string;
  icon?: ReactNode;
  action?: ReactNode;
  className?: string;
}

export function EmptyState({
  title,
  description,
  icon,
  action,
  className,
}: EmptyStateProps) {
  return (
    <div
      className={cn(
        "flex flex-col items-center justify-center rounded-xl border border-dashed border-neutral-300 bg-neutral-50/60 px-6 py-12 text-center dark:border-neutral-800 dark:bg-neutral-900/40",
        className
      )}
    >
      {icon ? (
        <div className="mb-4 text-neutral-400 dark:text-neutral-500">{icon}</div>
      ) : null}
      <h3 className="text-sm font-semibold text-neutral-950 dark:text-neutral-50">
        {title}
      </h3>
      {description ? (
        <p className="mt-1.5 max-w-md text-sm leading-relaxed text-neutral-500 dark:text-neutral-400">
          {description}
        </p>
      ) : null}
      {action ? <div className="mt-5">{action}</div> : null}
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Button                                                              */
/* ------------------------------------------------------------------ */

export type ButtonVariant = "primary" | "brand" | "secondary" | "ghost" | "danger";
export type ButtonSize = "sm" | "md";

const buttonVariants: Record<ButtonVariant, string> = {
  primary:
    "bg-neutral-950 text-white shadow-xs hover:bg-neutral-800 focus-visible:ring-neutral-950 dark:bg-neutral-100 dark:text-neutral-950 dark:hover:bg-neutral-300 dark:focus-visible:ring-neutral-100",
  brand:
    "bg-[#741a67] text-white shadow-xs hover:bg-[#5c1452] focus-visible:ring-[#7c42fe] dark:bg-[#7c42fe] dark:text-white dark:hover:bg-[#6d28d9]",
  secondary:
    "border border-neutral-200 bg-white text-neutral-800 shadow-xs hover:bg-neutral-50 focus-visible:ring-neutral-400 dark:border-neutral-700 dark:bg-neutral-900 dark:text-neutral-100 dark:hover:bg-neutral-800 dark:focus-visible:ring-neutral-500",
  ghost:
    "text-neutral-600 hover:bg-neutral-100 hover:text-neutral-950 focus-visible:ring-neutral-400 dark:text-neutral-300 dark:hover:bg-neutral-800 dark:hover:text-neutral-50 dark:focus-visible:ring-neutral-500",
  danger:
    "bg-red-600 text-white shadow-xs hover:bg-red-500 focus-visible:ring-red-600 dark:bg-red-500 dark:hover:bg-red-400 dark:focus-visible:ring-red-500",
};

const buttonSizes: Record<ButtonSize, string> = {
  sm: "h-8 px-3 text-xs",
  md: "h-9 px-4 text-sm",
};

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: ButtonSize;
}

export function Button({
  variant = "primary",
  size = "md",
  className,
  type = "button",
  ...props
}: ButtonProps) {
  return (
    <button
      type={type}
      className={cn(
        "inline-flex items-center justify-center gap-2 rounded-lg font-medium whitespace-nowrap transition-colors outline-none focus-visible:ring-2 focus-visible:ring-offset-2 disabled:pointer-events-none disabled:opacity-50 dark:focus-visible:ring-offset-neutral-950",
        buttonVariants[variant],
        buttonSizes[size],
        className
      )}
      {...props}
    />
  );
}
