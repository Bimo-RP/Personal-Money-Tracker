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
    const { id: envelopeId } = await context.params;
    if (!isUuid(envelopeId)) {
      return jsonErrorNoStore("Invalid envelope id", 400);
    }

    // Verify ownership cleanly under RLS
    const { data: existing, error: fetchError } = await supabase
      .from("envelopes")
      .select("id, name, is_active")
      .eq("id", envelopeId)
      .eq("user_id", user.id)
      .maybeSingle();

    if (fetchError) return mapPostgrestError(fetchError);
    if (!existing) {
      return jsonErrorNoStore("Envelope not found", 404);
    }

    // Check if any historical transactions or savings sweeps reference this envelope
    const [txCountRes, sweepCountRes] = await Promise.all([
      supabase
        .from("transactions")
        .select("id", { count: "exact", head: true })
        .eq("user_id", user.id)
        .eq("envelope_id", envelopeId),
      supabase
        .from("savings_sweeps")
        .select("id", { count: "exact", head: true })
        .eq("user_id", user.id)
        .eq("envelope_id", envelopeId),
    ]);

    if (txCountRes.error) return mapPostgrestError(txCountRes.error);
    if (sweepCountRes.error) return mapPostgrestError(sweepCountRes.error);

    const linkedCount = (txCountRes.count ?? 0) + (sweepCountRes.count ?? 0);

    if (linkedCount === 0) {
      const { error: deleteError } = await supabase
        .from("envelopes")
        .delete()
        .eq("id", envelopeId)
        .eq("user_id", user.id);

      if (deleteError) return mapPostgrestError(deleteError);

      return jsonNoStore({
        deleted: true,
        mode: "hard_deleted" as const,
        id: envelopeId,
      });
    }

    // Soft-archive when linked records exist so /activity and analytics stay intact
    const [archiveRes, detachPresetsRes] = await Promise.all([
      supabase
        .from("envelopes")
        .update({ is_active: false })
        .eq("id", envelopeId)
        .eq("user_id", user.id)
        .select("*")
        .single(),
      supabase
        .from("quick_presets")
        .update({ envelope_id: null })
        .eq("user_id", user.id)
        .eq("envelope_id", envelopeId),
    ]);

    if (archiveRes.error) return mapPostgrestError(archiveRes.error);
    if (detachPresetsRes.error) return mapPostgrestError(detachPresetsRes.error);

    return jsonNoStore({
      deleted: true,
      mode: "archived" as const,
      id: envelopeId,
      envelope: archiveRes.data,
    });
  } catch (err) {
    return handleRouteError(err);
  }
}
