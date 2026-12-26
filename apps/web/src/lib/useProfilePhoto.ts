"use client";

/** The signed-in student's profile photo as an object URL (null = show initials).
 *  Fetched once per sign-in and shared by every avatar; `refreshProfilePhoto()` reloads it after a change. */
import { useEffect, useState } from "react";
import { fetchBlob } from "@/lib/api";

const EVENT = "irep:profile-photo";
let cache: { userId: string; url: string | null } | null = null;
let pending: { userId: string; request: Promise<string | null> } | null = null;

function load(userId: string): Promise<string | null> {
  if (cache?.userId === userId) return Promise.resolve(cache.url);
  if (pending?.userId === userId) return pending.request;
  const request = fetchBlob("/student/profile/photo?optional=true")
    .then((blob) => {
      if (pending?.request !== request) return null;
      if (cache?.url) URL.revokeObjectURL(cache.url);
      const url = blob.size ? URL.createObjectURL(blob) : null;
      cache = { userId, url };
      return url;
    })
    .catch(() => null)
    .finally(() => { if (pending?.request === request) pending = null; });
  pending = { userId, request };
  return request;
}

export function refreshProfilePhoto() {
  if (cache?.url) URL.revokeObjectURL(cache.url);
  cache = null;
  pending = null;
  if (typeof window !== "undefined") window.dispatchEvent(new Event(EVENT));
}

export function useProfilePhoto(userId: string | undefined, enabled: boolean): string | null {
  const [url, setUrl] = useState<string | null>(cache && cache.userId === userId ? cache.url : null);
  useEffect(() => {
    if (!enabled || !userId) { setUrl(null); return; }
    let live = true;
    const get = () => load(userId).then((u) => { if (live) setUrl(u); });
    get();
    window.addEventListener(EVENT, get);
    return () => { live = false; window.removeEventListener(EVENT, get); };
  }, [userId, enabled]);
  return enabled && cache?.userId === userId ? url : null;
}
