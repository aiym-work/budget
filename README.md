# Tally — personal finance

A free, local-first personal finance app with a simple income / wallets / expenses board. It uses original HTML, CSS, and JavaScript with no build step. The Supabase JavaScript client is bundled locally, so the UI does not depend on a third-party CDN.

## Run in the cloud workspace

Python 3 is already available in the Cloud environment:

    cd /workspace/budget
    python3 serve.py --port 4173

Open the workspace HTTP preview for port 4173. Without Supabase settings, the prototype works locally in this browser and stores data in localStorage.

## Enable free account sync

1. Create a Supabase project on its free tier.
2. In the Cloud environment settings, set SUPABASE_URL and SUPABASE_PUBLISHABLE_KEY to that project's URL and publishable client key. The publishable key is intended for browser use; never use a service_role key here.
3. Add the project host (for example, project-ref.supabase.co) to the environment's restricted network allowlist.
4. Run supabase/schema.sql in the project's SQL editor. It creates a private JSON data row per authenticated user and enables row-level security.
5. Add the running app origin to Supabase Auth's allowed redirect URLs, then reload Tally and create an account or sign in from Settings → Account & sync.

Tally uses Supabase Auth email/password sign-in. Each authenticated account can read and change only its own finance data through the database's row-level security policy. A returning session loads the cloud copy; when a cloud copy already exists, Tally asks whether to load it or upload the current browser data. The SQL setup also adds the table to Supabase Realtime so open devices can receive updates from one another.

## Included

- Income, expenses, wallet transfers, and drag-to-add transaction entry
- Reorderable wallets and categories, custom category icons and colors, and subcategories
- Optional category budgets, transaction history, search, and CSV import/export
- Spending reports, six-month charts, debt tracking, multiple profiles, and theme controls
- KZT default, display currency choices, and a responsive layout
- Local browser storage without an account; optional cross-device sync with Supabase

The app has no ads, subscription gates, or paid features. Currency selection changes the display unit; the prototype does not convert exchange rates. A separate static host is still needed to make the website publicly available beyond this Cloud environment.

The bundled Supabase client is @supabase/supabase-js 2.120.0, distributed under the MIT License in vendor/SUPABASE-LICENSE.txt.
