import { requireAuthenticatedUser } from "@/lib/supabase/auth";
import { jsonErrorNoStore, jsonNoStore } from "@/lib/http/response";
import {
  handleRouteError,
  isNonNegativeIdrInt,
  isPositiveIdrInt,
  isSpendLayer,
  isUuid,
  mapPostgrestError,
  parseRequiredTrimmedText,
  readJsonBody,
} from "@/lib/validation/finance";

export async function GET() {
  try {
    const { supabase } = await requireAuthenticatedUser();
    const { data, error } = await supabase
      .from("quick_presets")
      .select("*")
      .order("sort_order", { ascending: true })
      .order("created_at", { ascending: true });

    if (error) return mapPostgrestError(error);
    return jsonNoStore({ presets: data ?? [] });
  } catch (err) {
    return handleRouteError(err);
  }
}

export async function POST(request: Request) {
  try {
    const { user, supabase } = await requireAuthenticatedUser();
    const body = await readJsonBody(request);
    if (!body) return jsonErrorNoStore("Invalid JSON body", 400);

    const labelRes = parseRequiredTrimmedText(body.label, "Preset label", 40);
    if (!labelRes.ok) return jsonErrorNoStore(labelRes.error, 400);

    if (!isPositiveIdrInt(body.amount)) {
      return jsonErrorNoStore(
        "amount must be a positive whole-Rupiah integer",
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

    if (!isSpendLayer(body.spend_layer)) {
      return jsonErrorNoStore(
        "spend_layer must be BASE_NEED or CONVENIENCE_LEAK",
        400
      );
    }

    const walletId = body.wallet_id ?? null;
    if (walletId !== null) {
      if (!isUuid(walletId)) {
        return jsonErrorNoStore("wallet_id must be a valid UUID", 400);
      }
      const { data: wallet } = await supabase
        .from("wallets")
        .select("id, is_savings_vault, is_archived")
        .eq("id", walletId)
        .eq("user_id", user.id)
        .maybeSingle();

      if (!wallet || wallet.is_archived || wallet.is_savings_vault) {
        return jsonErrorNoStore(
          "Preset wallet must be an active liquid wallet (never a Savings Vault)",
          400
        );
      }
    }

    const categoryId = body.category_id ?? null;
    if (categoryId !== null) {
      if (!isUuid(categoryId)) {
        return jsonErrorNoStore("category_id must be a valid UUID", 400);
      }
      const { data: cat } = await supabase
        .from("categories")
        .select("id")
        .eq("id", categoryId)
        .eq("user_id", user.id)
        .maybeSingle();
      if (!cat) return jsonErrorNoStore("Category not found", 403);
    }

    const envelopeId = body.envelope_id ?? null;
    if (envelopeId !== null) {
      if (!isUuid(envelopeId)) {
        return jsonErrorNoStore("envelope_id must be a valid UUID", 400);
      }
      const { data: env } = await supabase
        .from("envelopes")
        .select("id")
        .eq("id", envelopeId)
        .eq("user_id", user.id)
        .eq("is_active", true)
        .maybeSingle();
      if (!env) return jsonErrorNoStore("Envelope not found or inactive", 403);
    }

    const { data: preset, error } = await supabase
      .from("quick_presets")
      .insert({
        user_id: user.id,
        label: labelRes.value,
        amount: body.amount,
        fee_amount: feeAmount,
        spend_layer: body.spend_layer,
        wallet_id: walletId,
        category_id: categoryId,
        envelope_id: envelopeId,
      })
      .select("*")
      .single();

    if (error || !preset) {
      return error
        ? mapPostgrestError(error)
        : jsonErrorNoStore("Failed to create preset", 500);
    }

    return jsonNoStore({ preset }, { status: 201 });
  } catch (err) {
    return handleRouteError(err);
  }
}

export async function DELETE(request: Request) {
  try {
    const { user, supabase } = await requireAuthenticatedUser();
    const { searchParams } = new URL(request.url);
    let id: unknown = searchParams.get("id");

    if (!id) {
      const body = await readJsonBody(request);
      id = body?.id;
    }

    if (!isUuid(id)) {
      return jsonErrorNoStore("Valid preset id UUID is required", 400);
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
