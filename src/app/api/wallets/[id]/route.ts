import { requireAuthenticatedUser } from "@/lib/supabase/auth";
import { jsonErrorNoStore, jsonNoStore } from "@/lib/http/response";
import {
  handleRouteError,
  isUuid,
  isWalletType,
  mapPostgrestError,
  parseRequiredTrimmedText,
  readJsonBody,
} from "@/lib/validation/finance";

export async function PATCH(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const { user, supabase } = await requireAuthenticatedUser();
    const { id } = await context.params;
    if (!isUuid(id)) {
      return jsonErrorNoStore("Invalid wallet id", 400);
    }

    const body = await readJsonBody(request);
    if (!body) return jsonErrorNoStore("Invalid JSON body", 400);

    const updates: {
      name?: string;
      wallet_type?: string;
      is_archived?: boolean;
      is_savings_vault?: boolean;
    } = {};

    if (body.name !== undefined) {
      const nameRes = parseRequiredTrimmedText(body.name, "Wallet name", 60);
      if (!nameRes.ok) return jsonErrorNoStore(nameRes.error, 400);
      updates.name = nameRes.value;
    }

    if (body.wallet_type !== undefined) {
      if (!isWalletType(body.wallet_type)) {
        return jsonErrorNoStore(
          "wallet_type must be BANK, E_WALLET, or CASH",
          400
        );
      }
      updates.wallet_type = body.wallet_type;
    }

    if (body.is_archived !== undefined) {
      if (typeof body.is_archived !== "boolean") {
        return jsonErrorNoStore("is_archived must be a boolean", 400);
      }
      updates.is_archived = body.is_archived;
    }

    if (body.is_savings_vault !== undefined) {
      if (typeof body.is_savings_vault !== "boolean") {
        return jsonErrorNoStore("is_savings_vault must be a boolean", 400);
      }
      updates.is_savings_vault = body.is_savings_vault;
    }

    const setAsDefaultVault = body.set_as_default_vault === true;

    if (Object.keys(updates).length === 0 && !setAsDefaultVault) {
      return jsonErrorNoStore("No valid fields provided to update", 400);
    }

    let wallet;
    if (Object.keys(updates).length > 0) {
      const { data, error } = await supabase
        .from("wallets")
        .update(updates)
        .eq("id", id)
        .eq("user_id", user.id)
        .select("*")
        .maybeSingle();

      if (error) return mapPostgrestError(error);
      if (!data) return jsonErrorNoStore("Wallet not found", 404);
      wallet = data;
    } else {
      const { data, error } = await supabase
        .from("wallets")
        .select("*")
        .eq("id", id)
        .eq("user_id", user.id)
        .maybeSingle();

      if (error) return mapPostgrestError(error);
      if (!data) return jsonErrorNoStore("Wallet not found", 404);
      wallet = data;
    }

    // If archiving or converting a vault back to liquid, clear default_savings_vault_id if it pointed here
    if (wallet.is_archived || !wallet.is_savings_vault) {
      await supabase
        .from("user_settings")
        .update({ default_savings_vault_id: null })
        .eq("user_id", user.id)
        .eq("default_savings_vault_id", wallet.id);
    } else if (setAsDefaultVault) {
      const { error: settingsErr } = await supabase
        .from("user_settings")
        .update({ default_savings_vault_id: wallet.id })
        .eq("user_id", user.id);

      if (settingsErr) return mapPostgrestError(settingsErr);
    }

    return jsonNoStore({ wallet });
  } catch (err) {
    return handleRouteError(err);
  }
}
