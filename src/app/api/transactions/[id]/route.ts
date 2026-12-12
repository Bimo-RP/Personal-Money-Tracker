import { requireAuthenticatedUser } from "@/lib/supabase/auth";
import { jsonErrorNoStore, jsonNoStore } from "@/lib/http/response";
import {
  handleRouteError,
  isUuid,
  mapPostgrestError,
} from "@/lib/validation/finance";

export async function DELETE(
  _request: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const { supabase } = await requireAuthenticatedUser();
    const { id } = await context.params;
    if (!isUuid(id)) {
      return jsonErrorNoStore("Invalid transaction id", 400);
    }

    const { data, error } = await supabase.rpc("delete_transaction_atomic", {
      p_transaction_id: id,
    });

    if (error) return mapPostgrestError(error);
    return jsonNoStore({ deleted: Boolean(data), id });
  } catch (err) {
    return handleRouteError(err);
  }
}
