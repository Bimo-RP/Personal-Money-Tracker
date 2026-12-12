import { requireAuthenticatedUser } from "@/lib/supabase/auth";
import { jsonErrorNoStore, jsonNoStore } from "@/lib/http/response";
import {
  handleRouteError,
  isSafeInteger,
  isUuid,
  isValidIsoTimestamp,
  mapPostgrestError,
  parseOptionalTrimmedText,
  readJsonBody,
} from "@/lib/validation/finance";

export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const { supabase } = await requireAuthenticatedUser();
    const { id: walletId } = await context.params;
    if (!isUuid(walletId)) {
      return jsonErrorNoStore("Invalid wallet id", 400);
    }

    const body = await readJsonBody(request);
    if (!body) return jsonErrorNoStore("Invalid JSON body", 400);

    if (!isSafeInteger(body.actual_balance)) {
      return jsonErrorNoStore(
        "actual_balance must be a whole-Rupiah safe integer",
        400
      );
    }

    const affectsDailyMeter =
      body.affects_daily_meter === undefined
        ? false
        : Boolean(body.affects_daily_meter);

    const envelopeId = body.envelope_id ?? null;
    if (envelopeId !== null && !isUuid(envelopeId)) {
      return jsonErrorNoStore("envelope_id must be a valid UUID or null", 400);
    }

    const clientMutationId = body.client_mutation_id ?? null;
    if (clientMutationId !== null && !isUuid(clientMutationId)) {
      return jsonErrorNoStore("client_mutation_id must be a valid UUID", 400);
    }

    const occurredAt = body.occurred_at ?? undefined;
    if (occurredAt !== undefined && !isValidIsoTimestamp(occurredAt)) {
      return jsonErrorNoStore("occurred_at must be a valid ISO timestamp", 400);
    }

    const noteRes = parseOptionalTrimmedText(body.note, 240);
    if (!noteRes.ok) return jsonErrorNoStore(noteRes.error, 400);

    const { data: transaction, error } = await supabase.rpc(
      "reconcile_wallet_atomic",
      {
        p_wallet_id: walletId,
        p_actual_balance: body.actual_balance,
        p_affects_daily_meter: affectsDailyMeter,
        p_envelope_id: envelopeId ?? undefined,
        p_note: noteRes.value ?? undefined,
        p_occurred_at: occurredAt,
        p_client_mutation_id: clientMutationId ?? undefined,
      }
    );

    if (error) return mapPostgrestError(error);

    return jsonNoStore({
      adjusted: Boolean(transaction && transaction.id),
      transaction: transaction && transaction.id ? transaction : null,
    });
  } catch (err) {
    return handleRouteError(err);
  }
}
