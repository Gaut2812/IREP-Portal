"use client";

import { useEffect, useState } from "react";
import { fetchBlob } from "@/lib/api";
import { Dialog } from "@/components/portfolio/Showcase";

export function usePrivateFile(path?: string) {
  const [file, setFile] = useState<{path: string; url?: string; type?: string}>();
  useEffect(() => {
    if (!path) return;
    let active = true;
    let url = "";
    fetchBlob(path).then(blob => {
      if (!active) return;
      url = URL.createObjectURL(blob);
      setFile({path, url, type: blob.type});
    }).catch(() => { if (active) setFile({path}); });
    return () => {
      active = false;
      if (url) URL.revokeObjectURL(url);
    };
  }, [path]);
  return file?.path === path ? file : undefined;
}

export function CertificatePreview({path, title, close}: {path: string; title: string; close: () => void}) {
  const file = usePrivateFile(path);
  return <Dialog title={title} close={close} wide>
    {!file ? <p role="status">Loading preview…</p> : !file.url ? <p role="alert">Preview unavailable. Please try again.</p> :
      <>
        {file.type === "application/pdf" ?
          <iframe title="Certificate PDF" className="h-[65dvh] w-full rounded-tile" src={file.url}/> :
          /* Protected object URLs bypass the shared image optimizer. */
          // eslint-disable-next-line @next/next/no-img-element
          <img src={file.url} alt={title} className="mx-auto max-h-[65dvh] object-contain"/>}
        <a href={file.url} target="_blank" rel="noopener noreferrer" className="text-brand font-semibold">Open in new tab</a>
      </>}
  </Dialog>;
}
