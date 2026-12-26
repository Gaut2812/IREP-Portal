"use client";

import { useState } from "react";
import { Download } from "lucide-react";
import { fetchBlob } from "@/lib/api";

export interface Extras {
  id: string;
  reply?: { id: string; name: string; text: string } | null;
  attachment_name?: string | null;
  code_snippet?: string | null;
}

export function MessageExtras({ message, direct, children }: { message: Extras; direct: boolean; children: React.ReactNode }) {
  const [failed, setFailed] = useState(false);
  async function download() {
    setFailed(false);
    try {
      const file = await fetchBlob(`/${direct ? "direct-messages" : "messages"}/${message.id}/attachment`);
      const link = document.createElement("a");
      link.href = URL.createObjectURL(file);
      link.download = message.attachment_name!;
      link.click();
      setTimeout(() => URL.revokeObjectURL(link.href), 30000);
    } catch { setFailed(true); }
  }
  return <div className="min-w-0 space-y-1.5 [overflow-wrap:anywhere]">
    {message.reply && <blockquote className="border-l-2 border-current bg-black/5 rounded-r-tile px-2 py-1 text-xs">
      <strong>{message.reply.name}</strong><p className="line-clamp-2">{message.reply.text}</p>
    </blockquote>}
    {children}
    {message.code_snippet && <pre className="rounded-tile bg-navy p-3 text-white text-xs overflow-auto max-h-64">{message.code_snippet}</pre>}
    {message.attachment_name && <button type="button" onClick={download} className="flex items-center gap-2 rounded-tile bg-black/5 px-2 py-1.5 text-xs font-semibold hover:underline">
      <Download size={15} className="shrink-0" />{message.attachment_name}
    </button>}
    {failed && <p role="alert">Could not download this attachment.</p>}
  </div>;
}
