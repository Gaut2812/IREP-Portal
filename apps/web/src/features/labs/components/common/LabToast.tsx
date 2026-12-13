"use client";

/** A short status message at the bottom right; it goes after 5 s. Errors use the danger colour. */
import { useEffect } from "react";
import { AlertCircle, CheckCircle2 } from "lucide-react";
import { cn } from "@/lib/cn";

export default function LabToast({ text, tone = "info", onDone }: { text: string; tone?: "info" | "error"; onDone: () => void }) {
  useEffect(() => {
    const id = setTimeout(onDone, 5000);
    return () => clearTimeout(id);
  }, [text, onDone]);
  return (
    <div role="status" lang="en" data-testid="lab-toast"
      className={cn("fixed bottom-6 right-6 z-50 flex max-w-sm items-center gap-2 rounded-card px-4 py-3 text-body text-white shadow-pop", tone === "error" ? "bg-danger" : "bg-ink")}>
      {tone === "error" ? <AlertCircle className="h-4 w-4 flex-shrink-0" aria-hidden /> : <CheckCircle2 className="h-4 w-4 flex-shrink-0 text-teal" aria-hidden />}
      {text}
    </div>
  );
}
