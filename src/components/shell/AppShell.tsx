"use client";

import Link from "next/link";
import type { ReactNode } from "react";
import { Settings } from "lucide-react";
import { OfflineProvider } from "@/components/offline/OfflineProvider";
import { PwaRegistrar } from "@/components/pwa/PwaRegistrar";
import { DesktopSidebar } from "./DesktopSidebar";
import { MobileBottomNav } from "./MobileBottomNav";
import { SyncStatusPill } from "./SyncStatusPill";

interface AppShellProps {
  userId: string;
  email: string | null;
  children: ReactNode;
}

export function AppShell({ userId, email, children }: AppShellProps) {
  return (
    <OfflineProvider userId={userId}>
      <PwaRegistrar />
      <div className="flex min-h-dvh w-full overflow-x-clip bg-[#f7f8fa] text-zinc-950 dark:bg-[#09090b] dark:text-zinc-50">
        <DesktopSidebar userId={userId} email={email} />

        <div className="flex min-w-0 flex-1 flex-col">
          {/* Ultra-clean Mobile Top Bar (<768px only, 48px exact height) */}
          <header className="sticky top-0 z-30 flex h-12 shrink-0 items-center justify-between bg-[#f7f8fa]/90 px-4 backdrop-blur-md md:hidden dark:bg-[#09090b]/90">
            <Link
              href="/"
              className="text-sm font-semibold tracking-tight text-zinc-900 dark:text-zinc-100"
            >
              Money Tracker
            </Link>
            <div className="flex items-center gap-1.5">
              <SyncStatusPill />
              <Link
                href="/settings"
                aria-label="Settings"
                className="flex h-8 w-8 items-center justify-center rounded-full text-zinc-500 transition-colors duration-150 hover:bg-zinc-200/60 hover:text-zinc-900 dark:text-zinc-400 dark:hover:bg-zinc-800 dark:hover:text-zinc-100"
              >
                <Settings className="h-[18px] w-[18px]" />
              </Link>
            </div>
          </header>

          <main className="mx-auto flex w-full max-w-4xl flex-1 flex-col px-4 pt-1 pb-16 sm:px-6 md:px-10 md:py-10">
            {children}
          </main>
        </div>

        <MobileBottomNav />
      </div>
    </OfflineProvider>
  );
}
