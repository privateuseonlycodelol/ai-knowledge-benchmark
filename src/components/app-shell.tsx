"use client";

import { useEffect, useState, type ReactNode } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  ArrowUpRight,
  Compass,
  Menu,
  Moon,
  Play,
  Sun,
  X,
} from "lucide-react";
import { useTheme } from "@/components/theme-provider";
import { cn } from "@/components/ui/primitives";

interface NavItem {
  href: string;
  label: string;
}

const NAV_ITEMS: readonly NavItem[] = [
  { href: "/", label: "Overview" },
  { href: "/leaderboard", label: "Leaderboard" },
  { href: "/benchmarks", label: "Benchmarks" },
  { href: "/v2", label: "AtlasEval v2" },
  { href: "/compare", label: "Compare" },
  { href: "/quizzes", label: "Quizzes" },
  { href: "/reports", label: "Reports" },
  { href: "/methodology", label: "Methodology" },
];

function isActive(pathname: string, href: string): boolean {
  if (href === "/") return pathname === "/";
  return pathname === href || pathname.startsWith(`${href}/`);
}

function BrandPill({ onClick }: { onClick?: () => void }) {
  return (
    <Link
      href="/"
      onClick={onClick}
      aria-label="AtlasEval home"
      className="inline-flex items-center gap-2 rounded-full bg-neutral-950 px-3.5 py-1.5 text-white shadow-xs transition-opacity outline-none hover:opacity-90 focus-visible:ring-2 focus-visible:ring-[#7c42fe] dark:bg-white dark:text-neutral-950"
    >
      <span className="flex h-4 w-4 items-center justify-center">
        <Compass className="h-4 w-4" aria-hidden />
      </span>
      <span className="text-[13px] font-semibold tracking-tight">AtlasEval</span>
    </Link>
  );
}

function ThemeToggle() {
  const { theme, toggleTheme } = useTheme();
  const isDark = theme === "dark";
  return (
    <button
      type="button"
      onClick={toggleTheme}
      aria-label={isDark ? "Switch to light theme" : "Switch to dark theme"}
      aria-pressed={isDark}
      title={isDark ? "Switch to light theme" : "Switch to dark theme"}
      className="inline-flex h-8 w-8 items-center justify-center rounded-full border border-neutral-200 bg-white text-neutral-700 transition-colors outline-none hover:bg-neutral-100 hover:text-neutral-950 focus-visible:ring-2 focus-visible:ring-[#7c42fe] dark:border-neutral-800 dark:bg-neutral-900 dark:text-neutral-300 dark:hover:bg-neutral-800 dark:hover:text-neutral-50"
    >
      {isDark ? (
        <Sun className="h-3.5 w-3.5" aria-hidden />
      ) : (
        <Moon className="h-3.5 w-3.5" aria-hidden />
      )}
    </button>
  );
}

function EditorialFooter() {
  return (
    <footer className="aa-footer-clip relative mt-auto bg-[#cca3ff] text-[#43003a] dark:bg-[#240b26] dark:text-purple-100">
      <div className="mx-auto w-full max-w-[1320px] px-4 pt-16 pb-12 sm:px-6 lg:px-8 lg:pt-20">
        <div className="grid grid-cols-1 gap-10 md:grid-cols-12">
          {/* Brand column */}
          <div className="md:col-span-4">
            <Link
              href="/"
              className="inline-flex items-center gap-3 outline-none focus-visible:ring-2 focus-visible:ring-[#43003a]"
            >
              <span className="flex h-11 w-11 items-center justify-center rounded-xl bg-[#43003a] text-[#e9d5ff] dark:bg-purple-200 dark:text-[#240b26]">
                <Compass className="h-6 w-6" aria-hidden />
              </span>
              <span className="font-serif text-3xl leading-none font-medium tracking-tight">
                AtlasEval
              </span>
            </Link>
            <p className="mt-4 max-w-xs text-sm leading-relaxed text-[#43003a]/80 dark:text-purple-200/80">
              Independent, reproducible evaluation of city, geography, and live
              travel pricing knowledge across frontier AI models.
            </p>
            <p className="mt-4 inline-flex items-center gap-1.5 rounded-full border border-[#43003a]/20 bg-white/40 px-3 py-1 text-[11px] font-medium text-[#43003a] dark:border-purple-300/20 dark:bg-white/10 dark:text-purple-100">
              Authoritative Open Data · Zero Fabricated Scores
            </p>
          </div>

          {/* Explore column */}
          <div className="md:col-span-3 md:col-start-6">
            <p className="text-xs font-semibold tracking-wider text-[#43003a]/70 uppercase dark:text-purple-300/70">
              Explore
            </p>
            <ul className="mt-3 space-y-2 text-sm">
              <li>
                <Link href="/" className="hover:underline">
                  Overview &amp; Charts
                </Link>
              </li>
              <li>
                <Link href="/leaderboard" className="hover:underline">
                  Model Leaderboard
                </Link>
              </li>
              <li>
                <Link href="/compare" className="hover:underline">
                  Model Comparison
                </Link>
              </li>
              <li>
                <Link href="/reports" className="hover:underline">
                  Evaluation Reports
                </Link>
              </li>
            </ul>
          </div>

          {/* Benchmarks column */}
          <div className="md:col-span-2">
            <p className="text-xs font-semibold tracking-wider text-[#43003a]/70 uppercase dark:text-purple-300/70">
              Suites
            </p>
            <ul className="mt-3 space-y-2 text-sm">
              <li>
                <Link href="/#rilah-pricing" className="hover:underline">
                  Rilah Live Prices
                </Link>
              </li>
              <li>
                <Link href="/#seoul-livability" className="hover:underline">
                  Seoul Livability
                </Link>
              </li>
              <li>
                <Link href="/#korea-spatial" className="hover:underline">
                  South Korea Spatial
                </Link>
              </li>
              <li>
                <Link href="/quizzes" className="hover:underline">
                  Country Quizzes
                </Link>
              </li>
            </ul>
          </div>

          {/* Platform column */}
          <div className="md:col-span-2">
            <p className="text-xs font-semibold tracking-wider text-[#43003a]/70 uppercase dark:text-purple-300/70">
              Platform
            </p>
            <ul className="mt-3 space-y-2 text-sm">
              <li>
                <Link href="/benchmarks" className="hover:underline">
                  Open-Data Sync
                </Link>
              </li>
              <li>
                <Link href="/evaluate" className="inline-flex items-center gap-1 hover:underline">
                  Run Evaluation
                  <ArrowUpRight className="h-3.5 w-3.5" aria-hidden />
                </Link>
              </li>
              <li>
                <Link href="/methodology" className="hover:underline">
                  Methodology
                </Link>
              </li>
            </ul>
          </div>
        </div>

        <div className="mt-12 flex flex-wrap items-center justify-between gap-4 border-t border-[#43003a]/15 pt-6 text-xs text-[#43003a]/75 dark:border-purple-200/15 dark:text-purple-200/70">
          <p>
            © {new Date().getFullYear()} AtlasEval · SHA-256 checksummed
            benchmark packs &amp; reproducible Wilson 95% CIs.
          </p>
          <p className="font-mono text-[11px]">
            Open-Data Grounded · Closed-Book Evaluation
          </p>
        </div>
      </div>
    </footer>
  );
}

export function AppShell({ children }: { children: ReactNode }) {
  const pathname = usePathname() ?? "/";
  const [drawerOpen, setDrawerOpen] = useState(false);

  useEffect(() => {
    setDrawerOpen(false);
  }, [pathname]);

  useEffect(() => {
    if (!drawerOpen) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setDrawerOpen(false);
    };
    document.addEventListener("keydown", onKey);
    document.body.style.overflow = "hidden";
    return () => {
      document.removeEventListener("keydown", onKey);
      document.body.style.overflow = "";
    };
  }, [drawerOpen]);

  return (
    <div className="flex min-h-screen flex-col bg-white text-neutral-950 dark:bg-[#0a0a0c] dark:text-neutral-100">
      {/* Sticky Floating Top Navigation Bar */}
      <header className="sticky top-0 z-40 border-b border-neutral-200/70 bg-white/85 backdrop-blur-md dark:border-neutral-800/80 dark:bg-[#0a0a0c]/85">
        <div className="mx-auto flex h-16 w-full max-w-[1320px] items-center justify-between gap-4 px-4 sm:px-6 lg:px-8">
          <div className="flex shrink-0 items-center">
            <BrandPill />
          </div>

          {/* Centered Floating Pill Navigation (Desktop) */}
          <nav
            aria-label="Primary"
            className="hidden items-center gap-0.5 rounded-full border border-neutral-200/90 bg-white/95 px-1.5 py-1 shadow-[0_1px_3px_rgba(0,0,0,0.04)] lg:flex dark:border-neutral-800 dark:bg-neutral-900/90"
          >
            {NAV_ITEMS.map((item) => {
              const active = isActive(pathname, item.href);
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  aria-current={active ? "page" : undefined}
                  className={cn(
                    "rounded-full px-3 py-1 text-[13px] font-medium transition-colors outline-none focus-visible:ring-2 focus-visible:ring-[#7c42fe]",
                    active
                      ? "bg-neutral-950 text-white dark:bg-neutral-100 dark:text-neutral-950"
                      : "text-neutral-600 hover:bg-neutral-100 hover:text-neutral-950 dark:text-neutral-300 dark:hover:bg-neutral-800 dark:hover:text-neutral-50"
                  )}
                >
                  {item.label}
                </Link>
              );
            })}
          </nav>

          {/* Right Action Cluster */}
          <div className="flex shrink-0 items-center gap-2">
            <Link
              href="/evaluate"
              className={cn(
                "hidden items-center gap-1.5 rounded-full px-3.5 py-1.5 text-xs font-medium shadow-xs transition-colors outline-none focus-visible:ring-2 focus-visible:ring-[#7c42fe] sm:inline-flex",
                isActive(pathname, "/evaluate")
                  ? "bg-[#43003a] text-white dark:bg-purple-500 dark:text-white"
                  : "bg-[#741a67] text-white hover:bg-[#5b1451] dark:bg-[#7c42fe] dark:hover:bg-[#6d28d9]"
              )}
            >
              <Play className="h-3 w-3 fill-current" aria-hidden />
              Run Evaluation
            </Link>
            <ThemeToggle />
            <button
              type="button"
              onClick={() => setDrawerOpen(true)}
              aria-label="Open navigation menu"
              aria-expanded={drawerOpen}
              className="inline-flex h-8 w-8 items-center justify-center rounded-full border border-neutral-200 bg-white text-neutral-700 transition-colors outline-none hover:bg-neutral-100 hover:text-neutral-950 focus-visible:ring-2 focus-visible:ring-[#7c42fe] lg:hidden dark:border-neutral-800 dark:bg-neutral-900 dark:text-neutral-300 dark:hover:bg-neutral-800"
            >
              <Menu className="h-4 w-4" aria-hidden />
            </button>
          </div>
        </div>
      </header>

      {/* Mobile Navigation Drawer */}
      {drawerOpen ? (
        <div
          className="fixed inset-0 z-50 lg:hidden"
          role="dialog"
          aria-modal="true"
          aria-label="Navigation"
        >
          <button
            type="button"
            aria-label="Close navigation menu"
            onClick={() => setDrawerOpen(false)}
            className="absolute inset-0 bg-neutral-950/50 backdrop-blur-[2px]"
          />
          <div className="absolute inset-y-0 right-0 flex w-72 max-w-[85vw] flex-col border-l border-neutral-200 bg-white shadow-2xl dark:border-neutral-800 dark:bg-[#0a0a0c]">
            <div className="flex items-center justify-between gap-3 border-b border-neutral-200 px-4 py-4 dark:border-neutral-800">
              <BrandPill onClick={() => setDrawerOpen(false)} />
              <button
                type="button"
                onClick={() => setDrawerOpen(false)}
                aria-label="Close navigation menu"
                className="inline-flex h-8 w-8 items-center justify-center rounded-full text-neutral-500 hover:bg-neutral-100 hover:text-neutral-950 dark:text-neutral-400 dark:hover:bg-neutral-800 dark:hover:text-neutral-50"
              >
                <X className="h-4 w-4" aria-hidden />
              </button>
            </div>
            <nav aria-label="Mobile" className="flex flex-1 flex-col gap-1 overflow-y-auto p-3">
              {NAV_ITEMS.map((item) => {
                const active = isActive(pathname, item.href);
                return (
                  <Link
                    key={item.href}
                    href={item.href}
                    onClick={() => setDrawerOpen(false)}
                    aria-current={active ? "page" : undefined}
                    className={cn(
                      "rounded-lg px-3 py-2.5 text-sm font-medium transition-colors",
                      active
                        ? "bg-neutral-950 text-white dark:bg-neutral-100 dark:text-neutral-950"
                        : "text-neutral-700 hover:bg-neutral-100 dark:text-neutral-300 dark:hover:bg-neutral-800"
                    )}
                  >
                    {item.label}
                  </Link>
                );
              })}
              <div className="mt-4 border-t border-neutral-200 pt-4 dark:border-neutral-800">
                <Link
                  href="/evaluate"
                  onClick={() => setDrawerOpen(false)}
                  className="flex w-full items-center justify-center gap-2 rounded-full bg-[#741a67] px-4 py-2.5 text-sm font-medium text-white hover:bg-[#5b1451] dark:bg-[#7c42fe]"
                >
                  <Play className="h-3.5 w-3.5 fill-current" aria-hidden />
                  Run Evaluation
                </Link>
              </div>
            </nav>
          </div>
        </div>
      ) : null}

      {/* Main Content */}
      <main className="mx-auto w-full max-w-[1320px] flex-1 px-4 pt-6 pb-20 sm:px-6 lg:px-8">
        {children}
      </main>

      <EditorialFooter />
    </div>
  );
}
