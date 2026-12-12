import { Suspense } from "react";
import { LoginForm } from "./LoginForm";

export default function LoginPage() {
  return (
    <main className="flex min-h-dvh items-center justify-center bg-zinc-50 px-4 py-10 dark:bg-black">
      <Suspense
        fallback={
          <div className="w-full max-w-sm rounded-2xl border border-zinc-200 bg-white p-6 text-sm text-zinc-500 dark:border-zinc-800 dark:bg-zinc-950">
            Loading sign-in...
          </div>
        }
      >
        <LoginForm />
      </Suspense>
    </main>
  );
}
