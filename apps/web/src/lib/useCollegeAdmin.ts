"use client";

import { useMemo } from "react";
import { useParams } from "next/navigation";
import { authHeaders, fetchApi, fetchBlob } from "./api";

/** Capture the selected college per route, including asynchronous uploads and downloads. */
export function useCollegeAdmin() {
  const { collegeId } = useParams<{ collegeId: string }>();
  return useMemo(() => {
    const scope = { "X-IREP-College": collegeId };
    return {
      collegeId,
      fetchApi: <T>(path: string, options: RequestInit = {}) =>
        fetchApi<T>(path, { ...options, headers: scope }),
      fetchBlob: (path: string) => fetchBlob(path, { ...authHeaders(), ...scope }),
    };
  }, [collegeId]);
}
