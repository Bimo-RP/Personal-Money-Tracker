import type { User } from "@supabase/supabase-js";
import { createClient } from "./server";

export class UnauthorizedError extends Error {
  constructor(message = "Authentication required") {
    super(message);
    this.name = "UnauthorizedError";
  }
}

/**
 * Returns the verified authenticated Supabase user or null.
 * Uses supabase.auth.getUser() (server-verified against Supabase Auth) — NEVER getSession().
 */
export async function getAuthenticatedUser(): Promise<{
  user: User | null;
  supabase: Awaited<ReturnType<typeof createClient>>;
}> {
  const supabase = await createClient();
  const {
    data: { user },
    error,
  } = await supabase.auth.getUser();

  if (error || !user) {
    return { user: null, supabase };
  }

  return { user, supabase };
}

/**
 * Requires a verified server-side Supabase user; throws UnauthorizedError if missing.
 * Route Handlers MUST derive user.id strictly from this helper and NEVER trust request payloads.
 */
export async function requireAuthenticatedUser(): Promise<{
  user: User;
  supabase: Awaited<ReturnType<typeof createClient>>;
}> {
  const { user, supabase } = await getAuthenticatedUser();
  if (!user) {
    throw new UnauthorizedError();
  }
  return { user, supabase };
}
