import { requireAuthenticatedUser } from "@/lib/supabase/auth";
import { jsonErrorNoStore, jsonNoStore } from "@/lib/http/response";
import {
  handleRouteError,
  isSafeInteger,
  isWalletType,
  mapPostgrestError,
  parseRequiredTrimmedText,
  readJsonBody,
} from "@/lib/validation/finance";

export async function GET() {
  try {
    const { supabase } = await requireAuthenticatedUser();
    const { data, error } = await supabase
      .from("wallets")
      .select("*")
      .order("is_archived", { ascending: true })
      .order("sort_order", { ascending: true })
      .order("created_at", { ascending: true });

    if (error) return mapPostgrestError(error);
    return jsonNoStore({ wallets: data ?? [] });
  } catch (err) {
    return handleRouteError(err);
  }
}

export async function POST(request: Request) {
  try {
    const { user, supabase } = await requireAuthenticatedUser();
    const body = await readJsonBody(request);
    if (!body) return jsonErrorNoStore("Invalid JSON body", 400);

    const nameRes = parseRequiredTrimmedText(body.name, "Wallet name", 60);
    if (!nameRes.ok) return jsonErrorNoStore(nameRes.error, 400);

    if (!isWalletType(body.wallet_type)) {
      return jsonErrorNoStore(
        "wallet_type must be BANK, E_WALLET, or CASH",
        400
      );
    }

    const initialBalance = body.initial_balance ?? 0;
    if (!isSafeInteger(initialBalance)) {
      return jsonErrorNoStore(
        "initial_balance must be a whole-Rupiah safe integer",
        400
      );
    }

    const isSavingsVault = Boolean(body.is_savings_vault);
    const setAsDefaultVault = Boolean(body.set_as_default_vault);

    // Ensure user_settings exists before optionally linking default vault
    const { error: bootErr } = await supabase.rpc("ensure_user_bootstrap");
    if (bootErr) return mapPostgrestError(bootErr);

    const { data: wallet, error } = await supabase
      .from("wallets")
      .insert({
        user_id: user.id,
        name: nameRes.value,
        wallet_type: body.wallet_type,
        current_balance: initialBalance,
        is_savings_vault: isSavingsVault,
      })
      .select("*")
      .single();

    if (error || !wallet) {
      return error
        ? mapPostgrestError(error)
        : jsonErrorNoStore("Failed to create wallet", 500);
    }

    if (isSavingsVault && setAsDefaultVault) {
      const { error: settingsErr } = await supabase
        .from("user_settings")
        .update({ default_savings_vault_id: wallet.id })
        .eq("user_id", user.id);

      if (settingsErr) return mapPostgrestError(settingsErr);
    }

    return jsonNoStore({ wallet }, { status: 201 });
  } catch (err) {
    return handleRouteError(err);
  }
}
