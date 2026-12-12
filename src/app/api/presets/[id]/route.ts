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
    const { user, supabase } = await requireAuthenticatedUser();
    const { id } = await context.params;
    if (!isUuid(id)) {
      return jsonErrorNoStore("Invalid preset id", 400);
    }

    const { data, error } = await supabase
      .from("quick_presets")
      .delete()
      .eq("id", id)
      .eq("user_id", user.id)
      .select("id")
      .maybeSingle();

    if (error) return mapPostgrestError(error);
    if (!data) return jsonErrorNoStore("Preset not found", 404);

    return jsonNoStore({ deleted: true, id: data.id });
  } catch (err) {
    return handleRouteError(err);
  }
}
