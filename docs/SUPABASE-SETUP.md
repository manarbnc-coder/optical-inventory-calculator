# Store accounts: Supabase setup (one time, about 10 minutes)

Until these steps are done, the app works exactly as before: local only, no accounts.

## 1. Create the project
1. Create a free account at https://supabase.com and click **New project**.
2. Choose a **European region** (for example Frankfurt or Paris) and a strong database password. Keep that password for yourself: the app never needs it.

## 2. Create the tables and security rules
1. In the project, open **SQL Editor → New query**.
2. Paste the whole content of [`supabase/schema.sql`](../supabase/schema.sql) and click **Run**.
   It can be run again later without losing data.

## 3. Login settings
Open **Authentication**:
1. **URL Configuration**:
   - **Site URL**: `https://manarbnc-coder.github.io/optical-inventory-calculator/`
   - **Redirect URLs**: add that same address.
2. **Sign In / Providers → Email**: keep **Email** enabled.
   - **Confirm email**: turn it **off** for now (see step 4). Store creation then works immediately.
   - Minimum password length: 8 or more.

## 4. Emails (needed for "Clé oubliée ?")
Supabase's built-in email only sends to members of **your own Supabase team**, and at most 2 emails per hour
([Supabase docs](https://supabase.com/docs/guides/auth/auth-smtp)). For key-reset emails to reach other shops:
1. Create an account with an email sending service that offers SMTP (several have a free tier, for example Brevo or Resend).
2. In Supabase, open **Authentication → Emails → SMTP Settings**, enable **custom SMTP**, and paste the details the service gives you.
3. Then you can turn **Confirm email** back on, if you want each store's email to be checked when it's created.

Without this step, everything else works. Only "Clé oubliée ?" shows a message that email isn't set up.

## 5. Send me two values
Open **Project Settings → API** (or **API Keys**):
- the **Project URL** (`https://xxxx.supabase.co`);
- the **public key**, named *anon* or *publishable* (it starts with `eyJ…` or `sb_publishable_…`).

**Never send the `service_role` / secret key.** The configuration tool refuses it anyway.

I then run `node tools/configure-cloud.mjs <URL> <public key>`, test against your real project, and publish.

## Good to know
- **Free plan pause**: a free project with too little activity for a week is paused. Supabase emails a warning first, and the data is kept; you restore it from the dashboard ([Supabase docs](https://supabase.com/docs/guides/platform/free-project-pausing)). Paid plans are not paused.
- **Who can see a store's data**: anyone with the store name, city and key. The database itself enforces that a store only reads and writes its own rows.
- **Recovery email visibility**: anyone who knows a store's name and city can find out its recovery email (not its key or data). Use the shop's professional email.
