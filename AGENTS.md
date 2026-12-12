# Project Guardrails — Cloud Money Tracker PWA

## 1. Tech Stack & Conventions
- Framework: Next.js (App Router, TypeScript strict mode) + Tailwind CSS.
- Backend & Auth: Supabase (PostgreSQL + Auth + Row-Level Security).
- Hosting: Vercel (HTTPS required for PWA).
- Currency: Indonesian Rupiah (IDR / Rp). Store ALL monetary amounts as signed or unsigned BIGINT / INTEGER in Rupiah. NEVER use FLOAT, DOUBLE, or JS floating-point arithmetic for balances.

## 2. Security & Multi-User Isolation (Non-Negotiable)
- Enable PostgreSQL Row-Level Security (RLS) on EVERY user-owned table with strict `auth.uid() = user_id` policies for SELECT, INSERT, UPDATE, and DELETE.
- NEVER trust `user_id` from URL params, query strings, or request bodies; always derive the authenticated user strictly from the verified server-side Supabase session.
- Every authenticated API route or server response returning user financial data MUST set `Cache-Control: private, no-store`.
- Include `robots.txt` disallowing indexing and global `X-Robots-Tag: noindex, nofollow` headers.
- Service Worker must cache static app-shell assets ONLY—never cache private financial API payloads.
- Logging out MUST immediately wipe all local `IndexedDB` tables and browser caches.

## 3. Core Financial Logic Rules
- Wallets support `is_savings_vault` (boolean). Vault wallets count toward Laptop Net Worth but are STRICTLY excluded from Liquid Cash and Daily Safe-to-Spend math.
- Daily Safe-to-Spend uses a two-layer midnight-locked formula:
  1. Lock `daily_allowance` at midnight (`Start-of-Day Free Pool / Math.max(1, days_remaining)`).
  2. Display `remaining_today = daily_allowance - spent_today` in real time.
- Recurring bills support `ceiling_amount`, `actual_paid`, and `start_date` (for scheduled future bills). When `actual_paid < ceiling_amount`, route the unused variance to Savings instead of Daily Safe-to-Spend.
- Transfers move principal neutrally between wallets (`INCOME`, `EXPENSE`, `TRANSFER`), with an optional `transfer_fee` column logged separately into the Leakage Report.
- Expenses support dual-layer tagging (`BASE_NEED` vs. `CONVENIENCE_LEAK`) and an optional `fee_amount` column (e.g., food delivery fees and markups).