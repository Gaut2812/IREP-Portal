/**
 * English text for the Fernly-style trainer shell and dashboard.
 * The trainer portal is English only (2026-12-21 decision: Tamil is for the parent portal),
 * so new trainer text lives here, like the lab screens' components/labs/copy.ts.
 * Text the dashboard already had stays in locales/en.json under trainer_dashboard.
 */
export const TR = {
  nav_teach: "Teaching",
  nav_assess: "Assessment",
  nav_students: "Students",

  live_card_title: "Live classroom",
  live_card_body: "Start today's class or join one in progress.",
  live_card_cta: "Open live hub",

  greet_morning: "Good morning",
  greet_afternoon: "Good afternoon",
  greet_evening: "Good evening",
  greet_sub: "Here is how your batches are doing today.",

  open: "Open",
  view_all: "View all",
  kpi_open: "Open {title}",
  at_risk_open: "Review at-risk students",
  readiness_hint: "Average readiness by batch. Solid bars are placement ready (75+); hatched bars are below 75.",
  bar_label: "{batch}, readiness {score}",
  not_evaluated: "Not Evaluated",

  avg_title: "Average readiness",
  avg_caption: "Across your batches",
  ready_batches: "Ready batches",
  below_batches: "Below 75",

  live_now: "Class is live",
  up_next: "Up next",
  no_more_today: "No more classes today",
  no_more_body: "Your next sessions are on the schedule.",
  open_schedule: "Open schedule",
  open_live: "Open live hub",

  week_filter: "Filter by week",

  appearance: "Appearance",
  theme: "Theme",
  theme_light: "Light",
  theme_dark: "Dark",
  accent: "Accent",
  settings_link: "Profile & settings",
  settings_title: "Profile & settings",
  settings_sub: "Your account, your time zone and how the portal looks.",
  settings_sections: "Settings sections",
  tab_profile: "Profile",
  tab_appearance: "Appearance",
  profile_heading: "Profile",
  profile_body: "This is how students, parents and your college see you in the portal.",
  profile_readonly: "Your name and email come from your IREP account. To change them, ask IREP staff through Report a problem in the profile menu.",
  field_name: "Full name",
  field_email: "Email",
  field_role: "Role",
  field_college: "College",
  appearance_body: "The theme and accent re-tint every trainer page.",
  appearance_saved: "Saved in this browser. Other devices keep their own choice.",
  tz_heading: "Time zone",
  tz_body: "Class times on your dashboard, schedule and calendar are shown in this zone. When you schedule a class, the time you type is in this zone too. Classes are kept in college time (India, IST), so students always see the right time.",
  tz_label: "Your time zone",
  tz_college: "College time",
  tz_use_device: "Use this device's zone ({zone})",
  tz_now: "Now: {here} in your zone · {college} college time",
  tz_saved: "Saved in this browser. Other devices start in college time until you set them.",
  tz_times_in: "Times in {zone}",
  tz_college_eq: "{time} college time",

  notif_title: "Notifications",
  notif_mark_all: "Mark all read",
  notif_see_all: "See all notifications",
  notif_empty: "You're all caught up.",
  notif_error: "Notifications could not be loaded.",
  notif_new: "{n} new",

  cal_title: "Calendar",
  cal_today: "Today",
  cal_prev: "Previous month",
  cal_next: "Next month",
  cal_none: "No classes on this day.",
  cal_coming: "Coming up",
  cal_coming_none: "No upcoming classes this month.",
  cal_class: "Class",
  cal_substitute: "Substitute",
  cal_cancelled: "Cancelled",
  cal_tomorrow: "Tomorrow",
  cal_more: "+{n} more",
  cal_events: "{n} classes",
  cal_event: "1 class",
  cal_no_events: "no classes",
  cal_plan: "Schedule a class on this day",
  sched_form_title: "Schedule a class or make a change",
  sched_history: "Schedule history",
  loading: "Loading",
} as const;

/** Fill "{name}" placeholders. */
export function fmt(template: string, vars: Record<string, string | number>) {
  return Object.entries(vars).reduce((acc, [k, v]) => acc.replaceAll(`{${k}}`, String(v)), template);
}
