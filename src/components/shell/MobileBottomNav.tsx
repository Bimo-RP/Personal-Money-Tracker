"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { CalendarCheck2, History, Wallet, Zap } from "lucide-react";

const MOBILE_TABS = [
  { href: "/", label: "Capture", icon: Zap },
  { href: "/wallets", label: "Wallets", icon: Wallet },
  { href: "/plan", label: "Plan", icon: CalendarCheck2 },
  { href: "/activity", label: "Activity", icon: History },
] as const;

export function MobileBottomNav() {
  const pathname = usePathname();

  return (
    <nav
      aria-label="Mobile navigation"
      className="fixed inset-x-0 bottom-0 z-40 border-t border-zinc-200/70 bg-white/90 backdrop-blur-md md:hidden dark:border-zinc-800/70 dark:bg-[#09090b]/90"
    >
      <div className="mx-auto grid h-14 max-w-md grid-cols-4">
        {MOBILE_TABS.map(({ href, label, icon: Icon }) => {
          const active =
            href === "/"
              ? pathname === "/" || pathname === "/capture"
              : pathname === href || pathname.startsWith(`${href}/`);

          return (
            <Link
              key={href}
              href={href}
              className={`flex flex-col items-center justify-center gap-1 text-[11px] font-medium transition-colors duration-150 ${
                active
                  ? "text-zinc-950 dark:text-zinc-50"
                  : "text-zinc-400 hover:text-zinc-700 dark:text-zinc-500 dark:hover:text-zinc-200"
              }`}
            >
              <Icon
                className={`h-[18px] w-[18px] transition-transform duration-150 ${
                  active ? "scale-105 stroke-[2.25]" : "stroke-[1.75]"
                }`}
                aria-hidden="true"
              />
              <span className={active ? "font-semibold" : "font-normal"}>
                {label}
              </span>
            </Link>
          );
        })}
      </div>
    </nav>
  );
}
