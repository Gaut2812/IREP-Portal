"use client";

import React, { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useAuth, Role } from "@/lib/AuthContext";
import { useLanguage } from "@/lib/LanguageContext";
import { NotificationBell } from "@/components/NotificationBell";
import { PageHeader } from "@/components/ui/PageHeader";
import { cn } from "@/lib/cn";
import { fetchApi } from "@/lib/api";
import { useProfilePhoto } from "@/lib/useProfilePhoto";
import { TrainerShell } from "@/components/trainer/TrainerShell";
import { KeyRound, Settings,
  LifeBuoy,
  LayoutDashboard, BookOpen, Code2, FileCheck2, Cpu,
  KanbanSquare, Video, Bot, Award, Briefcase, Radio,
  MessageSquare, Calendar, Users, ClipboardCheck,
  ChevronDown, ChevronRight, Languages, LogOut, Menu, X, Mail, ShieldCheck, Building2, UserCog,
} from "lucide-react";

const COLLAPSE_KEY = "irep_sidebar_collapsed";
import { BrandMark } from "@/components/ui/BrandMark";

interface AppShellProps {
  children: React.ReactNode;
  /** The screen's h1, shown in the page body or top bar. */
  pageTitle?: string;
  /** Defaults to true: show the page title in the sticky top bar. */
  titleInTopBar?: boolean;
  /** One line under the title. */
  pageSubtitle?: React.ReactNode;
  /** Buttons on the right of the title. */
  pageActions?: React.ReactNode;
  /** false when the page draws its own h1 (legacy hero headers). */
  header?: boolean;
  /** Full-height work screens (lab workspace): the sidebar is the icon rail and the page has tight padding. */
  workspace?: boolean;   // the rail then shows only WORK_NAV (UI reference p4/p5) until its chevron opens the rest
  /** With workspace: an exam screen (lab assessment, UI reference p8). The rail keeps only the current section, so
   * nothing else in the portal is one click away while the timer runs. */
  focus?: boolean;
}

export const AppShell: React.FC<AppShellProps> = ({ children, pageTitle = "Dashboard", pageSubtitle, pageActions, header = true, titleInTopBar = true, workspace = false, focus = false }) => {
  const pathname = usePathname();
  const { user, logout } = useAuth();
  const { language, canUseTamil, toggleLanguage, t } = useLanguage();
  const [profileOpen, setProfileOpen] = useState(false);
  const photo = useProfilePhoto(user?.id, user?.role === "student");
  /** The student's photo, else their initials, inside a round avatar of the given classes. */
  const avatar = (cls: string) => photo
    ? <img src={photo} alt="" className={cn(cls, "object-cover")} data-testid="avatar-photo" />
    : <span className={cn(cls, "flex items-center justify-center font-semibold")}>{user?.avatar || "?"}</span>;
  const [navOpen, setNavOpen] = useState(false);
  // desktop sidebar: full (labels) or a narrow icon rail; remembered in this browser
  const [collapsed, setCollapsed] = useState(false);
  const [railAll, setRailAll] = useState(false);   // workspace rail: show every section
  const profileRef = useRef<HTMLDivElement>(null);

  useEffect(() => { setCollapsed(localStorage.getItem(COLLAPSE_KEY) === "1"); }, []);
  const toggleCollapsed = () => {
    setCollapsed((c) => {
      localStorage.setItem(COLLAPSE_KEY, c ? "0" : "1");
      return !c;
    });
  };

  const role: Role = user?.role || "student";

  const [pending, setPending] = useState<number>();
  useEffect(() => {
    setPending(undefined);
    if (role !== "trainer") return;
    let live = true, serial = 0;
    const refresh = async () => {
      if (document.hidden) return;
      const ticket = ++serial;
      try {
        const result = await fetchApi<{pending:number}>("/trainer/approvals/count");
        if (live && ticket === serial) setPending(result.pending);
      } catch { /* Keep the last count during brief network interruptions. */ }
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
  }, [role, user?.id, pathname]);

  // close menus on navigation and on outside click / Escape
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

  const roleLabel: Record<Role, string> = {
    student: t("shell.role_student"),
    trainer: t("shell.role_trainer"),
    college: t("shell.role_college"),
    parent: t("shell.role_parent"),
    admin: t("shell.role_admin"),
    employer: "Employer",
  };

  const studentNav = [
    { label: t("nav.dashboard"), href: "/student", icon: LayoutDashboard },
    { label: t("nav.my_courses"), href: "/student/courses", icon: BookOpen },
    { label: t("nav.coding_lab"), href: "/student/coding", icon: Code2 },
    { label: t("nav.practice_tests"), href: "/student/tests", icon: FileCheck2 },
    { label: t("nav.virtual_labs"), href: "/student/labs", icon: Cpu },
    { label: t("nav.sprint_board"), href: "/student/projects/board", icon: KanbanSquare },
    { label: t("nav.mock_interviews"), href: "/student/interviews", icon: Video },
    { label: t("nav.ai_study_buddy"), href: "/student/buddy", icon: Bot },
    { label: "My Requests", href: "/student/requests", icon: ClipboardCheck },
    { label: t("nav.certificates"), href: "/student/certificates", icon: Award },
    { label: t("nav.portfolio"), href: "/student/portfolio", icon: Briefcase },
    { label: t("nav.live_sessions"), href: "/student/live", icon: Radio },
    { label: t("nav.discussions"), href: "/student/discussions", icon: MessageSquare },
    { label: "Recruitment profile", href: "/student/recruitment", icon: Briefcase },
  ];

  const trainerNav = [
    { label: t("nav.dashboard"), href: "/trainer", icon: LayoutDashboard },
    { label: "My Learning Groups", href: "/trainer/batches", icon: Users },
    { label: "Courses", href: "/trainer/courses", icon: BookOpen },
    { label: t("nav.schedule"), href: "/trainer/schedule", icon: Calendar },
    { label: t("nav.attendance"), href: "/trainer/attendance", icon: ClipboardCheck },
    { label: t("nav.approvals"), href: "/trainer/approvals", icon: ShieldCheck },
    { label: t("nav.assessments"), href: "/trainer/assessments", icon: FileCheck2 },
    { label: t("nav.mock_interviews"), href: "/trainer/interviews", icon: Video },
    { label: t("nav.trainer_projects"), href: "/trainer/projects", icon: KanbanSquare },
    { label: t("nav.code_reviews"), href: "/trainer/reviews", icon: Code2 },
    { label: t("nav.at_risk_students"), href: "/trainer/at-risk", icon: Users },
    { label: t("nav.lab_board"), href: "/trainer/labs", icon: Cpu },
    { label: t("nav.reports"), href: "/trainer/reports", icon: BookOpen },
    { label: t("nav.messages"), href: "/trainer/messages", icon: MessageSquare },
    { label: t("nav.live_classroom"), href: "/trainer/live", icon: Radio },
  ];

  // College monitors readiness and coordinates recruitment; IREP owns training operations.
  const collegeNav = [
    { label: t("nav.overview"), href: "/college", icon: LayoutDashboard },
    { label: t("nav.placement_readiness"), href: "/college/readiness", icon: Award },
    { label: "Recruitment requests", href: "/college/recruitment", icon: Briefcase },
  ];

  const parentNav = [
    { label: t("nav.overview"), href: "/parent", icon: LayoutDashboard },
    { label: t("nav.progress_reports"), href: "/parent/reports", icon: BookOpen },
    { label: t("nav.attendance"), href: "/parent/attendance", icon: ClipboardCheck },
    { label: t("nav.projects_portfolio"), href: "/parent/portfolio", icon: Briefcase },
    { label: t("nav.certificates"), href: "/parent/certificates", icon: Award },
    { label: t("nav.events"), href: "/parent/events", icon: Calendar },
    { label: t("nav.message_trainer"), href: "/parent/messages", icon: MessageSquare },
    { label: t("nav.feedback_survey"), href: "/parent/surveys", icon: MessageSquare },
    { label: t("nav.consent"), href: "/parent/consent", icon: ShieldCheck },
  ];

  // IREP staff (screens 45-49)
  const adminNav = [
    { label: t("nav.dashboard"), href: "/admin", icon: LayoutDashboard },
    { label: t("nav.colleges"), href: "/admin/colleges", icon: Building2 },
    { label: "Virtual Lab Management", href: "/admin/labs", icon: Cpu },
    { label: "Programs and batches", href: "/admin/training", icon: Users },
    { label: "Student applications", href: "/admin/student-applications", icon: UserCog },
    { label: "Employer verification", href: "/admin/employers", icon: ShieldCheck },
    { label: t("nav.content_library"), href: "/admin/content", icon: BookOpen },
    { label: t("nav.usage_billing"), href: "/admin/usage", icon: Cpu },
    { label: t("nav.audit_consent"), href: "/admin/audit", icon: ShieldCheck },
    { label: t("nav.support_desk"), href: "/admin/support", icon: MessageSquare },
    ...(user?.super_admin ? [{ label: t("nav.super_admin"), href: "/admin/super", icon: KeyRound },
                             { label: t("nav.billing"), href: "/admin/billing", icon: Cpu }] : []),
  ];

  const employerNav = [
    {label:"Dashboard",href:"/employer",icon:LayoutDashboard},
    {label:"Talent discovery",href:"/employer/candidates",icon:Users},
    {label:"Shortlist",href:"/employer/shortlist",icon:Award},
    {label:"Create request",href:"/employer/request",icon:Briefcase},
    {label:"Request tracking",href:"/employer/requests",icon:ClipboardCheck},
    {label:"Company profile",href:"/employer/company",icon:Building2},
  ];
  const currentNav = role === "employer" ? employerNav : role === "admin" ? adminNav : role === "trainer" ? trainerNav : role === "college" ? collegeNav : role === "parent" ? parentNav : studentNav;
  const homes = ["/student", "/trainer", "/college", "/parent", "/admin", "/employer"];
  /** Sections a workspace rail keeps (UI reference p5): home, the two practice tools and discussions. */
  const WORK_NAV = new Set(["/student", "/student/coding", "/student/labs", "/student/discussions"]);
  const shortRail = workspace && !focus;

  /** compact = the desktop icon rail; drawer = the phone menu (always full, its logo does not toggle). */
  const sidebar = (compact: boolean, drawer = false) => (
    <>
      <div className={cn("flex items-center gap-2 h-16 flex-shrink-0", compact ? "justify-center px-3" : "justify-between px-4")}>
        {drawer ? (
          <div className="flex items-center gap-2.5 min-w-0 px-1">
            <BrandMark className="w-8 h-8" />
            <span className="font-semibold text-heading text-white truncate">IREP Portal</span>
          </div>
        ) : (
          // desktop: the logo is the toggle between the full sidebar and the icon rail
          <button onClick={toggleCollapsed} data-testid="sidebar-toggle" aria-pressed={compact}
            aria-label={compact ? t("shell.expand_menu") : t("shell.collapse_menu")} title={compact ? t("shell.expand_menu") : t("shell.collapse_menu")}
            className={cn("group flex items-center gap-2.5 min-w-0 rounded-card p-1 -m-1 transition-colors hover:bg-white/10 focus-visible:bg-white/10",
              compact ? "" : "flex-1")}>
            <BrandMark className="w-8 h-8 transition-transform duration-200 group-hover:scale-105 group-active:scale-95" />
            {!compact && <span className="font-semibold text-heading text-white truncate">IREP Portal</span>}
          </button>
        )}
        <button onClick={() => setNavOpen(false)} className="lg:hidden p-1.5 rounded-tile text-white/70 hover:bg-white/10 hover:text-white" aria-label={t("shell.close_menu")}>
          <X className="w-4 h-4" />
        </button>
      </div>
      <nav className={cn("flex-1 min-h-0 py-2 space-y-0.5 overflow-y-auto scrollbar-none", compact ? "px-2" : "px-3")} aria-label={t("shell.main_menu")}>
        {currentNav.map((item) => {
          const Icon = item.icon;
          const isActive = pathname === item.href || (!homes.includes(item.href) && pathname.startsWith(item.href + "/")) || (item.href === "/employer/candidates" && pathname.startsWith("/employer/candidate/"));
          if (focus && workspace && !drawer && !isActive) return null;
          if (shortRail && !drawer && !railAll && !isActive && !WORK_NAV.has(item.href)) return null;
          return (
            <Link key={item.href} href={item.href} aria-current={isActive ? "page" : undefined}
              title={compact ? item.label : undefined} aria-label={compact ? item.label : undefined}
              className={cn("flex items-center min-h-9 py-2 rounded-tile text-body leading-5 font-medium transition-colors",
                compact ? "justify-center px-0" : "gap-3 px-3",
                isActive ? "bg-black/20 text-white shadow-card ring-1 ring-white/25" : "text-white hover:bg-black/10 hover:text-white")}>
              <Icon className={cn("w-4 h-4 flex-shrink-0", "text-white")} />
              {!compact && <span className="min-w-0 break-words">{item.label}</span>}
              {item.href === "/trainer/approvals" && pending !== undefined && (
                <span data-testid="pending-badge" aria-label={pending + " pending requests"}
                  className={cn("rounded-full text-caption font-semibold leading-5 tabular-nums text-center",
                    compact ? "absolute translate-x-2 -translate-y-2 px-1" : "ml-auto min-w-5 px-1.5",
                    pending ? "bg-amber-200 text-amber-950" : "bg-white/15 text-white")}>{pending}</span>
              )}
            </Link>
          );
        })}
      </nav>
      {shortRail && !drawer && (
        <div className="flex justify-center py-3 border-t border-white/15 flex-shrink-0">
          <button type="button" onClick={() => setRailAll((v) => !v)} aria-expanded={railAll} data-testid="rail-more"
            aria-label={railAll ? t("shell.fewer_sections") : t("shell.all_sections")} title={railAll ? t("shell.fewer_sections") : t("shell.all_sections")}
            className="rounded-tile p-2 text-white/80 hover:bg-white/10 hover:text-white">
            <ChevronRight className={cn("w-4 h-4 transition-transform", railAll && "-rotate-90")} aria-hidden />
          </button>
        </div>
      )}
      {!(workspace && !drawer) && <div className={cn("flex items-center gap-3 py-4 border-t border-white/15 flex-shrink-0", compact ? "justify-center px-2" : "px-5")}
        data-testid="sidebar-user" title={compact ? `${user?.name || ""} · ${roleLabel[role]}` : undefined}>
        {avatar("w-9 h-9 rounded-full bg-white/15 ring-1 ring-white/20 text-white text-label flex-shrink-0")}
        {!compact && (
          <div className="min-w-0">
            <div className="text-label font-semibold text-white truncate">{user?.name || ""}</div>
            <div className="text-caption text-white/80 truncate">{roleLabel[role]}{role!=="employer"?" · "+t("shell.college_name"):""}</div>
          </div>
        )}
      </div>}
    </>
  );

  // The trainer portal uses the Fernly design (components/trainer/TrainerShell.tsx); full-height
  // lab workspaces keep this shell's icon rail.
  if (role === "trainer" && !workspace) {
    return (
      <TrainerShell pageTitle={pageTitle} pageSubtitle={pageSubtitle} pageActions={pageActions} header={header} titleInTopBar={titleInTopBar}>
        {children}
      </TrainerShell>
    );
  }

  return (
    <div className="irep-app-shell fixed inset-0 flex bg-canvas overflow-hidden">
      {/* Desktop sidebar */}
      <aside data-testid="desktop-sidebar" data-collapsed={collapsed || workspace ? "true" : "false"}
        className={cn("hidden lg:flex flex-shrink-0 side-gradient text-white flex-col z-20 my-2 ml-3 rounded-card overflow-hidden shadow-card transition-[width] duration-300 ease-out", collapsed || workspace ? "w-[72px]" : "w-[240px]")}>
        {sidebar(collapsed || workspace)}
      </aside>

      {/* Mobile / tablet drawer */}
      {navOpen && (
        <div className="lg:hidden fixed inset-0 z-50 flex" role="dialog" aria-modal="true" aria-label={t("shell.main_menu")}>
          <div className="absolute inset-0 bg-ink/50" onClick={() => setNavOpen(false)} />
          <aside className="relative w-[260px] max-w-[80vw] m-2 side-gradient text-white flex flex-col rounded-card overflow-hidden shadow-pop" data-testid="mobile-nav">{sidebar(false, true)}</aside>
        </div>
      )}

      {/* the whole right side scrolls, so the page passes under the frosted top bar */}
      <div className={cn("flex-1 min-w-0 min-h-0 overflow-y-auto overflow-x-hidden overscroll-y-contain",
        pathname === "/student/discussions" && "flex flex-col overflow-hidden")} data-testid="app-scroll">
        {/* a lab workspace has its own header card on wide screens (UI reference p4); phones keep the bar for the menu */}
        <header className={cn("sticky top-0 z-30 px-3 pt-2 sm:px-4 lg:px-6", workspace && "lg:hidden")}>
        <div className="glass-bar h-14 rounded-card px-3 sm:px-4 flex items-center justify-between gap-3" data-testid="top-bar">
          <div className="flex items-center gap-2 min-w-0 flex-1">
            <button onClick={() => setNavOpen(true)} className="lg:hidden p-2 -ml-1 rounded-tile hover:bg-white/70" aria-label={t("shell.open_menu")} data-testid="open-nav">
              <Menu className="w-5 h-5 text-ink" />
            </button>
            {header && titleInTopBar && <h1 className="text-heading font-semibold text-ink truncate" title={pageTitle}>{pageTitle}</h1>}
          </div>

          <div className="flex items-center gap-2 sm:gap-3 flex-shrink-0">
            {canUseTamil && <button onClick={toggleLanguage} title="Tamil / English" data-testid="lang-toggle"
              className="flex items-center gap-1.5 h-9 px-3 bg-white/60 hover:bg-white/90 text-ink text-label font-medium rounded-tile transition-colors border border-white/80">
              <Languages className="w-4 h-4 text-brand" />
              <span>{language === "en" ? "தமிழ்" : "English"}</span>
            </button>}

            <NotificationBell />

            {/* Profile menu (sign out lives here) */}
            <div className="relative" ref={profileRef}>
              <button onClick={() => setProfileOpen(!profileOpen)} aria-haspopup="menu" aria-expanded={profileOpen} data-testid="profile-button"
                className="flex items-center gap-1.5 p-0.5 sm:pr-2 rounded-full hover:bg-white/70 transition-colors" aria-label={t("shell.profile")}>
                {avatar("w-8 h-8 rounded-full bg-teal text-white text-caption")}
                <ChevronDown className="w-4 h-4 text-muted hidden sm:block" />
              </button>
              {profileOpen && (
                <div role="menu" data-testid="profile-menu" className="absolute right-0 mt-2 w-72 max-w-[calc(100vw-24px)] bg-surface rounded-card shadow-pop border border-line z-50 overflow-hidden">
                  <div className="p-4 border-b border-line flex items-center gap-3">
                    {avatar("w-10 h-10 rounded-full bg-teal text-white text-label flex-shrink-0")}
                    <div className="min-w-0">
                      <div className="font-semibold text-body text-ink truncate" data-testid="profile-name">{user?.name}</div>
                      <div className="text-caption text-muted">{roleLabel[role]}</div>
                    </div>
                  </div>
                  <div className="p-4 space-y-2.5 text-label text-ink-soft">
                    {user?.email && <div className="flex items-center gap-2.5 min-w-0"><Mail className="w-4 h-4 text-subtle flex-shrink-0" /><span className="truncate">{user.email}</span></div>}
                    <div className="flex items-center gap-2.5"><Building2 className="w-4 h-4 text-subtle" /><span>{role==="employer"?"Employer workspace":t("shell.college_name")}</span></div>
                    <div className="flex items-center gap-2.5"><ShieldCheck className="w-4 h-4 text-subtle" /><span>{t("shell.language")}: {language === "ta" ? "தமிழ்" : "English"}</span></div>
                  </div>
                  <div className="border-t border-line p-1.5">
                    {role === "student" && (
                      <><Link role="menuitem" href="/student/profile" data-testid="profile-settings"
                        className="w-full text-left px-3 h-9 text-label text-ink-soft hover:bg-line-soft rounded-tile flex items-center gap-2.5 font-medium">
                        <UserCog className="w-4 h-4" /><span>My Profile</span>
                      </Link>
                      <Link role="menuitem" href="/student/settings" data-testid="student-settings"
                        className="w-full text-left px-3 h-9 text-label text-ink-soft hover:bg-line-soft rounded-tile flex items-center gap-2.5 font-medium">
                        <Settings className="w-4 h-4" /><span>Settings</span>
                      </Link></>
                    )}
                    {/* L39: report a problem from any screen (screen 49) */}
                    <Link role="menuitem" href={`/support?from=${encodeURIComponent(pathname || "/")}`} data-testid="report-problem"
                      className="w-full text-left px-3 h-9 text-label text-ink-soft hover:bg-line-soft rounded-tile flex items-center gap-2.5 font-medium">
                      <LifeBuoy className="w-4 h-4" /><span>{t("shell.report_problem")}</span>
                    </Link>
                    <button role="menuitem" onClick={logout} data-testid="sign-out"
                      className="w-full text-left px-3 h-9 text-label text-danger hover:bg-danger-soft rounded-tile flex items-center gap-2.5 font-medium">
                      <LogOut className="w-4 h-4" /><span>{t("shell.sign_out")}</span>
                    </button>
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
        </header>

        <main className={cn(workspace ? "px-3 pb-3 pt-3 sm:px-4 lg:px-6 lg:pt-2" : "px-4 pb-6 sm:px-6 lg:px-8 lg:pb-8", !workspace && (header && titleInTopBar ? "pt-3" : "pt-5 lg:pt-6"),
          pathname === "/student/discussions" && "min-h-0 flex-1 pb-3 lg:pb-5")}>
          {header && !titleInTopBar && <PageHeader title={pageTitle} subtitle={pageSubtitle} actions={pageActions} />}
          {header && titleInTopBar && (pageSubtitle || pageActions) && (
            <div className="flex flex-wrap items-center justify-between gap-3 mb-3" data-testid="top-bar-page-details">
              {pageSubtitle && <p className="text-body text-ink min-w-0">{pageSubtitle}</p>}
              {pageActions && <div className="flex items-center gap-2 ml-auto">{pageActions}</div>}
            </div>
          )}
          {children}
        </main>
      </div>
    </div>
  );
};
