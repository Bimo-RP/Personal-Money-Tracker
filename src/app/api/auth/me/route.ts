import {
  requireAuthenticatedUser,
  UnauthorizedError,
} from "@/lib/supabase/auth";
import { jsonErrorNoStore, jsonNoStore } from "@/lib/http/response";

export async function GET() {
  try {
    const { user, supabase } = await requireAuthenticatedUser();

    const { data: settings, error } = await supabase.rpc(
      "ensure_user_bootstrap"
    );

    if (error) {
      return jsonErrorNoStore("Failed to initialize user settings", 500);
    }

    return jsonNoStore({
      user: {
        id: user.id,
        email: user.email ?? null,
      },
      settings,
    });
  } catch (err) {
    if (err instanceof UnauthorizedError) {
      return jsonErrorNoStore("Authentication required", 401);
    }
    return jsonErrorNoStore("Unexpected authentication error", 500);
  }
}
