# CoCoin — household finance

A free, local-first finance app with a compact income, accounts, and expenses board. It is built with original HTML, CSS, and JavaScript and has no build step. The Supabase JavaScript client is bundled locally.

New installs open with no profiles, accounts, categories, transactions, budgets, or debts. Create a profile in the app and add only the data you want. Earlier installs can use **Settings → Demo data cleanup → Review demo data** once; candidates start unchecked, a local backup is saved before changes, and only selected matches are removed after confirmation. Existing user records are preserved.

## Run in the Cloud environment

```sh
cd /workspace/budget
python3 serve.py --port 4173 --bind 0.0.0.0
```

The server reads `SUPABASE_URL` and `SUPABASE_PUBLISHABLE_KEY` from the environment and serves the browser-safe config at `/supabase-config.js`. Do not put credentials in `supabase-config.js`, `app.js`, or another tracked file. The publishable key is intended for browser use; a Supabase secret or `service_role` key must never be used here.

Without Supabase, the app keeps data in this browser's local storage. With Supabase configured, all profile data is saved to the signed-in member's household. Pending household writes are stored locally with their original mutation id and revision before sending; retries are idempotent, and independent edits merge. Conflicting edits pause for review instead of silently replacing data. Browser storage is requested as persistent where supported. The app shell is cached as a PWA; private Supabase API responses are never placed in the service worker cache.

## Set up the free Supabase project

1. Open the Supabase project dashboard and go to **SQL Editor → New query**.
2. Open `supabase/schema.sql` in this repository, copy the full file into the query, and select **Run**. It creates the household and membership tables, private invite records, audit metadata, RLS policies, and conflict-safe save functions. The older `finance_data` table is retained. Its existing row is returned to its owner for an explicit migration choice; this script does not delete it.
3. In **Authentication → Providers**, enable **Email** and allow email/password sign-in. Keep email confirmation enabled for household accounts. Confirm the first member's email before signing in. The Supabase default email service may have strict testing limits; configure your own SMTP sender in Supabase Auth if confirmation messages do not arrive or you need dependable delivery.
4. In **Authentication → URL Configuration**, set **Site URL** to `https://aiym-work.github.io/budget/` and add `https://aiym-work.github.io/budget/**` to **Redirect URLs**. When testing a Cloud preview, add that preview's exact origin and path pattern too, then remove it when you no longer use that preview.
5. In **Project Settings → API**, copy the **Project URL** and the **publishable key** (`sb_publishable_…`, or the legacy anon public key). Never use the secret key or `service_role` key.
6. For the live GitHub Pages build, open the repository's **Settings → Secrets and variables → Actions** and add repository secrets named `SUPABASE_URL` and `SUPABASE_PUBLISHABLE_KEY`. Enter the values there; do not commit or paste them into source files. The Pages workflow refuses known privileged keys and inserts only the browser-safe project URL and publishable key into the generated public config. A successful build requires both values.
7. In the application, create the first member's account and confirm the email. In **Settings → Account & sync**, choose **Review data & create**. Compare the device and (if present) earlier personal-cloud copy before selecting which data to share. A local JSON backup is saved before migration.
8. The owner enters the second member's email and creates an invite. Send the one-use code privately. It is bound to that email and expires after seven days. The second person creates their own account using that email, signs in, pastes the code under **Accept an invitation code**, reviews both copies, then confirms. Only two accounts can join one household.
9. Verify both accounts show the same two-member list. Record an income, expense, and transfer on one device and check the other device receives them. In **History**, verify the author and timestamp. Sign out and back in on each device to verify remembered sessions. An owner can invite exactly one other account.

### Apply the Trash and recovery update

To enable shared Trash, server-stamped deletion authors, stale-device protection, and automatic permanent cleanup, rerun the **complete current** `supabase/schema.sql` in **SQL Editor → New query → Run** after the application update. It uses `CREATE OR REPLACE`, `CREATE TABLE IF NOT EXISTS`, and named policy replacement; it does not delete household rows or financial data. The additional `purge_expired_household_trash()` function removes expired Trash contents while retaining minimal ID tombstones, and an idempotent `pg_cron` job runs hourly. Supabase Free supports the required `pg_cron` extension. If the editor reports that `pg_cron` cannot be enabled, keep Trash records recoverable and ask the project owner to enable the `pg_cron` extension in **Database → Extensions** before rerunning the SQL. Do not manually delete records to work around that error.

The Cloud environment also needs outbound access to `*.supabase.co` for live connection testing. A network-access draft is saved for review; open Cloud environment settings, save the draft, and publish the environment before testing the preview against Supabase.

## Data, privacy, and conflict behavior

- Email/password sessions persist on the device through Supabase Auth.
- A household member can read that household's accounts, categories, budgets, transactions, and other profiles. Direct client writes are denied; authenticated RPCs validate membership and attribute transaction authors on the server.
- Invitation codes are random, single-use, email-bound, and expire after seven days. Only their SHA-256 hashes are stored.
- RLS is enabled on every table. Membership and invite management happens through permission-checked database functions.
- Every budget save carries an expected revision and random mutation ID. The request is written to the browser outbox before sending, making retries idempotent across reloads and preventing a stale device from overwriting a newer revision. Independent edits are merged; overlapping changes pause sync and preserve the device copy for review.
- The Dashboard Income total and income-source amounts show income received in the selected period. Dragging an income source to an account creates one income transaction and adds that amount to the account balance. Account expenses change the account and expense total; account-to-account transfers affect neither income nor expenses. Existing income allocations remain saved as transfers and keep their current balances; the app does not rewrite or reconcile older records.
- Transaction dates use the device's local calendar day. Future-dated entries created or explicitly rescheduled in the current version are marked Planned and keep their account effects pending until their date arrives. Their date and pending-effect marker are saved with the normal transaction record, so no SQL migration is needed. Older future-dated records without this marker retain their existing balance treatment unless a user explicitly edits and saves their date.
- App updates and GitHub Pages deployments do not clear browser storage or Supabase rows. Schema setup uses additive/idempotent SQL and does not drop existing finance data. Keep regular JSON backups before major migrations.
- Cloud hydration and restore show a review step. Current local data is backed up before an explicit replacement. The previous personal-cloud row remains available until the user chooses to migrate it.
- In **Settings → Data & Backup**, export a true `.xlsx` workbook for a date range or the entire history. It has separate Transactions, Accounts, Categories, Income, Expenses, Budgets, Debts, and Monthly Statistics sheets. Export first attempts to save queued household changes and refresh from Supabase; offline, it exports the complete current local copy.
- JSON backups include all profiles and app settings, plus accounts, categories/subcategories, transactions and audit details, debts, balances, legacy budget defaults, and per-month budget overrides. Restore validates the data and waits for confirmation, saving the current copy before replacement. An invalid file is never imported.
- Income and expense transaction windows show a parent category's subcategories, **None**, and **＋ Add**; quick drag transactions also accept an optional comment. Parent details show each subcategory's share, amount, and expandable transaction history. Subcategories use the existing category archive and 30-day Trash flows, including linked transaction restoration.
- Expense budgets have a calendar-month selector, per-category and optional subcategory limits, and an opt-in copy from the prior month. Existing `budget` values remain the fallback for months without an override. Summary spending and reports count each transaction once even when subcategory limits are shown alongside a parent limit.
- Tapping an income source, account, or expense category opens its detail view with its balance or selected-period total, date range, search, filters, history, edit, and add actions. Dragging continues to use the pointer gesture and quick amount keypad.
- Every transaction row in History and item details opens a prefilled editor for amount, local date, account, category, and comment. Saving keeps its ID, original author, and creation time, and records a separate editor and edit time; the existing transaction Trash action remains available in the editor.
- The category and account editors share a searchable, scrollable icon library. Selecting an icon or color updates only that item's existing settings and syncs with the regular profile save.
- Categories and accounts can be reordered in their separate management modes. Archive hides an item from new transactions and the dashboard while retaining its balance, budget, and transaction references; restore makes it available again. Delete opens a consequence review, then moves the record and affected transactions to shared Trash for 30 days. Restore reinstates the complete group and recalculates balances. The hourly database job purges expired contents and retains only minimal anti-resurrection tombstones.
- **Settings → Trash** lists deleted groups, the deleting household member, deletion time, and recovery deadline. The Excel export includes a separate **Deleted items** sheet for recoverable groups; complete JSON backups include recoverable Trash and minimal tombstones for expired records.
- Offline entry is saved to this browser and a queued retry syncs when internet returns. The Settings status uses **Saved**, **Offline**, **Pending**, or **Sync failed**. The app shell supports install and offline launch after its first online load.
- The project URL and publishable key are public-client configuration. Never place Supabase secret keys, service-role keys, email credentials, or private household data in GitHub.

## GitHub Pages

The workflow in `.github/workflows/pages.yml` publishes the static site to `https://aiym-work.github.io/budget/` on every push to `main`. In the repository, set **Settings → Pages → Build and deployment → Source** to **GitHub Actions**. Repository visibility is not changed by this workflow. After adding the two Actions secrets, run **Actions → Deploy to GitHub Pages → Run workflow** or push to `main`.

## Features

- Income, expenses, transfers, and pointer-based drag-to-add transactions
- Unlimited profiles, accounts, categories, and nested categories
- Custom icons and colors, monthly category budgets, subcategories, transaction history, CSV import
- Reports, debts, light/dark theme, and KZT default currency
- Household sync, author attribution, retry-safe offline queue, date-range or full-history CSV/`.xlsx` exports, complete JSON backup/restore, installable offline PWA
- No ads, subscriptions, paid gates, or third-party CDN dependency

Currency selection changes the display unit; it does not convert exchange rates. The bundled Supabase client is `@supabase/supabase-js` 2.120.0, distributed under the MIT License in `vendor/SUPABASE-LICENSE.txt`.
