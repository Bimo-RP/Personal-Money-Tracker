import { Suspense } from "react";
import { WalletsClient } from "@/components/wallets/WalletsClient";

export default function WalletsPage() {
  return (
    <Suspense
      fallback={
        <div className="space-y-5 pt-2">
          <div className="h-24 animate-pulse rounded-3xl bg-zinc-200/60 dark:bg-zinc-900/70" />
          <div className="h-48 animate-pulse rounded-3xl bg-zinc-200/50 dark:bg-zinc-900/60" />
        </div>
      }
    >
      <WalletsClient />
    </Suspense>
  );
}
