import { requireAuthenticatedUser } from "@/lib/supabase/auth";
import { jsonErrorNoStore, jsonNoStore } from "@/lib/http/response";
import { aggregateMonthlyCalendar } from "@/lib/finance/analytics";
import {
  getWibDateTimeParts,
  getWibMonthBounds,
  isMonthKey,
} from "@/lib/finance/timezone";
import { handleRouteError, mapPostgrestError } from "@/lib/validation/finance";

export async function GET(request: Request) {
  try {
    const { supabase } = await requireAuthenticatedUser();
    const { searchParams } = new URL(request.url);

    const nowWib = getWibDateTimeParts();
    const rawMonth = searchParams.get("month") ?? nowWib.monthKey;
    if (!isMonthKey(rawMonth)) {
      return jsonErrorNoStore("month must be a valid YYYY-MM string", 400);
    }

    const excludeVaultOnly =
      searchParams.get("exclude_vault_only") === "true" ||
      searchParams.get("exclude_vault_only") === "1";

    const bounds = getWibMonthBounds(rawMonth);

    const [walletsRes, txRes] = await Promise.all([
      supabase.from("wallets").select("id, is_savings_vault"),
      supabase
        .from("transactions")
        .select("*")
        .gte("occurred_at", bounds.monthStartIso)
        .lt("occurred_at", bounds.monthEndExclusiveIso)
        .order("occurred_at", { ascending: false }),
    ]);

    if (walletsRes.error) return mapPostgrestError(walletsRes.error);
    if (txRes.error) return mapPostgrestError(txRes.error);

    const vaultWalletIds = new Set(
      (walletsRes.data ?? [])
        .filter((w) => w.is_savings_vault)
        .map((w) => w.id)
    );

    const payload = aggregateMonthlyCalendar(rawMonth, txRes.data ?? [], {
      todayWib: nowWib.dateStr,
      excludeVaultOnly,
      vaultWalletIds,
    });

    return jsonNoStore(payload);
  } catch (err) {
    return handleRouteError(err);
  }
}
