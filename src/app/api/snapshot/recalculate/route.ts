import { requireAuthenticatedUser } from "@/lib/supabase/auth";
import { jsonErrorNoStore, jsonNoStore } from "@/lib/http/response";
import { handleRouteError, mapPostgrestError } from "@/lib/validation/finance";

export async function POST() {
  try {
    const { supabase } = await requireAuthenticatedUser();

    const { data: snapshot, error } = await supabase.rpc(
      "ensure_daily_snapshot",
      { p_force_recalculate: true }
    );

    if (error || !snapshot) {
      return error
        ? mapPostgrestError(error)
        : jsonErrorNoStore("Failed to recalculate daily snapshot", 500);
    }

    return jsonNoStore({ snapshot });
  } catch (err) {
    return handleRouteError(err);
  }
}
