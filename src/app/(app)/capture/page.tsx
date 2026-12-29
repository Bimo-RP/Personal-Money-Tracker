import { Suspense } from "react";
import { QuickCaptureClient } from "@/components/capture/QuickCaptureClient";

export default function CapturePage() {
  return (
    <div className="mx-auto w-full max-w-md md:py-4">
      <Suspense
        fallback={
          <div className="mx-auto flex w-full max-w-md flex-col gap-4 py-4">
            <div className="mx-auto h-8 w-44 animate-pulse rounded-full bg-zinc-200/70 dark:bg-zinc-800/70" />
            <div className="h-24 animate-pulse rounded-2xl bg-zinc-200/60 dark:bg-zinc-900/70" />
          </div>
        }
      >
        <QuickCaptureClient />
      </Suspense>
    </div>
  );
}
