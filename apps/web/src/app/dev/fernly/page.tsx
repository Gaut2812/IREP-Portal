import { notFound } from "next/navigation";
import { Plus_Jakarta_Sans } from "next/font/google";
import Demo from "@/components/ui/fernly-project-dashboard.demo";

// The template's font, only on this page (the portal stays on Inter). Preload off so no other page fetches it.
const jakarta = Plus_Jakarta_Sans({ subsets: ["latin"], variable: "--font-jakarta", display: "swap", preload: false });

export const metadata = { title: "Fernly dashboard (UI template preview)" };

/** UI template preview (English only, sample data). Development only: production builds return 404. */
export default function FernlyPreviewPage() {
  if (process.env.NODE_ENV === "production") notFound();
  return (
    <div className={jakarta.variable}>
      <Demo />
    </div>
  );
}
