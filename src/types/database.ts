// Generated from live Supabase project `personal-money-tracker` (sxnclmistswnqksfuwsa)
// Plus strict domain union types matching PostgreSQL CHECK constraints.

export type Json =
  | string
  | number
  | boolean
  | null
  | { [key: string]: Json | undefined }
  | Json[];

export type WalletType = "BANK" | "E_WALLET" | "CASH";
export type TransactionType = "INCOME" | "EXPENSE" | "TRANSFER";
export type SpendLayer = "BASE_NEED" | "CONVENIENCE_LEAK";
export type EnvelopeType = "RESETTING_BUFFER" | "HARD_CAP" | "SINKING_FUND";
export type BillStatus = "UPCOMING" | "PAID" | "SKIPPED";
export type SweepMode = "RINGFENCE" | "INSTANT_VAULT";
export type SweepStatus = "RINGFENCED" | "TRANSFERRED" | "DISMISSED";

export type Database = {
  __InternalSupabase: {
    PostgrestVersion: "17.1";
  };
  public: {
    Tables: {
      bill_instances: {
        Row: {
          actual_paid: number | null;
          ceiling_amount: number;
          created_at: string;
          cycle_key: string;
          due_date: string;
          id: string;
          paid_at: string | null;
          paid_transaction_id: string | null;
          recurring_bill_id: string;
          status: string;
          updated_at: string;
          user_id: string;
          variance_amount: number;
        };
        Insert: {
          actual_paid?: number | null;
          ceiling_amount: number;
          created_at?: string;
          cycle_key: string;
          due_date: string;
          id?: string;
          paid_at?: string | null;
          paid_transaction_id?: string | null;
          recurring_bill_id: string;
          status?: string;
          updated_at?: string;
          user_id: string;
          variance_amount?: number;
        };
        Update: {
          actual_paid?: number | null;
          ceiling_amount?: number;
          created_at?: string;
          cycle_key?: string;
          due_date?: string;
          id?: string;
          paid_at?: string | null;
          paid_transaction_id?: string | null;
          recurring_bill_id?: string;
          status?: string;
          updated_at?: string;
          user_id?: string;
          variance_amount?: number;
        };
        Relationships: [
          {
            foreignKeyName: "bill_instances_recurring_bill_id_fkey";
            columns: ["recurring_bill_id"];
            isOneToOne: false;
            referencedRelation: "recurring_bills";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "fk_bill_instances_paid_transaction";
            columns: ["paid_transaction_id"];
            isOneToOne: false;
            referencedRelation: "transactions";
            referencedColumns: ["id"];
          },
        ];
      };
      categories: {
        Row: {
          created_at: string;
          default_spend_layer: string | null;
          icon: string | null;
          id: string;
          is_system: boolean;
          name: string;
          updated_at: string;
          user_id: string;
        };
        Insert: {
          created_at?: string;
          default_spend_layer?: string | null;
          icon?: string | null;
          id?: string;
          is_system?: boolean;
          name: string;
          updated_at?: string;
          user_id: string;
        };
        Update: {
          created_at?: string;
          default_spend_layer?: string | null;
          icon?: string | null;
          id?: string;
          is_system?: boolean;
          name?: string;
          updated_at?: string;
          user_id?: string;
        };
        Relationships: [];
      };
      daily_snapshots: {
        Row: {
          created_at: string;
          cycle_end_date: string;
          cycle_key: string;
          daily_allowance: number;
          days_remaining: number;
          id: string;
          snapshot_date: string;
          start_envelopes_reserve: number;
          start_liquid_cash: number;
          start_of_day_free_pool: number;
          start_ringfenced_savings: number;
          start_unpaid_bills_reserve: number;
          updated_at: string;
          user_id: string;
        };
        Insert: {
          created_at?: string;
          cycle_end_date: string;
          cycle_key: string;
          daily_allowance: number;
          days_remaining: number;
          id?: string;
          snapshot_date: string;
          start_envelopes_reserve: number;
          start_liquid_cash: number;
          start_of_day_free_pool: number;
          start_ringfenced_savings: number;
          start_unpaid_bills_reserve: number;
          updated_at?: string;
          user_id: string;
        };
        Update: {
          created_at?: string;
          cycle_end_date?: string;
          cycle_key?: string;
          daily_allowance?: number;
          days_remaining?: number;
          id?: string;
          snapshot_date?: string;
          start_envelopes_reserve?: number;
          start_liquid_cash?: number;
          start_of_day_free_pool?: number;
          start_ringfenced_savings?: number;
          start_unpaid_bills_reserve?: number;
          updated_at?: string;
          user_id?: string;
        };
        Relationships: [];
      };
      envelopes: {
        Row: {
          created_at: string;
          envelope_type: string;
          id: string;
          is_active: boolean;
          monthly_allocation: number;
          name: string;
          rollover_unused_to_savings: boolean;
          sort_order: number;
          updated_at: string;
          user_id: string;
        };
        Insert: {
          created_at?: string;
          envelope_type: string;
          id?: string;
          is_active?: boolean;
          monthly_allocation: number;
          name: string;
          rollover_unused_to_savings?: boolean;
          sort_order?: number;
          updated_at?: string;
          user_id: string;
        };
        Update: {
          created_at?: string;
          envelope_type?: string;
          id?: string;
          is_active?: boolean;
          monthly_allocation?: number;
          name?: string;
          rollover_unused_to_savings?: boolean;
          sort_order?: number;
          updated_at?: string;
          user_id?: string;
        };
        Relationships: [];
      };
      push_subscriptions: {
        Row: {
          auth: string;
          created_at: string;
          endpoint: string;
          id: string;
          p256dh: string;
          updated_at: string;
          user_agent: string | null;
          user_id: string;
        };
        Insert: {
          auth: string;
          created_at?: string;
          endpoint: string;
          id?: string;
          p256dh: string;
          updated_at?: string;
          user_agent?: string | null;
          user_id: string;
        };
        Update: {
          auth?: string;
          created_at?: string;
          endpoint?: string;
          id?: string;
          p256dh?: string;
          updated_at?: string;
          user_agent?: string | null;
          user_id?: string;
        };
        Relationships: [];
      };
      quick_presets: {
        Row: {
          amount: number;
          category_id: string | null;
          created_at: string;
          envelope_id: string | null;
          fee_amount: number;
          id: string;
          label: string;
          sort_order: number;
          spend_layer: string;
          updated_at: string;
          user_id: string;
          wallet_id: string | null;
        };
        Insert: {
          amount: number;
          category_id?: string | null;
          created_at?: string;
          envelope_id?: string | null;
          fee_amount?: number;
          id?: string;
          label: string;
          sort_order?: number;
          spend_layer: string;
          updated_at?: string;
          user_id: string;
          wallet_id?: string | null;
        };
        Update: {
          amount?: number;
          category_id?: string | null;
          created_at?: string;
          envelope_id?: string | null;
          fee_amount?: number;
          id?: string;
          label?: string;
          sort_order?: number;
          spend_layer?: string;
          updated_at?: string;
          user_id?: string;
          wallet_id?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: "quick_presets_category_id_fkey";
            columns: ["category_id"];
            isOneToOne: false;
            referencedRelation: "categories";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "quick_presets_envelope_id_fkey";
            columns: ["envelope_id"];
            isOneToOne: false;
            referencedRelation: "envelopes";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "quick_presets_wallet_id_fkey";
            columns: ["wallet_id"];
            isOneToOne: false;
            referencedRelation: "wallets";
            referencedColumns: ["id"];
          },
        ];
      };
      recurring_bills: {
        Row: {
          billing_day: number;
          category_id: string | null;
          ceiling_amount: number;
          created_at: string;
          default_wallet_id: string | null;
          end_date: string | null;
          id: string;
          is_active: boolean;
          is_auto_debit: boolean;
          is_variable: boolean;
          name: string;
          start_date: string;
          updated_at: string;
          user_id: string;
        };
        Insert: {
          billing_day: number;
          category_id?: string | null;
          ceiling_amount: number;
          created_at?: string;
          default_wallet_id?: string | null;
          end_date?: string | null;
          id?: string;
          is_active?: boolean;
          is_auto_debit?: boolean;
          is_variable?: boolean;
          name: string;
          start_date?: string;
          updated_at?: string;
          user_id: string;
        };
        Update: {
          billing_day?: number;
          category_id?: string | null;
          ceiling_amount?: number;
          created_at?: string;
          default_wallet_id?: string | null;
          end_date?: string | null;
          id?: string;
          is_active?: boolean;
          is_auto_debit?: boolean;
          is_variable?: boolean;
          name?: string;
          start_date?: string;
          updated_at?: string;
          user_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "recurring_bills_category_id_fkey";
            columns: ["category_id"];
            isOneToOne: false;
            referencedRelation: "categories";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "recurring_bills_default_wallet_id_fkey";
            columns: ["default_wallet_id"];
            isOneToOne: false;
            referencedRelation: "wallets";
            referencedColumns: ["id"];
          },
        ];
      };
      savings_sweeps: {
        Row: {
          amount: number;
          bill_instance_id: string | null;
          created_at: string;
          dismissed_at: string | null;
          envelope_id: string | null;
          id: string;
          status: string;
          transfer_transaction_id: string | null;
          transferred_at: string | null;
          updated_at: string;
          user_id: string;
        };
        Insert: {
          amount: number;
          bill_instance_id?: string | null;
          created_at?: string;
          dismissed_at?: string | null;
          envelope_id?: string | null;
          id?: string;
          status?: string;
          transfer_transaction_id?: string | null;
          transferred_at?: string | null;
          updated_at?: string;
          user_id: string;
        };
        Update: {
          amount?: number;
          bill_instance_id?: string | null;
          created_at?: string;
          dismissed_at?: string | null;
          envelope_id?: string | null;
          id?: string;
          status?: string;
          transfer_transaction_id?: string | null;
          transferred_at?: string | null;
          updated_at?: string;
          user_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "savings_sweeps_bill_instance_id_fkey";
            columns: ["bill_instance_id"];
            isOneToOne: false;
            referencedRelation: "bill_instances";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "savings_sweeps_envelope_id_fkey";
            columns: ["envelope_id"];
            isOneToOne: false;
            referencedRelation: "envelopes";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "savings_sweeps_transfer_transaction_id_fkey";
            columns: ["transfer_transaction_id"];
            isOneToOne: false;
            referencedRelation: "transactions";
            referencedColumns: ["id"];
          },
        ];
      };
      transactions: {
        Row: {
          affects_daily_meter: boolean;
          amount: number;
          bill_instance_id: string | null;
          category_id: string | null;
          client_mutation_id: string | null;
          created_at: string;
          destination_wallet_id: string | null;
          envelope_id: string | null;
          fee_amount: number;
          id: string;
          is_reconciliation: boolean;
          note: string | null;
          occurred_at: string;
          spend_layer: string | null;
          transfer_fee: number;
          type: string;
          updated_at: string;
          user_id: string;
          wallet_id: string;
        };
        Insert: {
          affects_daily_meter?: boolean;
          amount: number;
          bill_instance_id?: string | null;
          category_id?: string | null;
          client_mutation_id?: string | null;
          created_at?: string;
          destination_wallet_id?: string | null;
          envelope_id?: string | null;
          fee_amount?: number;
          id?: string;
          is_reconciliation?: boolean;
          note?: string | null;
          occurred_at?: string;
          spend_layer?: string | null;
          transfer_fee?: number;
          type: string;
          updated_at?: string;
          user_id: string;
          wallet_id: string;
        };
        Update: {
          affects_daily_meter?: boolean;
          amount?: number;
          bill_instance_id?: string | null;
          category_id?: string | null;
          client_mutation_id?: string | null;
          created_at?: string;
          destination_wallet_id?: string | null;
          envelope_id?: string | null;
          fee_amount?: number;
          id?: string;
          is_reconciliation?: boolean;
          note?: string | null;
          occurred_at?: string;
          spend_layer?: string | null;
          transfer_fee?: number;
          type?: string;
          updated_at?: string;
          user_id?: string;
          wallet_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "transactions_bill_instance_id_fkey";
            columns: ["bill_instance_id"];
            isOneToOne: false;
            referencedRelation: "bill_instances";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "transactions_category_id_fkey";
            columns: ["category_id"];
            isOneToOne: false;
            referencedRelation: "categories";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "transactions_destination_wallet_id_fkey";
            columns: ["destination_wallet_id"];
            isOneToOne: false;
            referencedRelation: "wallets";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "transactions_envelope_id_fkey";
            columns: ["envelope_id"];
            isOneToOne: false;
            referencedRelation: "envelopes";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "transactions_wallet_id_fkey";
            columns: ["wallet_id"];
            isOneToOne: false;
            referencedRelation: "wallets";
            referencedColumns: ["id"];
          },
        ];
      };
      user_settings: {
        Row: {
          bill_variance_sweep_mode: string;
          created_at: string;
          cycle_start_day: number;
          daily_reminder_enabled: boolean;
          daily_reminder_time_wib: string;
          default_savings_vault_id: string | null;
          last_reminded_wib_date: string | null;
          timezone: string;
          updated_at: string;
          user_id: string;
        };
        Insert: {
          bill_variance_sweep_mode?: string;
          created_at?: string;
          cycle_start_day?: number;
          daily_reminder_enabled?: boolean;
          daily_reminder_time_wib?: string;
          default_savings_vault_id?: string | null;
          last_reminded_wib_date?: string | null;
          timezone?: string;
          updated_at?: string;
          user_id: string;
        };
        Update: {
          bill_variance_sweep_mode?: string;
          created_at?: string;
          cycle_start_day?: number;
          daily_reminder_enabled?: boolean;
          daily_reminder_time_wib?: string;
          default_savings_vault_id?: string | null;
          last_reminded_wib_date?: string | null;
          timezone?: string;
          updated_at?: string;
          user_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "user_settings_default_savings_vault_id_fkey";
            columns: ["default_savings_vault_id"];
            isOneToOne: false;
            referencedRelation: "wallets";
            referencedColumns: ["id"];
          },
        ];
      };
      wallets: {
        Row: {
          created_at: string;
          current_balance: number;
          id: string;
          is_archived: boolean;
          is_savings_vault: boolean;
          name: string;
          sort_order: number;
          updated_at: string;
          user_id: string;
          wallet_type: string;
        };
        Insert: {
          created_at?: string;
          current_balance?: number;
          id?: string;
          is_archived?: boolean;
          is_savings_vault?: boolean;
          name: string;
          sort_order?: number;
          updated_at?: string;
          user_id: string;
          wallet_type: string;
        };
        Update: {
          created_at?: string;
          current_balance?: number;
          id?: string;
          is_archived?: boolean;
          is_savings_vault?: boolean;
          name?: string;
          sort_order?: number;
          updated_at?: string;
          user_id?: string;
          wallet_type?: string;
        };
        Relationships: [];
      };
    };
    Views: {
      [_ in never]: never;
    };
    Functions: {
      confirm_savings_sweep_atomic: {
        Args: {
          p_client_mutation_id?: string;
          p_occurred_at?: string;
          p_source_wallet_id: string;
          p_sweep_id: string;
          p_transfer_fee?: number;
          p_vault_wallet_id: string;
        };
        Returns: Database["public"]["Tables"]["savings_sweeps"]["Row"];
      };
      create_transaction_atomic: {
        Args: {
          p_affects_daily_meter?: boolean;
          p_amount: number;
          p_category_id?: string;
          p_client_mutation_id?: string;
          p_destination_wallet_id?: string;
          p_envelope_id?: string;
          p_fee_amount?: number;
          p_note?: string;
          p_occurred_at?: string;
          p_spend_layer?: string;
          p_transfer_fee?: number;
          p_type: string;
          p_wallet_id: string;
        };
        Returns: Database["public"]["Tables"]["transactions"]["Row"];
      };
      delete_transaction_atomic: {
        Args: { p_transaction_id: string };
        Returns: boolean;
      };
      dismiss_savings_sweep_atomic: {
        Args: { p_sweep_id: string };
        Returns: Database["public"]["Tables"]["savings_sweeps"]["Row"];
      };
      ensure_daily_snapshot: {
        Args: { p_force_recalculate?: boolean };
        Returns: Database["public"]["Tables"]["daily_snapshots"]["Row"];
      };
      ensure_user_bootstrap: {
        Args: Record<PropertyKey, never>;
        Returns: Database["public"]["Tables"]["user_settings"]["Row"];
      };
      get_budget_cycle_bounds: {
        Args: { p_cycle_start_day?: number; p_date: string };
        Returns: {
          cycle_end_date: string;
          cycle_key: string;
          cycle_start_date: string;
        }[];
      };
      get_wib_today: {
        Args: Record<PropertyKey, never>;
        Returns: string;
      };
      pay_recurring_bill_atomic: {
        Args: {
          p_actual_paid: number;
          p_bill_instance_id: string;
          p_category_id?: string;
          p_client_mutation_id?: string;
          p_fee_amount?: number;
          p_note?: string;
          p_occurred_at?: string;
          p_sweep_mode?: string;
          p_vault_wallet_id?: string;
          p_wallet_id: string;
        };
        Returns: Database["public"]["Tables"]["bill_instances"]["Row"];
      };
      reconcile_wallet_atomic: {
        Args: {
          p_actual_balance: number;
          p_affects_daily_meter?: boolean;
          p_client_mutation_id?: string;
          p_envelope_id?: string;
          p_note?: string;
          p_occurred_at?: string;
          p_wallet_id: string;
        };
        Returns: Database["public"]["Tables"]["transactions"]["Row"] | null;
      };
      resolve_bill_due_date: {
        Args: {
          p_billing_day: number;
          p_cycle_end: string;
          p_cycle_start: string;
        };
        Returns: string;
      };
    };
    Enums: {
      [_ in never]: never;
    };
    CompositeTypes: {
      [_ in never]: never;
    };
  };
};

export type Tables<T extends keyof Database["public"]["Tables"]> =
  Database["public"]["Tables"][T]["Row"];

export type WalletRow = Tables<"wallets">;
export type UserSettingsRow = Tables<"user_settings">;
export type CategoryRow = Tables<"categories">;
export type EnvelopeRow = Tables<"envelopes">;
export type RecurringBillRow = Tables<"recurring_bills">;
export type BillInstanceRow = Tables<"bill_instances">;
export type TransactionRow = Tables<"transactions">;
export type SavingsSweepRow = Tables<"savings_sweeps">;
export type DailySnapshotRow = Tables<"daily_snapshots">;
export type QuickPresetRow = Tables<"quick_presets">;
export type PushSubscriptionRow = Tables<"push_subscriptions">;
