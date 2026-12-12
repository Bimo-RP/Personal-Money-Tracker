import { requireAuthenticatedUser } from "@/lib/supabase/auth";
import { jsonErrorNoStore, jsonNoStore } from "@/lib/http/response";
import {
  handleRouteError,
  isNonNegativeIdrInt,
  isPositiveIdrInt,
  isSpendLayer,
  isTransactionType,
  isUuid,
  isValidIsoTimestamp,
  mapPostgrestError,
  parseOptionalTrimmedText,
  readJsonBody,
} from "@/lib/validation/finance";

export async function GET(request: Request) {
  try {
    const { supabase } = await requireAuthenticatedUser();
    const { searchParams } = new URL(request.url);

    const rawLimit = Number.parseInt(searchParams.get("limit") ?? "50", 10);
    const limit = Number.isFinite(rawLimit)
      ? Math.min(200, Math.max(1, rawLimit))
      : 50;

    let query = supabase
      .from("transactions")
      .select("*")
      .order("occurred_at", { ascending: false })
      .limit(limit);

    const typeFilter = searchParams.get("type");
    if (typeFilter) {
      if (!isTransactionType(typeFilter)) {
        return jsonErrorNoStore("Invalid type filter", 400);
      }
      query = query.eq("type", typeFilter);
    }

    const walletId = searchParams.get("wallet_id");
    if (walletId) {
      if (!isUuid(walletId)) {
        return jsonErrorNoStore("Invalid wallet_id filter", 400);
      }
      query = query.or(
        `wallet_id.eq.${walletId},destination_wallet_id.eq.${walletId}`
      );
    }

    const envelopeId = searchParams.get("envelope_id");
    if (envelopeId) {
      if (!isUuid(envelopeId)) {
        return jsonErrorNoStore("Invalid envelope_id filter", 400);
      }
      query = query.eq("envelope_id", envelopeId);
    }

    const { data, error } = await query;
    if (error) return mapPostgrestError(error);

    return jsonNoStore({ transactions: data ?? [] });
  } catch (err) {
    return handleRouteError(err);
  }
}

export async function POST(request: Request) {
  try {
    const { supabase } = await requireAuthenticatedUser();
    const body = await readJsonBody(request);
    if (!body) return jsonErrorNoStore("Invalid JSON body", 400);

    if (!isTransactionType(body.type)) {
      return jsonErrorNoStore(
        "type must be INCOME, EXPENSE, or TRANSFER",
        400
      );
    }

    if (!isUuid(body.wallet_id)) {
      return jsonErrorNoStore("wallet_id must be a valid UUID", 400);
    }

    if (!isPositiveIdrInt(body.amount)) {
      return jsonErrorNoStore(
        "amount must be a positive whole-Rupiah integer",
        400
      );
    }

    const destinationWalletId = body.destination_wallet_id ?? null;
    if (destinationWalletId !== null && !isUuid(destinationWalletId)) {
      return jsonErrorNoStore(
        "destination_wallet_id must be a valid UUID",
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

    const transferFee = body.transfer_fee ?? 0;
    if (!isNonNegativeIdrInt(transferFee)) {
      return jsonErrorNoStore(
        "transfer_fee must be a non-negative whole-Rupiah integer",
        400
      );
    }

    const spendLayer = body.spend_layer ?? null;
    if (spendLayer !== null && !isSpendLayer(spendLayer)) {
      return jsonErrorNoStore(
        "spend_layer must be BASE_NEED or CONVENIENCE_LEAK",
        400
      );
    }

    const categoryId = body.category_id ?? null;
    if (categoryId !== null && !isUuid(categoryId)) {
      return jsonErrorNoStore("category_id must be a valid UUID", 400);
    }

    const envelopeId = body.envelope_id ?? null;
    if (envelopeId !== null && !isUuid(envelopeId)) {
      return jsonErrorNoStore("envelope_id must be a valid UUID", 400);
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

    const affectsDailyMeter =
      body.affects_daily_meter === undefined || body.affects_daily_meter === null
        ? undefined
        : Boolean(body.affects_daily_meter);

    const { data: transaction, error } = await supabase.rpc(
      "create_transaction_atomic",
      {
        p_type: body.type,
        p_wallet_id: body.wallet_id,
        p_amount: body.amount,
        p_destination_wallet_id: destinationWalletId ?? undefined,
        p_fee_amount: feeAmount,
        p_transfer_fee: transferFee,
        p_spend_layer: spendLayer ?? undefined,
        p_category_id: categoryId ?? undefined,
        p_envelope_id: envelopeId ?? undefined,
        p_note: noteRes.value ?? undefined,
        p_occurred_at: occurredAt,
        p_client_mutation_id: clientMutationId ?? undefined,
        p_affects_daily_meter: affectsDailyMeter,
      }
    );

    if (error || !transaction) {
      return error
        ? mapPostgrestError(error)
        : jsonErrorNoStore("Failed to record transaction", 500);
    }

    return jsonNoStore({ transaction }, { status: 201 });
  } catch (err) {
    return handleRouteError(err);
  }
}
