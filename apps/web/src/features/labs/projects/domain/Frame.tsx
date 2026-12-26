import { useEffect, useRef } from "react";
import { isLabOrigin, type Grant } from "../workspaces";

/** A page from the student's own environment. The ticket is sent by a form, so that it is never part of an address. */
export default function Frame({ grant, title }: { grant: Grant; title: string }) {
  const ref = useRef<HTMLIFrameElement>(null);
  useEffect(() => {
    const timer = setTimeout(() => {
      const frame = ref.current;
      if (!frame || !isLabOrigin(grant.origin, "ap")) return;
      const form = document.createElement("form");
      form.method = "post";
      form.target = frame.name;
      form.action = grant.origin + "/__irep";
      const input = document.createElement("input");
      input.type = "hidden";
      input.name = "ticket";
      input.value = grant.ticket;
      form.append(input);
      document.body.append(form);
      form.submit();
      form.remove();
    }, 0);
    return () => clearTimeout(timer);
  }, [grant]);
  return (
    <iframe
      ref={ref}
      title={title}
      name={new URL(grant.origin).hostname}
      className="h-full w-full border-0 bg-surface"
      referrerPolicy="no-referrer"
      sandbox="allow-same-origin allow-scripts allow-downloads allow-modals allow-forms"
      // The frame is opened by a form, so it has no src and the origin must be named for the permissions to apply.
      allow={["clipboard-read", "clipboard-write", "fullscreen"].map((name) => name + " " + grant.origin).join("; ")}
    />
  );
}
