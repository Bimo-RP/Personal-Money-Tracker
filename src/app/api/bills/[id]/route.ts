import { requireAuthenticatedUser } from "@/lib/supabase/auth";
import { jsonErrorNoStore, jsonNoStore } from "@/lib/http/response";
import {
  handleRouteError,
  isPositiveIdrInt,
  isSafeInteger,
  isUuid,
  isValidIsoDate,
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
      return jsonErrorNoStore("Invalid recurring bill id", 400);
    }

    const body = await readJsonBody(request);
    if (!body) return jsonErrorNoStore("Invalid JSON body", 400);

    const updates: {
      name?: string;
      ceiling_amount?: number;
      billing_day?: number;
      start_date?: string;
      end_date?: string | null;
      is_variable?: boolean;
      is_auto_debit?: boolean;
      is_active?: boolean;
    } = {};

    if (body.name !== undefined) {
      const nameRes = parseRequiredTrimmedText(body.name, "Bill name", 80);
      if (!nameRes.ok) return jsonErrorNoStore(nameRes.error, 400);
      updates.name = nameRes.value;
    }
    if (body.ceiling_amount !== undefined) {
      if (!isPositiveIdrInt(body.ceiling_amount)) {
        return jsonErrorNoStore(
          "ceiling_amount must be a positive whole-Rupiah integer",
          400
        );
      }
      updates.ceiling_amount = body.ceiling_amount;
    }
    if (body.billing_day !== undefined) {
      if (
        !isSafeInteger(body.billing_day) ||
        body.billing_day < 1 ||
        body.billing_day > 31
      ) {
        return jsonErrorNoStore("billing_day must be 1–31", 400);
      }
      updates.billing_day = body.billing_day;
    }
    if (body.start_date !== undefined) {
      if (!isValidIsoDate(body.start_date)) {
        return jsonErrorNoStore("start_date must be YYYY-MM-DD", 400);
      }
      updates.start_date = body.start_date;
    }
    if (body.end_date !== undefined) {
      if (body.end_date !== null && !isValidIsoDate(body.end_date)) {
        return jsonErrorNoStore("end_date must be YYYY-MM-DD or null", 400);
      }
      updates.end_date = body.end_date;
    }
    if (body.is_variable !== undefined) {
      if (typeof body.is_variable !== "boolean") {
        return jsonErrorNoStore("is_variable must be boolean", 400);
      }
      updates.is_variable = body.is_variable;
    }
    if (body.is_auto_debit !== undefined) {
      if (typeof body.is_auto_debit !== "boolean") {
        return jsonErrorNoStore("is_auto_debit must be boolean", 400);
      }
      updates.is_auto_debit = body.is_auto_debit;
    }
    if (body.is_active !== undefined) {
      if (typeof body.is_active !== "boolean") {
        return jsonErrorNoStore("is_active must be boolean", 400);
      }
      updates.is_active = body.is_active;
    }

    if (Object.keys(updates).length === 0) {
      return jsonErrorNoStore("No fields provided to update", 400);
    }

    const { data: bill, error } = await supabase
      .from("recurring_bills")
      .update(updates)
      .eq("id", id)
      .eq("user_id", user.id)
      .select("*")
      .maybeSingle();

    if (error) return mapPostgrestError(error);
    if (!bill) return jsonErrorNoStore("Recurring bill not found", 404);

    return jsonNoStore({ bill });
  } catch (err) {
    return handleRouteError(err);
  }
}
