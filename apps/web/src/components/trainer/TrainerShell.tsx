"use client";

/**
 * Trainer portal shell in the Fernly design (components/ui/fernly-project-dashboard.tsx):
 * a soft grey sidebar with an accent rail on the active item, a rounded top bar and a
 * rounded scrolling panel. AppShell hands trainer pages to this component, so every
 * trainer screen gets it; other roles keep the standard shell.
 *
 * It keeps AppShell's contract: the same props and the same test ids (desktop-sidebar,
 * sidebar-toggle, top-bar, app-scroll, profile-button, sign-out, open-nav, mobile-nav ...).
 */
import React, { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { AnimatePresence, MotionConfig, motion } from "motion/react";
import {
  BookOpen, Building2, Calendar, ChevronDown, ClipboardCheck, Code2, Cpu, FileCheck2, KanbanSquare,
  LayoutDashboard, LifeBuoy, LogOut, Mail, Settings, Menu, MessageSquare, Radio, ShieldCheck, Users, Video, X,
  type LucideIcon,
} from "lucide-react";
import { Plus_Jakarta_Sans } from "next/font/google";
import { useAuth } from "@/lib/AuthContext";
import { fetchApi } from "@/lib/api";
import { useLanguage } from "@/lib/LanguageContext";
import { PageHeader } from "@/components/ui/PageHeader";
import { BrandMark } from "@/components/ui/BrandMark";
import { cn } from "@/lib/cn";
import { TR } from "./copy";
import { TrainerGrid } from "./DashboardBackdrop";
import { NotificationTray } from "./NotificationTray";
import "./trainer-theme.css";

// the template's font, self-hosted at build time; preload off so the other portals never fetch it
const jakarta = Plus_Jakarta_Sans({ subsets: ["latin"], variable: "--font-jakarta", display: "swap", preload: false });

const COLLAPSE_KEY = "irep_sidebar_collapsed";
const E_OUT: [number, number, number, number] = [0.22, 1, 0.36, 1];

/* Every trainer page mounts its own shell, so without this the sidebar and top bar would slide
   in again on each click. They animate on the first page of a visit only. */
let shellShown = false;

interface NavItem { label: string; href: string; icon: LucideIcon }

export interface TrainerShellProps {
  children: React.ReactNode;
  pageTitle: string;
  titleInTopBar: boolean;
  pageSubtitle?: React.ReactNode;
  pageActions?: React.ReactNode;
  header: boolean;
}

export function TrainerShell({ children, pageTitle, pageSubtitle, pageActions, header, titleInTopBar }: TrainerShellProps) {
  const pathname = usePathname() || "/trainer";
  const { user, logout } = useAuth();
  const { t } = useLanguage();
  const [collapsed, setCollapsed] = useState(false);
  const [navOpen, setNavOpen] = useState(false);
  const [profileOpen, setProfileOpen] = useState(false);
  const profileRef = useRef<HTMLDivElement>(null);

  useEffect(() => { setCollapsed(localStorage.getItem(COLLAPSE_KEY) === "1"); }, []);
  useEffect(() => { setNavOpen(false); setProfileOpen(false); }, [pathname]);
  useEffect(() => {
    const onClick = (e: MouseEvent) => {
      if (profileRef.current && !profileRef.current.contains(e.target as Node)) setProfileOpen(false);
    };
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") { setProfileOpen(false); setNavOpen(false); } };
    document.addEventListener("mousedown", onClick);
    document.addEventListener("keydown", onKey);
    return () => { document.removeEventListener("mousedown", onClick); document.removeEventListener("keydown", onKey); };
  }, []);

  // pending approval requests, shown on the Approvals item (refreshed every 30 s, on focus and on "approvals-changed")
  const [pending, setPending] = useState<number>();
  useEffect(() => {
    let live = true, serial = 0;
    const refresh = async () => {
      if (document.hidden) return;
      const ticket = ++serial;
      try {
        const result = await fetchApi<{ pending: number }>("/trainer/approvals/count");
        if (live && ticket === serial) setPending(result.pending);
      } catch { /* keep the last count during brief network interruptions */ }
    };
    void refresh();
    const timer = window.setInterval(refresh, 30000);
    window.addEventListener("focus", refresh);
    window.addEventListener("approvals-changed", refresh);
    return () => {
      live = false;
      window.clearInterval(timer);
      window.removeEventListener("focus", refresh);
      window.removeEventListener("approvals-changed", refresh);
    };
  }, [user?.id, pathname]);

  const [firstShow] = useState(() => !shellShown);
  useEffect(() => { shellShown = true; }, []);

  const toggleCollapsed = () => setCollapsed((c) => {
    localStorage.setItem(COLLAPSE_KEY, c ? "0" : "1");
    return !c;
  });

  const groups: { label: string; items: NavItem[] }[] = [
    { label: TR.nav_teach, items: [
      { label: t("nav.dashboard"), href: "/trainer", icon: LayoutDashboard },
      { label: "My Learning Groups", href: "/trainer/batches", icon: Users },
      { label: "Courses", href: "/trainer/courses", icon: BookOpen },
      { label: t("nav.schedule"), href: "/trainer/schedule", icon: Calendar },
      { label: t("nav.live_classroom"), href: "/trainer/live", icon: Radio },
      { label: t("nav.attendance"), href: "/trainer/attendance", icon: ClipboardCheck },
    ] },
    { label: TR.nav_assess, items: [
      { label: t("nav.assessments"), href: "/trainer/assessments", icon: FileCheck2 },
      { label: t("nav.code_reviews"), href: "/trainer/reviews", icon: Code2 },
      { label: t("nav.trainer_projects"), href: "/trainer/projects", icon: KanbanSquare },
      { label: t("nav.mock_interviews"), href: "/trainer/interviews", icon: Video },
      { label: t("nav.lab_board"), href: "/trainer/labs", icon: Cpu },
    ] },
    { label: TR.nav_students, items: [
      { label: t("nav.approvals"), href: "/trainer/approvals", icon: ShieldCheck },
      { label: t("nav.at_risk_students"), href: "/trainer/at-risk", icon: Users },
      { label: t("nav.messages"), href: "/trainer/messages", icon: MessageSquare },
      { label: t("nav.reports"), href: "/trainer/reports", icon: BookOpen },
    ] },
  ];
  const isActive = (href: string) => pathname === href || (href !== "/trainer" && pathname.startsWith(href + "/"));
  const roleLabel = t("shell.role_trainer");

  const avatar = (cls: string) => (
    <span className={cn("grid flex-none place-items-center rounded-full bg-[var(--tr-soft)] font-semibold text-[var(--tr-text)]", cls)}>{user?.avatar || "?"}</span>
  );

  /** compact = the desktop icon rail; drawer = the phone menu (always full). */
  const sidebar = (compact: boolean, drawer = false) => (
    <>
      <div className={cn("flex flex-none items-center gap-2", compact ? "justify-center px-3 pt-5" : "justify-between px-5 pt-5")}>
        {drawer ? (
          <div className="flex min-w-0 items-center gap-3">
            <BrandMark className="h-10 w-10" rounded="rounded-[12px]" />
            <span className="truncate text-[20px] font-semibold tracking-[-0.03em] text-ink">IREP Portal</span>
          </div>
        ) : (
          <button type="button" onClick={toggleCollapsed} data-testid="sidebar-toggle" aria-pressed={compact}
            aria-label={compact ? t("shell.expand_menu") : t("shell.collapse_menu")} title={compact ? t("shell.expand_menu") : t("shell.collapse_menu")}
            className={cn("tr-focus group flex min-w-0 items-center gap-3 rounded-[14px] p-1 transition-colors hover:bg-[var(--color-line-soft)]", !compact && "flex-1")}>
            <BrandMark className="h-10 w-10 transition-transform duration-200 group-hover:scale-105 group-active:scale-95" rounded="rounded-[12px]" />
            {!compact && <span className="truncate text-[20px] font-semibold tracking-[-0.03em] text-ink">IREP Portal</span>}
          </button>
        )}
        {drawer && (
          <button type="button" onClick={() => setNavOpen(false)} aria-label={t("shell.close_menu")}
            className="tr-focus grid h-9 w-9 place-items-center rounded-full text-muted hover:bg-[var(--color-line-soft)] hover:text-ink">
            <X className="h-[18px] w-[18px]" />
          </button>
        )}
      </div>

      <nav aria-label={t("shell.main_menu")} className="tr-scroll mt-6 min-h-0 flex-1 overflow-y-auto overscroll-contain pb-2">
        {groups.map((g, gi) => (
          <div key={g.label} className={gi ? "mt-4" : ""}>
            {compact ? (
              gi > 0 && <div aria-hidden className="mx-5 mb-3 h-px bg-[var(--color-line)]" />
            ) : (
              <p className="px-7 pb-2 text-caption font-medium text-[var(--tr-faint)]">{g.label}</p>
            )}
            <ul>
              {g.items.map((item) => {
                const on = isActive(item.href);
                const Icon = item.icon;
                return (
                  <li key={item.href} className="relative">
                    {on && (
                      <motion.span aria-hidden layoutId={drawer ? "tr-rail-drawer" : "tr-rail"}
                        initial={{ scaleY: 0 }} animate={{ scaleY: 1 }} transition={{ duration: 0.5, ease: E_OUT }}
                        className="absolute left-0 top-1/2 h-8 w-[5px] -translate-y-1/2 rounded-r-md bg-[var(--tr-700)]" />
                    )}
                    <Link href={item.href} aria-current={on ? "page" : undefined}
                      title={compact ? item.label : undefined} aria-label={compact ? item.label : undefined}
                      className={cn("tr-focus-in flex min-h-10 items-center rounded-[12px] py-2 text-[15px] transition-colors duration-200",
                        compact ? "mx-3 justify-center" : "gap-3.5 px-7",
                        on ? "font-semibold text-ink" : "text-muted hover:text-ink")}>
                      <Icon className={cn("h-5 w-5 flex-none transition-colors", on && "text-[var(--tr-text)]")} strokeWidth={1.8} />
                      {!compact && <span className="min-w-0 truncate">{item.label}</span>}
                      {item.href === "/trainer/approvals" && pending !== undefined && (
                        <span data-testid="pending-badge" aria-label={pending + " pending requests"}
                          className={cn("rounded-full text-caption font-semibold leading-5 tabular-nums text-center",
                            compact ? "absolute right-2 top-0 min-w-5 px-1" : "ml-auto min-w-5 px-1.5",
                            pending ? "bg-warning-soft text-warning" : "bg-[var(--tr-soft)] text-muted")}>{pending}</span>
                      )}
                    </Link>
                  </li>
                );
              })}
            </ul>
          </div>
        ))}
      </nav>

      {!compact && (
        // short screens: the menu comes first (Live Classroom is also a menu item)
        <div className="tr-swirl mx-4 mb-3 flex-none rounded-[20px] px-4 pb-4 pt-4 [@media(max-height:1079px)]:hidden">
          <span className="grid h-[26px] w-[26px] place-items-center rounded-full bg-[var(--tr-mint)] text-[var(--tr-950)]">
            <Radio className="h-[14px] w-[14px]" strokeWidth={2} />
          </span>
          <p className="mt-3 text-[18px] leading-[1.15] tracking-[-0.02em]">{TR.live_card_title}</p>
          <p className="mt-1.5 text-caption text-[var(--tr-mint-soft)]">{TR.live_card_body}</p>
          <Link href="/trainer/live" className="mt-4 block w-full rounded-full bg-[var(--tr-800)] p-2.5 text-center text-label font-semibold text-inherit transition-colors hover:bg-[var(--tr-700)] focus-visible:outline-none focus-visible:shadow-[0_0_0_2px_var(--tr-mint)]">
            {TR.live_card_cta}
          </Link>
        </div>
      )}

    </>
  );

  return (
    <MotionConfig reducedMotion="user">
      <div className={`${jakarta.variable} irep-app-shell irep-trainer fixed inset-0 flex gap-2.5 overflow-hidden bg-canvas p-2.5 text-ink sm:gap-3.5 sm:p-3.5`}>
        {/* Desktop sidebar */}
        <motion.aside data-testid="desktop-sidebar" data-collapsed={collapsed ? "true" : "false"}
          initial={firstShow ? { opacity: 0, x: -24 } : false} animate={{ opacity: 1, x: 0 }} transition={{ duration: 0.5, ease: E_OUT }}
          className={cn("relative isolate hidden flex-none flex-col overflow-hidden rounded-[26px] bg-surface-2 transition-[width] duration-300 ease-out lg:flex",
            collapsed ? "w-[84px]" : "w-[252px]")}>
          <TrainerGrid hidden intro={firstShow} className="-z-10" edgeFade={0.08} />
          {sidebar(collapsed)}
        </motion.aside>

        {/* Phone and tablet drawer */}
        <AnimatePresence>
          {navOpen && (
            <motion.div className="fixed inset-0 z-50 flex lg:hidden" role="dialog" aria-modal="true" aria-label={t("shell.main_menu")}
              initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
              <button type="button" tabIndex={-1} aria-label={t("shell.close_menu")} onClick={() => setNavOpen(false)}
                className="absolute inset-0 cursor-default bg-[rgb(13_24_17/0.4)] backdrop-blur-[2px]" />
              <motion.aside data-testid="mobile-nav" initial={{ x: -24, opacity: 0 }} animate={{ x: 0, opacity: 1 }} exit={{ x: -16, opacity: 0 }}
                transition={{ type: "spring", bounce: 0, duration: 0.45 }}
                className="relative isolate m-2.5 flex w-[280px] max-w-[82vw] flex-col overflow-hidden rounded-[26px] bg-surface-2 shadow-pop">
                <TrainerGrid hidden intro={firstShow} className="-z-10" edgeFade={0.08} />
                {sidebar(false, true)}
              </motion.aside>
            </motion.div>
          )}
        </AnimatePresence>

        <div className="flex min-h-0 min-w-0 flex-1 flex-col gap-2.5 sm:gap-3.5">
          <motion.header data-testid="top-bar" initial={firstShow ? { opacity: 0, y: -14 } : false} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.45, ease: E_OUT, delay: 0.05 }}
            className="relative z-30 flex flex-none items-center gap-2 rounded-[22px] bg-surface-2 p-2.5 sm:gap-3 sm:rounded-[26px] sm:px-4 sm:py-3">
            <TrainerGrid hidden intro={firstShow} className="-z-10" edgeFade={0.04} />
            <button type="button" onClick={() => setNavOpen(true)} aria-label={t("shell.open_menu")} data-testid="open-nav"
              className="tr-focus grid h-11 w-11 flex-none place-items-center rounded-full bg-surface lg:hidden">
              <Menu className="h-5 w-5" strokeWidth={1.8} />
            </button>
            <div className="min-w-0 flex-1 px-1 sm:px-2">
              {header && titleInTopBar && (
                <h1 className="truncate text-[20px] font-semibold tracking-[-0.03em] text-ink sm:text-[22px]" title={pageTitle}>{pageTitle}</h1>
              )}
            </div>

            <div className="flex flex-none items-center gap-1.5 sm:gap-3">
              <NotificationTray />

              <div className="relative" ref={profileRef}>
                <button type="button" onClick={() => setProfileOpen((o) => !o)} aria-haspopup="menu" aria-expanded={profileOpen}
                  data-testid="profile-button" aria-label={t("shell.profile")}
                  className="tr-focus flex items-center gap-3 rounded-full py-0.5 pl-0.5 pr-1.5 text-left transition-colors hover:bg-surface">
                  {avatar("h-11 w-11 text-body")}
                  <span className="hidden min-w-0 xl:grid">
                    <span className="max-w-[180px] truncate text-[15px] font-medium leading-tight text-ink">{user?.name}</span>
                    <span className="max-w-[180px] truncate text-label text-muted">{user?.email || roleLabel}</span>
                  </span>
                  <ChevronDown className="hidden h-4 w-4 text-muted sm:block" />
                </button>
                <AnimatePresence>
                  {profileOpen && (
                    <motion.div role="menu" data-testid="profile-menu"
                      initial={{ opacity: 0, scale: 0.94, y: -8 }} animate={{ opacity: 1, scale: 1, y: 0 }} exit={{ opacity: 0, scale: 0.97, y: -4, transition: { duration: 0.15 } }}
                      transition={{ type: "spring", bounce: 0, duration: 0.45 }}
                      className="absolute right-0 top-[calc(100%+12px)] z-50 w-72 max-w-[calc(100vw-24px)] origin-top-right overflow-hidden rounded-[20px] bg-surface shadow-pop">
                      <div className="flex items-center gap-3 border-b border-[var(--color-line)] p-4">
                        {avatar("h-11 w-11 text-body")}
                        <div className="min-w-0">
                          <div className="truncate text-body font-semibold text-ink" data-testid="profile-name">{user?.name}</div>
                          <div className="text-caption text-muted">{roleLabel}</div>
                        </div>
                      </div>
                      <div className="space-y-2.5 p-4 text-label text-ink-soft">
                        {user?.email && <div className="flex min-w-0 items-center gap-2.5"><Mail className="h-4 w-4 flex-none text-subtle" /><span className="truncate">{user.email}</span></div>}
                        <div className="flex items-center gap-2.5"><Building2 className="h-4 w-4 text-subtle" /><span>{t("shell.college_name")}</span></div>
                      </div>
                      <div className="border-t border-[var(--color-line)] p-1.5">
                        <Link role="menuitem" href="/trainer/settings" data-testid="profile-settings"
                          className="flex h-10 w-full items-center gap-2.5 rounded-[12px] px-3 text-left text-label font-medium text-ink-soft hover:bg-[var(--tr-soft)]">
                          <Settings className="h-4 w-4" /><span>{TR.settings_link}</span>
                        </Link>
                        <Link role="menuitem" href={`/support?from=${encodeURIComponent(pathname)}`} data-testid="report-problem"
                          className="flex h-10 w-full items-center gap-2.5 rounded-[12px] px-3 text-left text-label font-medium text-ink-soft hover:bg-[var(--tr-soft)]">
                          <LifeBuoy className="h-4 w-4" /><span>{t("shell.report_problem")}</span>
                        </Link>
                        <button type="button" role="menuitem" onClick={logout} data-testid="sign-out"
                          className="flex h-10 w-full items-center gap-2.5 rounded-[12px] px-3 text-left text-label font-medium text-danger hover:bg-danger-soft">
                          <LogOut className="h-4 w-4" /><span>{t("shell.sign_out")}</span>
                        </button>
                      </div>
                    </motion.div>
                  )}
                </AnimatePresence>
              </div>
            </div>
          </motion.header>

          {/* the rounded panel is the scroller; the top bar and sidebar stay put */}
          <main data-testid="app-scroll"
            className="tr-scroll min-h-0 min-w-0 flex-1 overflow-y-auto overflow-x-hidden overscroll-y-contain rounded-[22px] bg-surface-2 px-2.5 pb-6 pt-5 sm:rounded-[26px] sm:px-[22px] sm:pb-[22px] sm:pt-6">
            {header && !titleInTopBar && <PageHeader title={pageTitle} subtitle={pageSubtitle} actions={pageActions} />}
            {header && titleInTopBar && (pageSubtitle || pageActions) && (
              <div className="mb-4 flex flex-wrap items-center justify-between gap-3" data-testid="top-bar-page-details">
                {pageSubtitle && <p className="min-w-0 text-body text-ink-soft">{pageSubtitle}</p>}
                {pageActions && <div className="ml-auto flex items-center gap-2">{pageActions}</div>}
              </div>
            )}
            {children}
          </main>
        </div>
      </div>
    </MotionConfig>
  );
}
