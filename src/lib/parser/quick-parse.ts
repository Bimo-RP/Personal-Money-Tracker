import { parseIdrInput } from "@/lib/finance/idr";
import type { SpendLayer, TransactionType, WalletRow } from "@/types/database";
import type { IdrAmount } from "@/types/domain";

export type LiquidWalletOption = Pick<
  WalletRow,
  "id" | "name" | "wallet_type"
>;

export interface QuickParseSuccess {
  ok: true;
  type: Extract<TransactionType, "EXPENSE" | "INCOME">;
  amount: IdrAmount;
  feeAmount: IdrAmount;
  spendLayer: SpendLayer | null;
  walletId: string | null;
  walletName: string | null;
  walletHint: string | null;
  note: string;
  rawInput: string;
}

export interface QuickParseFailure {
  ok: false;
  reason: string;
  rawInput: string;
}

export type QuickParseResult = QuickParseSuccess | QuickParseFailure;

const FEE_KEYWORDS = new Set([
  "delivery",
  "ongkir",
  "fee",
  "fees",
  "markup",
  "admin",
  "biaya",
  "platform",
  "tip",
  "service",
  "tax",
  "pajak",
]);

const INCOME_KEYWORDS = new Set([
  "gaji",
  "salary",
  "payday",
  "income",
  "pemasukan",
  "bonus",
  "thr",
  "refund",
  "cashback",
  "freelance",
  "dividen",
  "dividend",
  "masuk",
  "terima",
  "reimburse",
  "reimbursement",
]);

const CONVENIENCE_KEYWORDS = new Set([
  "kopi",
  "coffee",
  "latte",
  "americano",
  "cappuccino",
  "espresso",
  "boba",
  "matcha",
  "tea",
  "teh",
  "snack",
  "snacks",
  "jajan",
  "jajanan",
  "cemilan",
  "camilan",
  "dessert",
  "cake",
  "pastry",
  "donut",
  "donat",
  "icecream",
  "eskrim",
  "gelato",
  "starbucks",
  "sbux",
  "fore",
  "kenangan",
  "kopken",
  "tuku",
  "point",
  "mixue",
  "chatime",
  "janji",
  "hangout",
  "nongkrong",
  "nongki",
  "cinema",
  "bioskop",
  "xxi",
  "cgv",
  "game",
  "gacha",
  "impulse",
  "leak",
  "treat",
  "delivery",
  "ongkir",
]);

const BASE_NEED_KEYWORDS = new Set([
  "meal",
  "meals",
  "makan",
  "makanan",
  "lunch",
  "dinner",
  "breakfast",
  "sarapan",
  "warteg",
  "padang",
  "nasi",
  "ayam",
  "bakso",
  "mie",
  "soto",
  "pecel",
  "sate",
  "kantin",
  "grabfood",
  "gofood",
  "shopeefood",
  "food",
  "groceries",
  "grocery",
  "belanja",
  "supermarket",
  "indomaret",
  "alfamart",
  "bensin",
  "bbm",
  "pertamax",
  "pertalite",
  "parkir",
  "tol",
  "toll",
  "transport",
  "gojek",
  "grab",
  "goride",
  "gocar",
  "grabcar",
  "grabbike",
  "mrt",
  "krl",
  "commuter",
  "transjakarta",
  "tj",
  "busway",
  "obat",
  "apotek",
  "galon",
  "aqua",
  "air",
  "sabun",
  "shampoo",
  "toiletries",
  "restock",
  "listrik",
  "pln",
  "wifi",
  "internet",
  "pulsa",
  "kuota",
  "laundry",
  "beras",
  "telur",
  "sayur",
]);

const WALLET_TYPE_ALIASES: Record<string, "BANK" | "E_WALLET" | "CASH"> = {
  ewallet: "E_WALLET",
  "e-wallet": "E_WALLET",
  emoney: "E_WALLET",
  "e-money": "E_WALLET",
  gopay: "E_WALLET",
  ovo: "E_WALLET",
  dana: "E_WALLET",
  shopeepay: "E_WALLET",
  spay: "E_WALLET",
  linkaja: "E_WALLET",
  cash: "CASH",
  tunai: "CASH",
  dompet: "CASH",
  kontan: "CASH",
  bank: "BANK",
  rekening: "BANK",
  rek: "BANK",
  debit: "BANK",
  bca: "BANK",
  mandiri: "BANK",
  bni: "BANK",
  bri: "BANK",
  jago: "BANK",
  blu: "BANK",
  seabank: "BANK",
  cimb: "BANK",
  permata: "BANK",
  jenius: "BANK",
};

function looksLikeNumericToken(token: string): boolean {
  return /^[+-]?(?:rp\.?|idr)?\d[\d.,]*(?:k|rb|ribu|jt|juta)?$/i.test(token);
}

function matchWalletToken(
  token: string,
  liquidWallets: LiquidWalletOption[]
): { wallet: LiquidWalletOption | null; matched: boolean; hint: string } {
  const norm = token.toLowerCase().replace(/[^a-z0-9-]/g, "");
  if (!norm) return { wallet: null, matched: false, hint: "" };

  // 1. Exact case-insensitive name match
  const exact = liquidWallets.find(
    (w) => w.name.trim().toLowerCase() === norm
  );
  if (exact) return { wallet: exact, matched: true, hint: norm };

  // 2. Word-boundary / token match inside multi-word wallet name (e.g., "gopay" -> "GoPay Main")
  const byWord = liquidWallets.find((w) =>
    w.name
      .toLowerCase()
      .split(/[\s\-_/]+/)
      .some((part) => part === norm)
  );
  if (byWord) return { wallet: byWord, matched: true, hint: norm };

  // 3. Prefix match for >= 3 chars (e.g., "mandiri" -> "Mandiri Payroll")
  if (norm.length >= 3) {
    const byPrefix = liquidWallets.find((w) =>
      w.name.toLowerCase().startsWith(norm)
    );
    if (byPrefix) return { wallet: byPrefix, matched: true, hint: norm };
  }

  // 4. Canonical alias -> wallet_type fallback (e.g., "ewallet" -> first E_WALLET, "cash" -> first CASH)
  const aliasType = WALLET_TYPE_ALIASES[norm];
  if (aliasType) {
    const byType =
      liquidWallets.find((w) => w.wallet_type === aliasType) ?? null;
    return { wallet: byType, matched: true, hint: norm };
  }

  return { wallet: null, matched: false, hint: "" };
}

function classifyTransaction(words: string[]): {
  type: "EXPENSE" | "INCOME";
  spendLayer: SpendLayer | null;
} {
  const lowered = words.map((w) => w.toLowerCase().replace(/[^a-z0-9]/g, ""));

  if (lowered.some((w) => INCOME_KEYWORDS.has(w))) {
    return { type: "INCOME", spendLayer: null };
  }

  // Check explicit convenience leak terms first (e.g., "kopi gofood" -> CONVENIENCE_LEAK)
  const hasConvenience = lowered.some(
    (w) => CONVENIENCE_KEYWORDS.has(w) && !FEE_KEYWORDS.has(w)
  );
  if (hasConvenience) {
    return { type: "EXPENSE", spendLayer: "CONVENIENCE_LEAK" };
  }

  const hasBaseNeed = lowered.some((w) => BASE_NEED_KEYWORDS.has(w));
  if (hasBaseNeed) {
    return { type: "EXPENSE", spendLayer: "BASE_NEED" };
  }

  // Pure fee/delivery note with no meal keyword -> CONVENIENCE_LEAK
  if (lowered.some((w) => CONVENIENCE_KEYWORDS.has(w))) {
    return { type: "EXPENSE", spendLayer: "CONVENIENCE_LEAK" };
  }

  return { type: "EXPENSE", spendLayer: "BASE_NEED" };
}

/**
 * Deterministic single-line natural-language parser for Indonesian & English
 * IDR expense/income entries. Zero external LLM calls; strict whole-Rupiah integers.
 *
 * Examples:
 * - "25k meal + 12k delivery ewallet" -> amount 25000, feeAmount 12000, BASE_NEED, E_WALLET, note "meal"
 * - "18k kopi cash" -> amount 18000, feeAmount 0, CONVENIENCE_LEAK, CASH, note "kopi"
 * - "45k grabfood + 14k fee gopay" -> amount 45000, feeAmount 14000, BASE_NEED, GoPay, note "grabfood"
 * - "35.000 bensin bca" -> amount 35000, feeAmount 0, BASE_NEED, BCA, note "bensin"
 * - "1.5jt gaji bca" -> INCOME, amount 1500000, feeAmount 0, BCA, note "gaji"
 */
export function parseQuickEntry(
  rawInput: string,
  liquidWallets: LiquidWalletOption[]
): QuickParseResult {
  const trimmed = rawInput.trim();
  if (!trimmed) {
    return { ok: false, reason: "Enter an amount and description", rawInput };
  }

  // Normalize "Rp 25.000" -> "Rp25.000" and "+ 12k" -> "+ 12k" cleanly
  const normalized = trimmed
    .replace(/\b(rp\.?|idr)\s+(\d)/gi, "$1$2")
    .replace(/\+/g, " + ")
    .replace(/\s+/g, " ")
    .trim();

  const tokens = normalized.split(" ");

  let amount: IdrAmount | null = null;
  let feeAmount: IdrAmount = 0;
  let sawFeePlus = false;
  let matchedWallet: LiquidWalletOption | null = null;
  let walletHint: string | null = null;
  const noteTokens: string[] = [];

  for (let i = 0; i < tokens.length; i += 1) {
    const tok = tokens[i];

    // Handle "+ <feeAmount> [delivery|fee|ongkir|...]"
    if (tok === "+") {
      const nextTok = tokens[i + 1];
      if (!nextTok) {
        return {
          ok: false,
          reason: "Expected a whole-Rupiah fee amount after '+'",
          rawInput,
        };
      }
      const parsedFee = parseIdrInput(nextTok);
      if (parsedFee === null || parsedFee <= 0) {
        return {
          ok: false,
          reason: `Invalid fee amount "${nextTok}" — use whole Rupiah (e.g. + 12k)`,
          rawInput,
        };
      }
      feeAmount += parsedFee;
      sawFeePlus = true;
      i += 1;

      // Consume an immediate fee keyword like "delivery", "fee", "ongkir", "admin", "markup"
      const afterFeeTok = tokens[i + 1];
      if (
        afterFeeTok &&
        FEE_KEYWORDS.has(afterFeeTok.toLowerCase().replace(/[^a-z]/g, ""))
      ) {
        i += 1;
      }
      continue;
    }

    // Handle primary numeric amount (reject floats/negatives/sub-Rupiah decimals strictly)
    if (looksLikeNumericToken(tok)) {
      const parsed = parseIdrInput(tok);
      if (parsed === null || parsed <= 0) {
        return {
          ok: false,
          reason: `Invalid Rupiah amount "${tok}" — whole Rupiah only (no decimals)`,
          rawInput,
        };
      }
      if (amount === null) {
        amount = parsed;
        continue;
      }
      // Second bare numeric token without '+' -> treat as invalid ambiguity rather than guessing
      return {
        ok: false,
        reason: `Unexpected second amount "${tok}" — use "+ ${tok} fee" for delivery/admin fees`,
        rawInput,
      };
    }

    // Check wallet match (prefer matching towards the end, or first clear wallet token)
    if (!walletHint) {
      const wMatch = matchWalletToken(tok, liquidWallets);
      if (wMatch.matched) {
        matchedWallet = wMatch.wallet;
        walletHint = wMatch.hint;
        continue;
      }
    }

    noteTokens.push(tok);
  }

  if (amount === null || amount <= 0) {
    return {
      ok: false,
      reason: 'Include a whole-Rupiah amount (e.g. "25k meal + 12k delivery ewallet")',
      rawInput,
    };
  }

  const classification = classifyTransaction(noteTokens);

  if (classification.type === "INCOME" && sawFeePlus) {
    return {
      ok: false,
      reason: "Income entries cannot include an expense +fee split",
      rawInput,
    };
  }

  const note = noteTokens.join(" ").trim();

  return {
    ok: true,
    type: classification.type,
    amount,
    feeAmount: classification.type === "INCOME" ? 0 : feeAmount,
    spendLayer: classification.spendLayer,
    walletId: matchedWallet?.id ?? liquidWallets[0]?.id ?? null,
    walletName: matchedWallet?.name ?? liquidWallets[0]?.name ?? null,
    walletHint,
    note: note || (classification.type === "INCOME" ? "Income" : "Quick Expense"),
    rawInput,
  };
}
