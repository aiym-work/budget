# Tally — household finance

A free, local-first finance app with a compact income, accounts, and expenses board. It is built with original HTML, CSS, and JavaScript and has no build step. The Supabase JavaScript client is bundled locally.

New installs open with no profiles, accounts, categories, transactions, budgets, or debts. Create a profile in the app and add only the data you want. Earlier installs can use **Settings → Demo data cleanup → Review demo data** once; candidates start unchecked, a local backup is saved before changes, and only selected matches are removed after confirmation. Existing user records are preserved.

## Run in the Cloud environment

```sh
cd /workspace/budget
python3 serve.py --port 4173 --bind 0.0.0.0
```

The server reads `SUPABASE_URL` and `SUPABASE_PUBLISHABLE_KEY` from the environment and serves the browser-safe config at `/supabase-config.js`. Do not put credentials in `supabase-config.js`, `app.js`, or another tracked file. The publishable key is intended for browser use; a Supabase secret or `service_role` key must never be used here.

Without Supabase, the app keeps data in this browser's local storage. With Supabase configured, accounts and preferences are saved to the signed-in member's household.

## Set up the free Supabase project

1. Open the Supabase project dashboard and go to **SQL Editor → New query**.
2. Open `supabase/schema.sql` in this repository, copy the full file into the query, and select **Run**. It creates the household and membership tables, private invite records, audit metadata, RLS policies, and conflict-safe save functions. The older `finance_data` table is retained. Its existing row is returned to its owner for an explicit migration choice; this script does not delete it.
3. In **Authentication → Providers**, enable **Email** and allow email/password sign-in. Keep email confirmation enabled for household accounts. Confirm the first member's email before signing in. The Supabase default email service may have strict testing limits; configure your own SMTP sender in Supabase Auth if confirmation messages do not arrive or you need dependable delivery.
4. In **Authentication → URL Configuration**, set **Site URL** to `https://aiym-work.github.io/budget/` and add `https://aiym-work.github.io/budget/**` to **Redirect URLs**. When testing a Cloud preview, add that preview's exact origin and path pattern too, then remove it when you no longer use that preview.
5. In **Project Settings → API**, copy the **Project URL** and the **publishable key** (`sb_publishable_…`, or the legacy anon public key). Never use the secret key or `service_role` key.
6. For the live GitHub Pages build, open the repository's **Settings → Secrets and variables → Actions** and add repository secrets named `SUPABASE_URL` and `SUPABASE_PUBLISHABLE_KEY`. Enter the values there; do not commit or paste them into source files. The Pages workflow refuses known privileged keys and inserts only these two values into the generated public config.
7. In the application, create the first member's account and confirm the email. In **Settings → Account & sync**, choose **Review data & create**. Compare the device and (if present) earlier personal-cloud copy before selecting which data to share. A local JSON backup is saved before migration.
8. The owner enters the second member's email and creates an invite. Send the one-use code privately. It is bound to that email and expires after seven days. The second person creates their own account using that email, signs in, pastes the code under **Accept an invitation code**, reviews both copies, then confirms. Only two accounts can join one household.
9. Verify both accounts show the same member list. Record an income or expense on one device and wait for the saved status; the other device should update automatically. Use **History** to verify author names and timestamps. A JSON backup can be downloaded or restored in Settings.

The runtime network policy also needs to allow `*.supabase.co` for the current Cloud preview. The Cloud environment change is a draft for review and must be saved/published in environment settings before live connection tests can reach the project.

## Data, privacy, and conflict behavior

- Email/password sessions persist on the device through Supabase Auth.
- A household member can read that household's accounts, categories, budgets, transactions, and other profiles. Direct client writes are denied; authenticated RPCs validate membership and attribute transaction authors on the server.
- Invitation codes are random, single-use, email-bound, and expire after seven days. Only their SHA-256 hashes are stored.
- RLS is enabled on every table. Membership and invite management happens through permission-checked database functions.
- Every budget save carries an expected revision and random mutation ID. This makes retrying a save idempotent and prevents a stale device from overwriting a newer revision. Independent edits are merged; overlapping changes pause sync and preserve the device copy for review.
- App updates and GitHub Pages deployments do not clear browser storage or Supabase rows. Schema setup uses additive/idempotent SQL and does not drop existing finance data. Keep regular JSON backups before major migrations.
- Cloud hydration and restore show a review step. Current local data is backed up before an explicit replacement. The previous personal-cloud row remains available until the user chooses to migrate it.
- JSON backups include profiles, accounts, categories, transactions, debts, budgets, theme, and the selected profile. Report exports support CSV and Excel-compatible `.xls` files, a date range, combined household totals, and per-member totals.
- The project URL and publishable key are public-client configuration. Never place Supabase secret keys, service-role keys, email credentials, or private household data in GitHub.

## GitHub Pages

The workflow in `.github/workflows/pages.yml` publishes the static site to `https://aiym-work.github.io/budget/` on every push to `main`. In the repository, set **Settings → Pages → Build and deployment → Source** to **GitHub Actions**. Repository visibility is not changed by this workflow. After adding the two Actions secrets, run **Actions → Deploy to GitHub Pages → Run workflow** or push to `main`.

## Features

- Income, expenses, transfers, and pointer-based drag-to-add transactions
- Unlimited profiles, accounts, categories, and nested categories
- Custom icons and colors, category budgets, transaction history, CSV import
- Reports, debts, light/dark theme, and KZT default currency
- Household sync, author attribution, date-range CSV/Excel exports, complete JSON backup/restore
- No ads, subscriptions, paid gates, or third-party CDN dependency

Currency selection changes the display unit; it does not convert exchange rates. The bundled Supabase client is `@supabase/supabase-js` 2.120.0, distributed under the MIT License in `vendor/SUPABASE-LICENSE.txt`.
