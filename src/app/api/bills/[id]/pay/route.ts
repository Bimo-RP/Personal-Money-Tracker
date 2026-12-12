import { requireAuthenticatedUser } from "@/lib/supabase/auth";
import { jsonErrorNoStore, jsonNoStore } from "@/lib/http/response";
import {
  handleRouteError,
  isNonNegativeIdrInt,
  isPositiveIdrInt,
  isSweepMode,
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
    const { id: billInstanceId } = await context.params;
    if (!isUuid(billInstanceId)) {
      return jsonErrorNoStore("Invalid bill_instance_id", 400);
    }

    const body = await readJsonBody(request);
    if (!body) return jsonErrorNoStore("Invalid JSON body", 400);

    if (!isUuid(body.wallet_id)) {
      return jsonErrorNoStore("wallet_id must be a valid UUID", 400);
    }

    if (!isPositiveIdrInt(body.actual_paid)) {
      return jsonErrorNoStore(
        "actual_paid must be a positive whole-Rupiah integer",
        400
      );
    }

    const feeAmount = body.fee_amount ?? 0;
    if (!isNonNegativeIdrInt(feeAmount)) {
      return jsonErrorNoStore(
        "fee_amount must be a non-negative whole-Rupiah integer",
        400
      );
    }

    const categoryId = body.category_id ?? null;
    if (categoryId !== null && !isUuid(categoryId)) {
      return jsonErrorNoStore("category_id must be a valid UUID", 400);
    }

    const sweepMode = body.sweep_mode ?? null;
    if (sweepMode !== null && !isSweepMode(sweepMode)) {
      return jsonErrorNoStore(
        "sweep_mode must be RINGFENCE or INSTANT_VAULT",
        400
      );
    }

    const vaultWalletId = body.vault_wallet_id ?? null;
    if (vaultWalletId !== null && !isUuid(vaultWalletId)) {
      return jsonErrorNoStore("vault_wallet_id must be a valid UUID", 400);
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

    const { data: billInstance, error } = await supabase.rpc(
      "pay_recurring_bill_atomic",
      {
        p_bill_instance_id: billInstanceId,
        p_wallet_id: body.wallet_id,
        p_actual_paid: body.actual_paid,
        p_fee_amount: feeAmount,
        p_category_id: categoryId ?? undefined,
        p_sweep_mode: sweepMode ?? undefined,
        p_vault_wallet_id: vaultWalletId ?? undefined,
        p_note: noteRes.value ?? undefined,
        p_occurred_at: occurredAt,
        p_client_mutation_id: clientMutationId ?? undefined,
      }
    );

    if (error || !billInstance) {
      return error
        ? mapPostgrestError(error)
        : jsonErrorNoStore("Failed to pay recurring bill", 500);
    }

    // Fetch created savings sweep (if variance > 0) for instant UI confirmation
    const { data: sweep } = await supabase
      .from("savings_sweeps")
      .select("*")
      .eq("bill_instance_id", billInstanceId)
      .maybeSingle();

    return jsonNoStore({ billInstance, sweep: sweep ?? null });
  } catch (err) {
    return handleRouteError(err);
  }
}
