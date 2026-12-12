"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  CalendarCheck2,
  History,
  Landmark,
  LayoutDashboard,
  Settings,
  Wallet,
  Zap,
} from "lucide-react";
import { SignOutButton } from "@/components/auth/SignOutButton";
import { SyncStatusPill } from "./SyncStatusPill";

const SIDEBAR_ITEMS = [
  { href: "/", label: "Dashboard", icon: LayoutDashboard },
  { href: "/capture", label: "Capture", icon: Zap },
  { href: "/activity", label: "Activity", icon: History },
  { href: "/plan", label: "Bills & Envelopes", icon: CalendarCheck2 },
  { href: "/wallets", label: "Wallets", icon: Wallet },
  { href: "/net-worth", label: "Net Worth", icon: Landmark },
  { href: "/settings", label: "Settings", icon: Settings },
] as const;

interface DesktopSidebarProps {
  userId: string;
  email: string | null;
}

export function DesktopSidebar({ userId, email }: DesktopSidebarProps) {
  const pathname = usePathname();

  return (
    <aside className="hidden md:sticky md:top-0 md:flex md:h-dvh md:w-60 md:shrink-0 md:flex-col md:border-r md:border-zinc-200/70 md:bg-white dark:md:border-zinc-800/60 dark:md:bg-[#0e0e11]">
      <div className="px-5 pt-6 pb-5">
        <p className="text-[15px] font-semibold tracking-tight text-zinc-950 dark:text-zinc-50">
          Money Tracker
        </p>
        <p className="mt-0.5 text-[11px] text-zinc-400 dark:text-zinc-500">
          WIB · IDR
        </p>
      </div>

      <nav aria-label="Desktop navigation" className="flex-1 space-y-0.5 px-3">
        {SIDEBAR_ITEMS.map(({ href, label, icon: Icon }) => {
          const active =
            href === "/"
              ? pathname === "/"
              : pathname === href || pathname.startsWith(`${href}/`);
          return (
            <Link
              key={href}
              href={href}
              className={`flex items-center gap-2.5 rounded-xl px-3 py-2 text-[13px] transition-colors duration-150 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-zinc-400/50 ${
                active
                  ? "bg-zinc-100 font-semibold text-zinc-950 dark:bg-zinc-800/80 dark:text-zinc-50"
                  : "font-medium text-zinc-500 hover:bg-zinc-100/60 hover:text-zinc-900 dark:text-zinc-400 dark:hover:bg-zinc-800/40 dark:hover:text-zinc-100"
              }`}
            >
              <Icon
                className={`h-4 w-4 shrink-0 ${
                  active ? "text-zinc-950 dark:text-zinc-50" : "opacity-75"
                }`}
                aria-hidden="true"
              />
              <span>{label}</span>
            </Link>
          );
        })}
      </nav>

      <div className="space-y-3 border-t border-zinc-200/60 p-4 dark:border-zinc-800/60">
        <div className="empty:hidden">
          <SyncStatusPill />
        </div>
        <p
          className="truncate px-1 text-[11px] text-zinc-400 dark:text-zinc-500"
          title={email ?? ""}
        >
          {email}
        </p>
        <div className="w-full [&>button]:w-full">
          <SignOutButton userId={userId} />
        </div>
      </div>
    </aside>
  );
}
