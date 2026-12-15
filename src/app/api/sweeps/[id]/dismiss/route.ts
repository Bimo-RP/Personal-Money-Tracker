import { requireAuthenticatedUser } from "@/lib/supabase/auth";
import { jsonErrorNoStore, jsonNoStore } from "@/lib/http/response";
import {
  handleRouteError,
  isUuid,
  mapPostgrestError,
} from "@/lib/validation/finance";

export async function POST(
  _request: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const { supabase } = await requireAuthenticatedUser();
    const { id: sweepId } = await context.params;
    if (!isUuid(sweepId)) {
      return jsonErrorNoStore("Invalid sweep id", 400);
    }

    const { data: sweep, error } = await supabase.rpc(
      "dismiss_savings_sweep_atomic",
      {
        p_sweep_id: sweepId,
      }
    );

    if (error || !sweep) {
      return error
        ? mapPostgrestError(error)
        : jsonErrorNoStore("Failed to dismiss savings sweep", 500);
    }

    return jsonNoStore({ sweep });
  } catch (err) {
    return handleRouteError(err);
  }
}
