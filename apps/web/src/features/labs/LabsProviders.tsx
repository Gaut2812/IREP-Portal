"use client";

/**
 * Wrap every lab route (student labs, trainer Lab board) in this. It provides React Query, starts MSW when
 * mocks are on (and waits for it, so the first request is already mocked), shows the mock dev panel, and
 * catches lab errors so the rest of the portal keeps working.
 */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { type ComponentType, type ReactNode, useEffect, useState } from "react";
import { labsCopy } from "@/components/labs/copy";
import LabErrorBoundary from "./components/common/LabErrorBoundary";
import { LabsApiError } from "./api/client";
import { USE_MOCKS } from "./lib/env";

function makeClient() {
  return new QueryClient({
    defaultOptions: {
      queries: {
        staleTime: 10_000,
        refetchOnWindowFocus: false,
        // Contract errors (4xx with a code) are answers, not glitches: do not retry them.
        retry: (count, err) => !(err instanceof LabsApiError && err.status < 500) && count < 2,
      },
    },
  });
}

export default function LabsProviders({ children, backHref }: { children: ReactNode; backHref?: string }) {
  const [client] = useState(makeClient);
  const [ready, setReady] = useState(!USE_MOCKS);
  const [DevPanel, setDevPanel] = useState<ComponentType | null>(null);

  useEffect(() => {
    if (!USE_MOCKS) return;
    let alive = true;
    (async () => {
      // Resolves to the mock layer only in a mocks build; otherwise to an empty stub (next.config.ts).
      const { startLabMocks, MockDevPanel } = await import("@irep/labs-mock-layer");
      await startLabMocks();
      if (alive) {
        setDevPanel(() => MockDevPanel);
        setReady(true);
      }
    })();
    return () => { alive = false; };
  }, []);

  return (
    <QueryClientProvider client={client}>
      <LabErrorBoundary backHref={backHref}>
        {ready ? children : <p lang="en" className="p-6 text-muted">{labsCopy.common.loading}</p>}
      </LabErrorBoundary>
      {DevPanel ? <DevPanel /> : null}
    </QueryClientProvider>
  );
}
