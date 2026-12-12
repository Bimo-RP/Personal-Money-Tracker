import { requireAuthenticatedUser } from "@/lib/supabase/auth";
import { jsonErrorNoStore, jsonNoStore } from "@/lib/http/response";
import {
  handleRouteError,
  isNonNegativeIdrInt,
  isUuid,
  isValidIsoTimestamp,
  mapPostgrestError,
  readJsonBody,
} from "@/lib/validation/finance";

export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const { supabase } = await requireAuthenticatedUser();
    const { id: sweepId } = await context.params;
    if (!isUuid(sweepId)) {
      return jsonErrorNoStore("Invalid sweep id", 400);
    }

    const body = await readJsonBody(request);
    if (!body) return jsonErrorNoStore("Invalid JSON body", 400);

    if (!isUuid(body.source_wallet_id)) {
      return jsonErrorNoStore("source_wallet_id must be a valid UUID", 400);
    }
    if (!isUuid(body.vault_wallet_id)) {
      return jsonErrorNoStore("vault_wallet_id must be a valid UUID", 400);
    }

    const transferFee = body.transfer_fee ?? 0;
    if (!isNonNegativeIdrInt(transferFee)) {
      return jsonErrorNoStore(
        "transfer_fee must be a non-negative whole-Rupiah integer",
        400
      );
    }

    const clientMutationId = body.client_mutation_id ?? null;
    if (clientMutationId !== null && !isUuid(clientMutationId)) {
      return jsonErrorNoStore("client_mutation_id must be a valid UUID", 400);
    }

    const occurredAt = body.occurred_at ?? undefined;
    if (occurredAt !== undefined && !isValidIsoTimestamp(occurredAt)) {
      return jsonErrorNoStore("occurred_at must be a valid ISO timestamp", 400);
    }

    const { data: sweep, error } = await supabase.rpc(
      "confirm_savings_sweep_atomic",
      {
        p_sweep_id: sweepId,
        p_source_wallet_id: body.source_wallet_id,
        p_vault_wallet_id: body.vault_wallet_id,
        p_transfer_fee: transferFee,
        p_occurred_at: occurredAt,
        p_client_mutation_id: clientMutationId ?? undefined,
      }
    );

    if (error || !sweep) {
      return error
        ? mapPostgrestError(error)
        : jsonErrorNoStore("Failed to confirm savings sweep transfer", 500);
    }

    return jsonNoStore({ sweep });
  } catch (err) {
    return handleRouteError(err);
  }
}
