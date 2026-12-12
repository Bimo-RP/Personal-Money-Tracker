import { Suspense, type ReactNode } from "react";
import { redirect } from "next/navigation";
import { getAuthenticatedUser } from "@/lib/supabase/auth";
import { AppShell } from "@/components/shell/AppShell";

async function AuthenticatedShellGuard({ children }: { children: ReactNode }) {
  const { user } = await getAuthenticatedUser();

  if (!user) {
    redirect("/login");
  }

  return (
    <AppShell userId={user.id} email={user.email ?? null}>
      {children}
    </AppShell>
  );
}

export default function AuthenticatedAppLayout({
  children,
}: {
  children: ReactNode;
}) {
  return (
    <Suspense
      fallback={
        <div className="flex min-h-dvh items-center justify-center bg-zinc-50 px-4 text-sm text-zinc-500 dark:bg-zinc-950">
          Verifying authenticated session...
        </div>
      }
    >
      <AuthenticatedShellGuard>{children}</AuthenticatedShellGuard>
    </Suspense>
  );
}
