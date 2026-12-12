import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { parseQuickEntry, type LiquidWalletOption } from "../quick-parse";

const SAMPLE_WALLETS: LiquidWalletOption[] = [
  { id: "w-bca", name: "BCA", wallet_type: "BANK" },
  { id: "w-gopay", name: "GoPay", wallet_type: "E_WALLET" },
  { id: "w-cash", name: "Cash", wallet_type: "CASH" },
];

describe("quick-parse.ts — deterministic IDR quick-capture parser", () => {
  it('parses "25k meal + 12k delivery ewallet" with delivery fee split and E-Wallet match', () => {
    const res = parseQuickEntry("25k meal + 12k delivery ewallet", SAMPLE_WALLETS);
    assert.equal(res.ok, true);
    if (!res.ok) return;
    assert.equal(res.type, "EXPENSE");
    assert.equal(res.amount, 25000);
    assert.equal(res.feeAmount, 12000);
    assert.equal(res.spendLayer, "BASE_NEED");
    assert.equal(res.walletId, "w-gopay");
    assert.equal(res.walletHint, "ewallet");
    assert.equal(res.note, "meal");
  });

  it('parses "18k kopi cash" as CONVENIENCE_LEAK on Cash wallet', () => {
    const res = parseQuickEntry("18k kopi cash", SAMPLE_WALLETS);
    assert.equal(res.ok, true);
    if (!res.ok) return;
    assert.equal(res.type, "EXPENSE");
    assert.equal(res.amount, 18000);
    assert.equal(res.feeAmount, 0);
    assert.equal(res.spendLayer, "CONVENIENCE_LEAK");
    assert.equal(res.walletId, "w-cash");
    assert.equal(res.note, "kopi");
  });

  it('parses "45k grabfood + 14k fee gopay" matching GoPay by name', () => {
    const res = parseQuickEntry("45k grabfood + 14k fee gopay", SAMPLE_WALLETS);
    assert.equal(res.ok, true);
    if (!res.ok) return;
    assert.equal(res.type, "EXPENSE");
    assert.equal(res.amount, 45000);
    assert.equal(res.feeAmount, 14000);
    assert.equal(res.spendLayer, "BASE_NEED");
    assert.equal(res.walletId, "w-gopay");
    assert.equal(res.walletName, "GoPay");
    assert.equal(res.note, "grabfood");
  });

  it('parses dot-grouped Rupiah "35.000 bensin bca" and shorthand "1.5jt gaji bca"', () => {
    const fuel = parseQuickEntry("35.000 bensin bca", SAMPLE_WALLETS);
    assert.equal(fuel.ok, true);
    if (fuel.ok) {
      assert.equal(fuel.type, "EXPENSE");
      assert.equal(fuel.amount, 35000);
      assert.equal(fuel.feeAmount, 0);
      assert.equal(fuel.spendLayer, "BASE_NEED");
      assert.equal(fuel.walletId, "w-bca");
      assert.equal(fuel.note, "bensin");
    }

    const salary = parseQuickEntry("1.5jt gaji bca", SAMPLE_WALLETS);
    assert.equal(salary.ok, true);
    if (salary.ok) {
      assert.equal(salary.type, "INCOME");
      assert.equal(salary.amount, 1500000);
      assert.equal(salary.feeAmount, 0);
      assert.equal(salary.spendLayer, null);
      assert.equal(salary.walletId, "w-bca");
      assert.equal(salary.note, "gaji");
    }
  });

  it("handles rb/ribu, Rp prefix, tight +fee, and coffee-over-delivery priority", () => {
    const res = parseQuickEntry("Rp 22rb kopi gofood +9.5k ongkir gopay", SAMPLE_WALLETS);
    assert.equal(res.ok, true);
    if (!res.ok) return;
    assert.equal(res.amount, 22000);
    assert.equal(res.feeAmount, 9500);
    assert.equal(res.spendLayer, "CONVENIENCE_LEAK");
    assert.equal(res.walletId, "w-gopay");
    assert.equal(res.note, "kopi gofood");
  });

  it("rejects malformed inputs, floats, sub-Rupiah decimals, zero/negative amounts, and income+fee", () => {
    assert.equal(parseQuickEntry("", SAMPLE_WALLETS).ok, false);
    assert.equal(parseQuickEntry("meal cash", SAMPLE_WALLETS).ok, false);
    assert.equal(parseQuickEntry("10.5 meal cash", SAMPLE_WALLETS).ok, false);
    assert.equal(parseQuickEntry("25k meal + 12.5 fee", SAMPLE_WALLETS).ok, false);
    assert.equal(parseQuickEntry("25k meal + 1.2345k fee", SAMPLE_WALLETS).ok, false);
    assert.equal(parseQuickEntry("-25k meal cash", SAMPLE_WALLETS).ok, false);
    assert.equal(parseQuickEntry("0k meal cash", SAMPLE_WALLETS).ok, false);
    assert.equal(parseQuickEntry("1.5jt gaji + 5k fee bca", SAMPLE_WALLETS).ok, false);
  });
});
