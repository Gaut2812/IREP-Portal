import type { Metadata } from "next";

// The class recorder's page (plan v1.2 PR 7): opened only by LiveKit Egress, never listed by search engines.
export const metadata: Metadata = {
  title: "Recording",
  robots: { index: false, follow: false, nocache: true },
};

export default function EgressLayout({ children }: { children: React.ReactNode }) {
  return children;
}
