# Deployment & Environment Setup Guide

**Student Project Hub**
**Target**: Staging & Production Deployment Procedures

---

## 1. Prerequisites
- **Node.js**: v20.x or higher
- **Supabase CLI**: Installed (`npm i -g supabase`)
- **Hosting CLI**: Vercel CLI (`npm i -g vercel`) or Cloudflare Wrangler

---

## 2. Supabase Migration Deployment

### Dry Run Migrations
```bash
supabase db diff --use-migra
```

### Apply Migrations to Remote Project
```bash
supabase link --project-ref <YOUR_STAGING_OR_PROD_PROJECT_ID>
supabase db push
```

---

## 3. Environment Variables Configuration

Set the following variables in the hosting provider dashboard:

```env
# Supabase Configuration
NEXT_PUBLIC_SUPABASE_URL=https://<your-project-ref>.supabase.co
NEXT_PUBLIC_SUPABASE_ANON_KEY=<your-anon-public-key>
SUPABASE_SERVICE_ROLE_KEY=<your-service-role-private-key>

# Institutional Domain & Auth
NEXT_PUBLIC_SITE_URL=https://<your-staging-or-production-domain>
DEMO_ALLOWED_EMAILS=demo.student@gmail.com,demo.faculty@gmail.com
BEFORE_USER_CREATED_HOOK_SECRET=v1,whsec_<generated-secret>
CRON_SECRET=<long-random-server-only-secret>

# AI Model Configuration (Prompt 16)
AI_ENABLED=false
HF_TOKEN=<your-hugging-face-api-token>
HF_MODEL_ID=meta-llama/Llama-3.2-3B-Instruct

# Email Service (Resend)
RESEND_API_KEY=<your-resend-api-key>
EMAIL_FROM="Student Project Hub <noreply@rajalakshmi.edu.in>"

# Push Notifications (VAPID)
NEXT_PUBLIC_VAPID_PUBLIC_KEY=<your-vapid-public-key>
VAPID_PRIVATE_KEY=<your-vapid-private-key>
VAPID_SUBJECT="mailto:admin@rajalakshmi.edu.in"
```

Configure Supabase Authentication → Hooks → Before User Created to call
`https://<your-staging-or-production-domain>/api/auth/hook`. Put the generated
`v1,whsec_...` secret in both Supabase and the server-only
`BEFORE_USER_CREATED_HOOK_SECRET` variable. The app verifies the signed hook
payload. Add the app's exact `/auth/callback` URL to Supabase's redirect allowlist
and use the Supabase callback URI in the Google OAuth client's authorized
redirect URIs. Demo addresses are accepted only when exactly listed and the
runtime is not production.

The Vercel schedules in `vercel.json` call
`/api/cron/graduation-deactivation` at 00:00 UTC on July 1 each year and
`/api/cron/application-file-retention` daily at 02:00 UTC and
`/api/cron/invite-expiration` hourly at minute 0. All endpoints
require a unique `CRON_SECRET` in the hosting environment and accept only
`Authorization: Bearer <CRON_SECRET>`. For non-Vercel hosting, configure
equivalent HTTP GET requests with that header.

---

## 4. Staging Deployment & Verification

1. Deploy application to staging:
   ```bash
   vercel --build-env NEXT_PUBLIC_SITE_URL="https://staging.domain.com"
   ```
2. Execute the smoke test:
   ```bash
   npx tsx scripts/staging-smoke-test.ts https://staging.domain.com
   ```
