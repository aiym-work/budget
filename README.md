# Tally — personal finance

A free, local-first personal finance app with a simple income, wallets, and expenses board. It uses original HTML, CSS, and JavaScript with no build step. The Supabase JavaScript client is bundled locally, so the UI has no third-party CDN dependency.

## Run locally

Python 3 serves the app and provides a runtime Supabase configuration endpoint:

    cd /workspace/budget
    python3 serve.py --port 4173

Without Supabase settings, Tally works in the browser and stores data in localStorage.

## GitHub Pages deployment

The workflow in `.github/workflows/pages.yml` publishes the static app to `https://aiym-work.github.io/budget/` on every push to `main`. It can also be started manually from the repository's Actions tab. The app and its assets use relative paths so they work under the `/budget/` project-site path.

To enable Pages:

1. Confirm the GitHub plan supports Pages for this repository's current visibility. This repository is private. GitHub Free requires a public repository for Pages; private-repository Pages requires an eligible paid plan. Tally's repository visibility is not changed by this workflow.
2. In the repository, open **Settings → Pages** and set **Build and deployment → Source** to **GitHub Actions**.
3. Open **Actions**, check the **Deploy to GitHub Pages** run, and wait for it to finish. The deployment environment reports the final site URL.

After Pages is enabled, pushes to `main` deploy automatically. The Pages build includes only the app files and bundled client, not the development server or database schema.

## Supabase account sync

The app supports Supabase Auth email/password sign-in, per-user database storage with row-level security, and Realtime updates between devices. A free Supabase project is optional; the app remains local-only until it is configured.

When you are ready to connect a project:

1. In the repository, open **Settings → Secrets and variables → Actions** and add repository secrets named `SUPABASE_URL` and `SUPABASE_PUBLISHABLE_KEY`. The workflow injects them into the static site at build time. A publishable key is intended to be visible to browser users; never use a `service_role` key or Supabase secret key. The build rejects recognized service-role keys.
2. Run `supabase/schema.sql` in the project's SQL editor. It creates one JSON data row per authenticated user, enables row-level security, and adds the table to Supabase Realtime.
3. In Supabase Auth URL settings, set the Site URL to `https://aiym-work.github.io/budget/` and add `https://aiym-work.github.io/budget/**` to the allowed redirect URLs.
4. Re-run the Pages workflow (or push another commit) to rebuild with the project settings.

Without those secrets, the generated config is empty and the Account & sync page remains disabled. No Supabase credentials are committed to the repository.

## Included

- Income, expenses, wallet transfers, and drag-to-add transaction entry
- Reorderable wallets and categories, custom category icons and colors, and subcategories
- Optional category budgets, transaction history, search, and CSV import/export
- Spending reports, six-month charts, debt tracking, multiple profiles, and theme controls
- KZT default, display currency choices, and a responsive layout
- Local browser storage without an account; optional cross-device sync with Supabase

The app has no ads, subscription gates, or paid features. Currency selection changes the display unit; it does not convert exchange rates.

The bundled Supabase client is `@supabase/supabase-js` 2.120.0, distributed under the MIT License in `vendor/SUPABASE-LICENSE.txt`.
