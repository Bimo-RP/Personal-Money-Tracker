"use client";

import { Suspense } from "react";
import { useBootstrap } from "@/lib/hooks/useBootstrap";
import { QuickCaptureClient } from "@/components/capture/QuickCaptureClient";
import { OverviewClient } from "@/components/overview/OverviewClient";

/**
 * Dual-Viewport `/` entry:
 * - Mobile (<768px): Under-5s Smartphone Quick-Capture (zero Savings Vault exposure)
 * - Laptop (>=768px): Dashboard / Overview entry
 * Shares one single /api/bootstrap fetch cleanly without hydration mismatches.
 */
export function DualViewportHome() {
  const bootstrap = useBootstrap();

  return (
    <>
      <div className="md:hidden">
        <Suspense fallback={null}>
          <QuickCaptureClient bootstrap={bootstrap} />
        </Suspense>
      </div>
      <div className="hidden md:block">
        <OverviewClient bootstrap={bootstrap} />
      </div>
    </>
  );
}
