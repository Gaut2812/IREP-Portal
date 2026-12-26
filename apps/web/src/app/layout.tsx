import type { Metadata } from "next";
import { Inter, JetBrains_Mono, Noto_Sans_Tamil } from "next/font/google";
import "./globals.css";
import { LanguageProvider } from "@/lib/LanguageContext";
import { AuthProvider } from "@/lib/AuthContext";
import { APPEARANCE_BOOT_SCRIPT } from "@/components/trainer/appearance-boot";

// self-hosted at build time; no request to Google from the browser
const inter = Inter({ subsets: ["latin"], variable: "--font-inter", display: "swap" });
const tamil = Noto_Sans_Tamil({ subsets: ["tamil"], variable: "--font-tamil", display: "swap" });
// lab terminal and editor (labs plan v1.6 §2); preload off so other screens do not fetch it
const mono = JetBrains_Mono({ subsets: ["latin"], variable: "--font-jetbrains", display: "swap", preload: false });

export const metadata: Metadata = {
  title: "IREP Training Portal",
  description: "Industry-Ready Engineer Program · B.Tech Semesters 2 to 7",
  manifest: "/manifest.json",
  applicationName: "IREP Parent",
  appleWebApp: { capable: true, title: "IREP Parent", statusBarStyle: "default" },
};

export const viewport = {
  themeColor: "#14284B",
  width: "device-width",
  initialScale: 1,
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    // suppressHydrationWarning: the boot script below may add the trainer's theme attributes before React loads
    <html lang="en" className={`${inter.variable} ${tamil.variable} ${mono.variable}`} suppressHydrationWarning>
      <head>
        {/* trainer theme and accent (components/trainer/appearance.ts), applied before first paint */}
        <script dangerouslySetInnerHTML={{ __html: APPEARANCE_BOOT_SCRIPT }} />
      </head>
      <body className="antialiased font-sans">
        <AuthProvider>
          <LanguageProvider>
            {children}
          </LanguageProvider>
        </AuthProvider>
      </body>
    </html>
  );
}
