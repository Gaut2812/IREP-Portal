/**
 * Project tracks in the mocks (docs/labs/REAL_WORLD_LABS_SPEC.md v1.6, F4). Mirrors the API seed
 * (apps/api/seed/tracks/*\/track.yaml) for Priya: AI & Data Science, semester 5. Lock reasons follow D5.
 */
import type { components } from "../api/types.gen";

type Schemas = components["schemas"];
type Milestone = Omit<Schemas["TrackMilestone"], "state" | "bestScore">;

export interface MockTrack {
  summary: Omit<Schemas["TrackSummary"], "enrolment">;
  briefMd: string;
  milestones: Milestone[];
}

const m = (ordinal: number, title: string, labKind: Schemas["TrackLabKind"], estMinutes: number, tasks: number): Milestone =>
  ({ ordinal, title, labKind, estMinutes, tasks });

export function mockTracks(): MockTrack[] {
  return [
    {
      summary: {
        slug: "linux-server-admin", title: "Linux Server Admin: Host a College Website", role: "SysAdmin / SRE",
        level: "intermediate", estHours: 8, minSemester: 2, milestones: 4, locked: false, lockReason: null,
      },
      briefMd: "The college wants its event website on a Linux server you run. Set up the team's accounts, serve the site with nginx, lock the server down, and automate backups and log reports.",
      milestones: [
        m(1, "Team accounts and a shared web folder", "linux", 45, 3),
        m(2, "Serve the site with nginx", "linux", 60, 3),
        m(3, "Break and fix - nginx will not start", "linux", 30, 1),
        m(4, "Backup script with rotation", "linux", 60, 3),
      ],
    },
    {
      summary: {
        slug: "sales-forecasting", title: "Retail Sales Forecasting and Dashboard", role: "Data analyst",
        level: "intermediate", estHours: 8, minSemester: 3, milestones: 2, locked: false, lockReason: null,
      },
      briefMd: "A campus store wants to know next month's sales. Explore two years of daily sales, build a forecast that beats a simple baseline, and show the result in a chart.",
      milestones: [m(1, "Explore the sales data", "ai_notebook", 60, 2), m(2, "Baseline and a better model", "ai_notebook", 120, 1)],
    },
    {
      summary: {
        slug: "campus-event-booking", title: "Campus Event Booking Platform", role: "Backend developer",
        level: "intermediate", estHours: 12, minSemester: 3, milestones: 4, locked: true, lockReason: "Not part of your track.",
      },
      briefMd: "Build the booking API for the college's events: events, seats and bookings that never double-book.",
      milestones: [
        m(1, "Events API on a feature branch", "fullstack", 120, 2),
        m(2, "Postgres schema and safe booking", "fullstack", 150, 1),
        m(3, "Tests and a reviewed pull request", "fullstack", 120, 1),
        m(4, "Run it with Docker Compose", "docker_k8s", 90, 1),
      ],
    },
  ];
}

/** The mock forge's clone URL, as the API's fake forge builds it. */
export const mockRepoUrl = (slug: string) => `http://git.lab.irep/priya-stu-priya/${slug}.git`;
