"use client";

import { useEffect, useState, type FormEvent } from "react";
import {
  Bell,
  Check,
  ChevronDown,
  Copy,
  Link2,
  Plus,
  Save,
  Send,
  Shield,
  Smartphone,
  Trash2,
  Zap,
} from "lucide-react";
import { useBootstrap } from "@/lib/hooks/useBootstrap";
import { formatIdr, parseIdrInput } from "@/lib/finance/idr";
import { SignOutButton } from "@/components/auth/SignOutButton";
import {
  getActivePushSubscription,
  isWebPushSupported,
  subscribeDeviceToWebPush,
  unsubscribeCurrentDevicePush,
} from "@/lib/push/client-push";
import { isValidReminderTimeWib } from "@/lib/push/reminder-eligibility";
import type { SpendLayer, SweepMode } from "@/types/database";

export function SettingsClient() {
  const { data, loading, error, reload } = useBootstrap();
  const [cycleDay, setCycleDay] = useState<string | null>(null);
  const [sweepMode, setSweepMode] = useState<SweepMode | null>(null);
  const [defaultVaultId, setDefaultVaultId] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const [presetLabel, setPresetLabel] = useState("");
  const [presetAmount, setPresetAmount] = useState("");
  const [presetFee, setPresetFee] = useState("0");
  const [presetLayer, setPresetLayer] = useState<SpendLayer>("BASE_NEED");
  const [presetWalletId, setPresetWalletId] = useState("");
  const [savingPreset, setSavingPreset] = useState(false);

  const [feedback, setFeedback] = useState<{
    type: "error" | "success";
    text: string;
  } | null>(null);

  // Daily WIB Web Push Reminder state
  const [reminderTimeDraft, setReminderTimeDraft] = useState<string | null>(
    null
  );
  const [reminderBusy, setReminderBusy] = useState(false);
  const [testingPush, setTestingPush] = useState(false);
  const [savingReminderTime, setSavingReminderTime] = useState(false);
  const [reminderNotice, setReminderNotice] = useState<{
    type: "error" | "success";
    text: string;
  } | null>(null);
  const [pushStatus, setPushStatus] = useState<{
    checked: boolean;
    supported: boolean;
    permission: NotificationPermission | "unsupported";
    deviceSubscribed: boolean;
  }>({
    checked: false,
    supported: true,
    permission: "default",
    deviceSubscribed: false,
  });

  // Collapsible Quick-Launch Triggers
  const [showQuickLaunch, setShowQuickLaunch] = useState(false);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    async function inspectPushCapability() {
      const supported = isWebPushSupported();
      if (!supported) {
        if (!cancelled) {
          setPushStatus({
            checked: true,
            supported: false,
            permission: "unsupported",
            deviceSubscribed: false,
          });
        }
        return;
      }
      const sub = await getActivePushSubscription();
      if (!cancelled) {
        setPushStatus({
          checked: true,
          supported: true,
          permission: Notification.permission,
          deviceSubscribed: Boolean(sub),
        });
      }
    }
    void inspectPushCapability();
    return () => {
      cancelled = true;
    };
  }, []);

  if (loading) {
    return (
      <div className="h-64 max-w-2xl animate-pulse rounded-3xl bg-zinc-200/60 dark:bg-zinc-900/70" />
    );
  }

  if (error || !data) {
    return (
      <div className="rounded-2xl bg-rose-50 p-5 text-xs text-rose-700 dark:bg-rose-950/30 dark:text-rose-300">
        {error ?? "Unable to load settings."}
      </div>
    );
  }

  const effectiveCycleDay = cycleDay ?? String(data.settings.cycle_start_day);
  const effectiveSweepMode =
    sweepMode ?? (data.settings.bill_variance_sweep_mode as SweepMode);
  const effectiveVaultId =
    defaultVaultId ?? (data.settings.default_savings_vault_id ?? "");
  const reminderEnabled = Boolean(data.settings.daily_reminder_enabled);
  const savedReminderTime = data.settings.daily_reminder_time_wib || "21:00";
  const effectiveReminderTime = reminderTimeDraft ?? savedReminderTime;
  const isReminderTimeDirty =
    reminderTimeDraft !== null && reminderTimeDraft !== savedReminderTime;
  const vapidPublicKey = process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY?.trim() ?? "";

  async function handleToggleReminder() {
    setReminderNotice(null);

    if (reminderEnabled) {
      setReminderBusy(true);
      try {
        await unsubscribeCurrentDevicePush({ disableReminderSetting: true });
        setPushStatus((prev) => ({ ...prev, deviceSubscribed: false }));
        setReminderNotice({
          type: "success",
          text: "Daily reminder disabled for this device.",
        });
        await reload();
      } catch {
        setReminderNotice({
          type: "error",
          text: "Unable to disable reminder right now.",
        });
      } finally {
        setReminderBusy(false);
      }
      return;
    }

    if (!isWebPushSupported()) {
      setReminderNotice({
        type: "error",
        text: "Push notifications are not supported in this browser. On iPhone, install to Home Screen first.",
      });
      return;
    }

    if (!vapidPublicKey) {
      setReminderNotice({
        type: "error",
        text: "Web Push VAPID public key is not configured on this deployment yet.",
      });
      return;
    }

    setReminderBusy(true);
    try {
      const permission = await Notification.requestPermission();
      setPushStatus((prev) => ({ ...prev, permission }));

      if (permission !== "granted") {
        setReminderNotice({
          type: "error",
          text:
            permission === "denied"
              ? "Notifications are blocked for this site. Allow notifications in your browser or OS settings to enable reminders."
              : "Notification permission was dismissed.",
        });
        return;
      }

      const keys = await subscribeDeviceToWebPush(vapidPublicKey);
      const res = await fetch("/api/push/subscribe", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        cache: "no-store",
        body: JSON.stringify({
          endpoint: keys.endpoint,
          p256dh: keys.p256dh,
          auth: keys.auth,
          daily_reminder_enabled: true,
          daily_reminder_time_wib: isValidReminderTimeWib(effectiveReminderTime)
            ? effectiveReminderTime
            : "21:00",
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        setReminderNotice({
          type: "error",
          text: json.error ?? "Failed to enable daily reminder.",
        });
        return;
      }

      setPushStatus((prev) => ({
        ...prev,
        permission: "granted",
        deviceSubscribed: true,
      }));
      setReminderTimeDraft(null);
      setReminderNotice({
        type: "success",
        text: `Daily reminder enabled for ${effectiveReminderTime} WIB.`,
      });
      await reload();
    } catch (err) {
      setReminderNotice({
        type: "error",
        text:
          err instanceof Error
            ? err.message
            : "Unable to subscribe this device to push notifications.",
      });
    } finally {
      setReminderBusy(false);
    }
  }

  async function handleSaveReminderTime() {
    setReminderNotice(null);
    if (!isValidReminderTimeWib(effectiveReminderTime)) {
      setReminderNotice({
        type: "error",
        text: "Enter a valid 24-hour WIB time (HH:MM).",
      });
      return;
    }

    setSavingReminderTime(true);
    try {
      const res = await fetch("/api/settings", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        cache: "no-store",
        body: JSON.stringify({
          daily_reminder_time_wib: effectiveReminderTime,
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        setReminderNotice({
          type: "error",
          text: json.error ?? "Failed to update reminder time.",
        });
        return;
      }
      setReminderTimeDraft(null);
      setReminderNotice({
        type: "success",
        text: `Daily reminder time updated to ${effectiveReminderTime} WIB.`,
      });
      await reload();
    } catch {
      setReminderNotice({
        type: "error",
        text: "Network error updating reminder time.",
      });
    } finally {
      setSavingReminderTime(false);
    }
  }

  async function handleSendTestPush() {
    setReminderNotice(null);
    setTestingPush(true);
    try {
      const res = await fetch("/api/push/test", {
        method: "POST",
        cache: "no-store",
      });
      const json = await res.json();
      if (!res.ok) {
        setReminderNotice({
          type: "error",
          text: json.error ?? "Unable to send test notification.",
        });
        return;
      }
      setReminderNotice({
        type: "success",
        text: `Test notification sent (${json.sent} device${json.sent === 1 ? "" : "s"}).`,
      });
    } catch {
      setReminderNotice({
        type: "error",
        text: "Network error sending test notification.",
      });
    } finally {
      setTestingPush(false);
    }
  }

  async function handleCopyTriggerUrl(key: string, path: string) {
    const fullUrl =
      typeof window !== "undefined" ? `${window.location.origin}${path}` : path;
    try {
      await navigator.clipboard.writeText(fullUrl);
      setCopiedKey(key);
      window.setTimeout(() => {
        setCopiedKey((current) => (current === key ? null : current));
      }, 2000);
    } catch {
      setFeedback({
        type: "error",
        text: `Copy failed — URL is ${fullUrl}`,
      });
    }
  }

  const activeVaults = data.wallets.filter(
    (w) => !w.is_archived && w.is_savings_vault
  );
  const liquidWallets = data.wallets.filter(
    (w) => !w.is_archived && !w.is_savings_vault
  );

  async function handleSave(e: FormEvent) {
    e.preventDefault();
    setFeedback(null);

    const parsedDay = Number.parseInt(effectiveCycleDay, 10);
    if (!Number.isSafeInteger(parsedDay) || parsedDay < 1 || parsedDay > 28) {
      setFeedback({
        type: "error",
        text: "Cycle reset day must be between 1 and 28.",
      });
      return;
    }

    setSaving(true);
    try {
      const res = await fetch("/api/settings", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          cycle_start_day: parsedDay,
          bill_variance_sweep_mode: effectiveSweepMode,
          default_savings_vault_id: effectiveVaultId || null,
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        setFeedback({
          type: "error",
          text: json.error ?? "Failed to save settings",
        });
        return;
      }
      setCycleDay(null);
      setSweepMode(null);
      setDefaultVaultId(null);
      setFeedback({ type: "success", text: "Settings saved." });
      await reload();
    } catch {
      setFeedback({ type: "error", text: "Network error saving settings." });
    } finally {
      setSaving(false);
    }
  }

  async function handleAddPreset(e: FormEvent) {
    e.preventDefault();
    setFeedback(null);
    const amt = parseIdrInput(presetAmount);
    if (!amt || amt <= 0) {
      setFeedback({
        type: "error",
        text: "Preset amount must be a positive whole-Rupiah integer.",
      });
      return;
    }
    const fee = presetFee.trim() ? parseIdrInput(presetFee) : 0;
    if (fee === null || fee < 0) {
      setFeedback({
        type: "error",
        text: "Preset fee must be a non-negative whole-Rupiah integer.",
      });
      return;
    }

    setSavingPreset(true);
    try {
      const res = await fetch("/api/presets", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          label: presetLabel.trim(),
          amount: amt,
          fee_amount: fee,
          spend_layer: presetLayer,
          wallet_id: presetWalletId || liquidWallets[0]?.id || null,
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        setFeedback({
          type: "error",
          text: json.error ?? "Failed to add preset",
        });
        return;
      }
      setPresetLabel("");
      setPresetAmount("");
      setPresetFee("0");
      setFeedback({
        type: "success",
        text: `Added preset "${json.preset.label}".`,
      });
      await reload();
    } catch {
      setFeedback({ type: "error", text: "Network error creating preset." });
    } finally {
      setSavingPreset(false);
    }
  }

  async function handleDeletePreset(id: string) {
    setFeedback(null);
    try {
      const res = await fetch(`/api/presets/${id}`, { method: "DELETE" });
      const json = await res.json();
      if (!res.ok) {
        setFeedback({
          type: "error",
          text: json.error ?? "Failed to delete preset",
        });
        return;
      }
      setFeedback({ type: "success", text: "Preset removed." });
      await reload();
    } catch {
      setFeedback({ type: "error", text: "Network error deleting preset." });
    }
  }

  return (
    <div className="max-w-2xl space-y-7 pt-2 md:pt-0">
      <div>
        <p className="text-[11px] font-medium uppercase tracking-[0.06em] text-zinc-400 dark:text-zinc-500">
          Preferences
        </p>
        <h1 className="mt-0.5 text-2xl font-semibold tracking-tight text-zinc-950 dark:text-zinc-50">
          Settings
        </h1>
      </div>

      {feedback && (
        <div
          role={feedback.type === "error" ? "alert" : "status"}
          className={`rounded-2xl px-4 py-3 text-xs font-medium ${
            feedback.type === "error"
              ? "bg-rose-50 text-rose-700 dark:bg-rose-950/40 dark:text-rose-300"
              : "bg-emerald-50 text-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-300"
          }`}
        >
          {feedback.text}
        </div>
      )}

      <form
        onSubmit={handleSave}
        className="space-y-6 rounded-3xl bg-white p-6 shadow-[0_1px_3px_rgba(0,0,0,0.03)] dark:bg-[#121215]"
      >
        <div className="space-y-1.5">
          <label
            htmlFor="cycle_start_day"
            className="block text-xs font-semibold text-zinc-800 dark:text-zinc-200"
          >
            Monthly Cycle Reset Day (1–28, WIB)
          </label>
          <input
            id="cycle_start_day"
            type="number"
            min={1}
            max={28}
            required
            value={effectiveCycleDay}
            onChange={(e) => setCycleDay(e.target.value)}
            className="w-24 rounded-xl border border-zinc-200 bg-transparent px-3.5 py-2 text-sm tabular-nums text-zinc-900 placeholder:text-zinc-400 dark:border-zinc-800 dark:text-zinc-100 dark:placeholder:text-zinc-500"
          />
          <p className="text-[11px] text-zinc-400 dark:text-zinc-500">
            Default 1 (calendar month). Set to your payday (e.g., 25) to align
            Safe-to-Spend days remaining.
          </p>
        </div>

        <div className="space-y-2.5 border-t border-zinc-100 pt-5 dark:border-zinc-800/70">
          <p className="text-xs font-semibold text-zinc-800 dark:text-zinc-200">
            Bill Variance Savings Sweep Mode
          </p>
          <label className="flex cursor-pointer items-start gap-2.5 rounded-2xl bg-zinc-50 p-3.5 text-xs transition-colors hover:bg-zinc-100/80 dark:bg-zinc-900/60 dark:hover:bg-zinc-900">
            <input
              type="radio"
              name="sweep_mode"
              checked={effectiveSweepMode === "RINGFENCE"}
              onChange={() => setSweepMode("RINGFENCE")}
              className="mt-0.5"
            />
            <span>
              <strong className="block text-zinc-900 dark:text-zinc-100">
                Ring-Fence in Liquid Cash (Recommended)
              </strong>
              <span className="text-zinc-500">
                Locks unused bill variance out of Daily Safe-to-Spend while
                keeping your bank balance exact for Quick Sync until you tap
                Move to Vault.
              </span>
            </span>
          </label>

          <label className="flex cursor-pointer items-start gap-2.5 rounded-2xl bg-zinc-50 p-3.5 text-xs transition-colors hover:bg-zinc-100/80 dark:bg-zinc-900/60 dark:hover:bg-zinc-900">
            <input
              type="radio"
              name="sweep_mode"
              checked={effectiveSweepMode === "INSTANT_VAULT"}
              onChange={() => setSweepMode("INSTANT_VAULT")}
              className="mt-0.5"
            />
            <span>
              <strong className="block text-zinc-900 dark:text-zinc-100">
                Instant Auto-Transfer to Vault
              </strong>
              <span className="text-zinc-500">
                Transfers unused bill variance directly into your default Vault.
                Falls back gracefully to Ring-Fence if no active vault is set.
              </span>
            </span>
          </label>
        </div>

        <div className="space-y-1.5 border-t border-zinc-100 pt-5 dark:border-zinc-800/70">
          <label
            htmlFor="default_vault"
            className="block text-xs font-semibold text-zinc-800 dark:text-zinc-200"
          >
            Default Savings Vault
          </label>
          <select
            id="default_vault"
            value={effectiveVaultId}
            onChange={(e) => setDefaultVaultId(e.target.value)}
            className="w-full rounded-xl border border-zinc-200 bg-white px-3 py-2.5 text-sm text-zinc-900 dark:border-zinc-800 dark:bg-[#121215] dark:text-zinc-100"
          >
            <option value="">None (use Ring-Fence fallback)</option>
            {activeVaults.map((v) => (
              <option key={v.id} value={v.id}>
                {v.name} ({formatIdr(v.current_balance)})
              </option>
            ))}
          </select>
        </div>

        <div className="flex justify-end pt-1">
          <button
            type="submit"
            disabled={saving}
            className="inline-flex h-10 items-center gap-1.5 rounded-full bg-zinc-950 px-5 text-xs font-semibold text-white transition-colors hover:bg-zinc-800 disabled:opacity-50 dark:bg-zinc-50 dark:text-zinc-950 dark:hover:bg-zinc-200"
          >
            <Save className="h-3.5 w-3.5" />
            {saving ? "Saving..." : "Save Settings"}
          </button>
        </div>
      </form>

      {/* 1-Tap Presets Manager */}
      <section
        id="presets"
        className="space-y-4 rounded-3xl bg-white p-6 shadow-[0_1px_3px_rgba(0,0,0,0.03)] dark:bg-[#121215]"
      >
        <div className="flex items-center gap-2">
          <Zap className="h-4 w-4 text-amber-500" />
          <div>
            <h2 className="text-sm font-semibold">1-Tap Capture Presets</h2>
            <p className="text-xs text-zinc-400 dark:text-zinc-500">
              Shortcuts displayed in the horizontal strip on Quick Capture.
            </p>
          </div>
        </div>

        {data.quickPresets.length > 0 && (
          <ul className="divide-y divide-zinc-100 dark:divide-zinc-800/70">
            {data.quickPresets.map((p) => (
              <li
                key={p.id}
                className="flex items-center justify-between gap-2 py-3 text-xs"
              >
                <div className="min-w-0">
                  <span className="font-semibold text-zinc-900 dark:text-zinc-100">
                    {p.label}
                  </span>{" "}
                  <span className="tabular-nums text-zinc-400">
                    · {formatIdr(p.amount)}
                    {p.fee_amount > 0 ? ` + ${formatIdr(p.fee_amount)} fee` : ""}
                  </span>{" "}
                  <span className="text-[11px] text-zinc-400">
                    ·{" "}
                    {p.spend_layer === "CONVENIENCE_LEAK"
                      ? "Convenience"
                      : "Base Need"}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => handleDeletePreset(p.id)}
                  title="Delete preset"
                  className="rounded-full p-1.5 text-zinc-400 hover:bg-rose-50 hover:text-rose-600 dark:hover:bg-rose-950/40"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </li>
            ))}
          </ul>
        )}

        <form
          onSubmit={handleAddPreset}
          className="grid gap-2.5 border-t border-zinc-100 pt-4 sm:grid-cols-2 dark:border-zinc-800/70"
        >
          <input
            type="text"
            required
            maxLength={40}
            value={presetLabel}
            onChange={(e) => setPresetLabel(e.target.value)}
            placeholder="Label (e.g. Warteg Lunch)"
            className="rounded-xl border border-zinc-200 bg-transparent px-3.5 py-2 text-xs text-zinc-900 placeholder:text-zinc-400 dark:border-zinc-800 dark:text-zinc-100 dark:placeholder:text-zinc-500"
          />
          <input
            type="text"
            required
            value={presetAmount}
            onChange={(e) => setPresetAmount(e.target.value)}
            placeholder="Amount (e.g. 20k)"
            className="rounded-xl border border-zinc-200 bg-transparent px-3.5 py-2 text-xs tabular-nums text-zinc-900 placeholder:text-zinc-400 dark:border-zinc-800 dark:text-zinc-100 dark:placeholder:text-zinc-500"
          />
          <input
            type="text"
            value={presetFee}
            onChange={(e) => setPresetFee(e.target.value)}
            placeholder="Delivery fee (optional)"
            className="rounded-xl border border-zinc-200 bg-transparent px-3.5 py-2 text-xs tabular-nums text-zinc-900 placeholder:text-zinc-400 dark:border-zinc-800 dark:text-zinc-100 dark:placeholder:text-zinc-500"
          />
          <div className="grid grid-cols-2 gap-2">
            <select
              value={presetLayer}
              onChange={(e) => setPresetLayer(e.target.value as SpendLayer)}
              className="rounded-xl border border-zinc-200 bg-white px-2.5 py-2 text-xs text-zinc-900 dark:border-zinc-800 dark:bg-[#121215] dark:text-zinc-100"
            >
              <option value="BASE_NEED">Base Need</option>
              <option value="CONVENIENCE_LEAK">Convenience</option>
            </select>
            <select
              value={presetWalletId || liquidWallets[0]?.id || ""}
              onChange={(e) => setPresetWalletId(e.target.value)}
              className="rounded-xl border border-zinc-200 bg-white px-2.5 py-2 text-xs text-zinc-900 dark:border-zinc-800 dark:bg-[#121215] dark:text-zinc-100"
            >
              {liquidWallets.map((w) => (
                <option key={w.id} value={w.id}>
                  {w.name}
                </option>
              ))}
            </select>
          </div>
          <div className="flex justify-end sm:col-span-2">
            <button
              type="submit"
              disabled={savingPreset || liquidWallets.length === 0}
              className="inline-flex h-9 items-center gap-1.5 rounded-full bg-zinc-100 px-4 text-xs font-medium text-zinc-800 transition-colors hover:bg-zinc-200 disabled:opacity-40 dark:bg-zinc-800 dark:text-zinc-200 dark:hover:bg-zinc-700"
            >
              <Plus className="h-3.5 w-3.5" />
              {savingPreset ? "Adding..." : "Add Preset"}
            </button>
          </div>
        </form>
      </section>

      {/* Daily Reminder (Privacy-Safe WIB Web Push) */}
      <section className="space-y-4 rounded-3xl bg-white p-6 shadow-[0_1px_3px_rgba(0,0,0,0.03)] dark:bg-[#121215]">
        <div className="flex items-start justify-between gap-4">
          <div className="flex items-start gap-2.5">
            <Bell className="mt-0.5 h-4 w-4 shrink-0 text-emerald-500" />
            <div>
              <h2 className="text-sm font-semibold text-zinc-950 dark:text-zinc-50">
                Daily Reminder
              </h2>
              <p className="mt-0.5 text-xs text-zinc-400 dark:text-zinc-500">
                Privacy-safe evening check-in in WIB. Zero balances or Rupiah
                amounts are ever sent in notifications.
              </p>
            </div>
          </div>

          <button
            type="button"
            role="switch"
            aria-checked={reminderEnabled}
            aria-label="Enable daily WIB reminder"
            disabled={reminderBusy}
            onClick={handleToggleReminder}
            className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-zinc-400 disabled:opacity-50 ${
              reminderEnabled
                ? "bg-emerald-600"
                : "bg-zinc-200 dark:bg-zinc-700"
            }`}
          >
            <span
              className={`inline-block h-4 w-4 transform rounded-full bg-white shadow-xs transition-transform duration-150 ${
                reminderEnabled ? "translate-x-6" : "translate-x-1"
              }`}
            />
          </button>
        </div>

        {pushStatus.checked && pushStatus.permission === "denied" && (
          <div
            role="alert"
            className="rounded-2xl bg-amber-50 px-3.5 py-2.5 text-xs text-amber-800 dark:bg-amber-950/40 dark:text-amber-200"
          >
            Notifications are currently blocked for this site. Re-enable
            notification permission in your browser or OS site settings, then
            toggle Daily Reminder back on.
          </div>
        )}

        {reminderNotice && (
          <div
            role={reminderNotice.type === "error" ? "alert" : "status"}
            className={`rounded-2xl px-3.5 py-2.5 text-xs font-medium ${
              reminderNotice.type === "error"
                ? "bg-rose-50 text-rose-700 dark:bg-rose-950/40 dark:text-rose-300"
                : "bg-emerald-50 text-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-300"
            }`}
          >
            {reminderNotice.text}
          </div>
        )}

        <div className="flex flex-wrap items-end justify-between gap-3 border-t border-zinc-100 pt-4 dark:border-zinc-800/70">
          <div className="space-y-1">
            <label
              htmlFor="daily_reminder_time_wib"
              className="block text-[11px] font-medium text-zinc-500 dark:text-zinc-400"
            >
              Reminder Time (WIB · Asia/Jakarta)
            </label>
            <div className="flex items-center gap-2">
              <input
                id="daily_reminder_time_wib"
                type="time"
                value={effectiveReminderTime}
                onChange={(e) => setReminderTimeDraft(e.target.value)}
                className="rounded-xl border border-zinc-200 bg-zinc-100 px-3 py-2 text-sm tabular-nums text-zinc-900 outline-none focus:border-zinc-500 focus:bg-white dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100 dark:focus:bg-zinc-800"
              />
              {isReminderTimeDirty && (
                <button
                  type="button"
                  disabled={savingReminderTime}
                  onClick={handleSaveReminderTime}
                  className="h-9 rounded-full bg-zinc-950 px-3.5 text-xs font-semibold text-white transition-colors hover:bg-zinc-800 disabled:opacity-50 dark:bg-zinc-100 dark:text-zinc-950 dark:hover:bg-zinc-200"
                >
                  {savingReminderTime ? "Saving..." : "Save Time"}
                </button>
              )}
            </div>
          </div>

          <button
            type="button"
            disabled={testingPush || reminderBusy}
            onClick={handleSendTestPush}
            className="inline-flex h-9 items-center gap-1.5 rounded-full bg-zinc-100 px-4 text-xs font-medium text-zinc-800 transition-colors hover:bg-zinc-200 disabled:opacity-45 dark:bg-zinc-800 dark:text-zinc-200 dark:hover:bg-zinc-700"
          >
            <Send className="h-3.5 w-3.5" />
            {testingPush ? "Sending..." : "Send Test Notification"}
          </button>
        </div>

        <p className="flex items-center gap-1.5 text-[11px] text-zinc-400 dark:text-zinc-500">
          <Smartphone className="h-3.5 w-3.5 shrink-0" />
          <span>
            On iPhone, install to Home Screen first to enable push
            notifications.
            {pushStatus.checked && pushStatus.deviceSubscribed
              ? " · This device is subscribed."
              : ""}
          </span>
        </p>
      </section>

      {/* Collapsible Quick-Launch Triggers (Back Tap, Shortcuts, Routines, NFC) */}
      <section className="rounded-3xl bg-white p-6 shadow-[0_1px_3px_rgba(0,0,0,0.03)] dark:bg-[#121215]">
        <button
          type="button"
          aria-expanded={showQuickLaunch}
          onClick={() => setShowQuickLaunch((prev) => !prev)}
          className="flex w-full items-center justify-between gap-3 text-left"
        >
          <div className="flex items-start gap-2.5">
            <Link2 className="mt-0.5 h-4 w-4 shrink-0 text-zinc-400" />
            <div>
              <h2 className="text-sm font-semibold text-zinc-950 dark:text-zinc-50">
                Quick-Launch Triggers
              </h2>
              <p className="mt-0.5 text-xs text-zinc-400 dark:text-zinc-500">
                1-tap deep-links for iOS Back Tap / Shortcuts, Android Routines,
                or NFC wallet stickers.
              </p>
            </div>
          </div>
          <ChevronDown
            className={`h-4 w-4 shrink-0 text-zinc-400 transition-transform duration-150 ${
              showQuickLaunch ? "rotate-180" : ""
            }`}
          />
        </button>

        {showQuickLaunch && (
          <ul className="mt-4 divide-y divide-zinc-100 border-t border-zinc-100 pt-2 dark:divide-zinc-800/70 dark:border-zinc-800/70">
            {[
              {
                key: "log-cash",
                title: "Log Cash",
                subtitle: "Opens Capture pre-selected to your Cash wallet",
                path: "/capture?wallet=cash",
              },
              {
                key: "sync-cash",
                title: "Quick Sync Cash",
                subtitle: "Opens Cash balance reconciliation immediately",
                path: "/wallets?quickSync=cash",
              },
            ].map((item) => {
              const isCopied = copiedKey === item.key;
              return (
                <li
                  key={item.key}
                  className="flex items-center justify-between gap-3 py-3"
                >
                  <div className="min-w-0">
                    <p className="text-xs font-semibold text-zinc-900 dark:text-zinc-100">
                      {item.title}
                    </p>
                    <p className="mt-0.5 truncate font-mono text-[11px] text-zinc-500 dark:text-zinc-400">
                      {item.path}
                    </p>
                    <p className="mt-0.5 text-[11px] text-zinc-400 dark:text-zinc-500">
                      {item.subtitle}
                    </p>
                  </div>

                  <button
                    type="button"
                    onClick={() => handleCopyTriggerUrl(item.key, item.path)}
                    className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-full bg-zinc-100 px-3 text-xs font-medium text-zinc-700 transition-colors hover:bg-zinc-200 hover:text-zinc-950 dark:bg-zinc-800 dark:text-zinc-300 dark:hover:bg-zinc-700 dark:hover:text-white"
                  >
                    {isCopied ? (
                      <>
                        <Check className="h-3.5 w-3.5 text-emerald-500" />
                        <span>Copied</span>
                      </>
                    ) : (
                      <>
                        <Copy className="h-3.5 w-3.5" />
                        <span>Copy</span>
                      </>
                    )}
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </section>

      {/* Privacy & Session */}
      <section className="rounded-3xl bg-white p-6 shadow-[0_1px_3px_rgba(0,0,0,0.03)] dark:bg-[#121215]">
        <div className="flex items-start gap-3">
          <Shield className="mt-0.5 h-4 w-4 text-zinc-400" />
          <div className="flex-1 space-y-1">
            <h2 className="text-sm font-semibold">Privacy &amp; Session</h2>
            <p className="text-xs text-zinc-400 dark:text-zinc-500">
              Signed in as{" "}
              <span className="text-zinc-700 dark:text-zinc-300">
                {data.email}
              </span>
              . Signing out immediately revokes your session and wipes all local
              IndexedDB tables and caches.
            </p>
            <div className="pt-3">
              <SignOutButton userId={data.userId} />
            </div>
          </div>
        </div>
      </section>
    </div>
  );
}
