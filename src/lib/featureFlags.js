// Build-time feature flags, baked in via Vite's `import.meta.env.VITE_*` at
// Docker build time (see docker-compose.yml / docker-compose.dev.yml build
// args) — same mechanism as VITE_POSTHOG_KEY in lib/analytics.js.

// Membership (prepaid wallet + tiers) is intentionally OFF in production: the
// DB migrations that create the memberships/membership_tiers/
// membership_transactions tables are deliberately not applied there. ON in
// staging. Every membership entry point in the UI must check this before
// rendering or querying.
export const MEMBERSHIP_ENABLED = import.meta.env.VITE_ENABLE_MEMBERSHIP === 'true';

// Customer-to-customer referral rewards (migration-078). Independent of
// MEMBERSHIP_ENABLED — the referral credit ledger has no dependency on the
// membership tables, so it can ship to production on its own timeline.
export const CUSTOMER_REFERRALS_ENABLED = import.meta.env.VITE_ENABLE_CUSTOMER_REFERRALS === 'true';

// Voucher issue/redeem/balance tracking (migration-071), replacing the manual
// Excel workbook. Independent of the other flags. Gate on this before every
// voucher entry point until the migration has been promoted to production.
export const VOUCHER_ENABLED = import.meta.env.VITE_ENABLE_VOUCHERS === 'true';

// Automated customer outreach (win-back / review-request / etc, migrations
// 102-110) — rules, templates, review queue, message log, provider config.
// Not yet launched anywhere; gate every outreach entry point behind this
// until the schema has been promoted to production.
export const OUTREACH_ENABLED = import.meta.env.VITE_ENABLE_OUTREACH === 'true';

// Platform super-admin area for cross-tenant commission/revenue-share
// configuration (migrations 113-117). Gate all platform-admin routes and
// components behind this flag until schema is promoted to production.
export const PLATFORM_ADMIN_ENABLED = import.meta.env.VITE_ENABLE_PLATFORM_ADMIN === 'true';

// Sellable retail product catalog (migrations 188-190) — a product catalog
// staff can both manage and actually sell (own transaction record, not a
// line item on a booking). Independent of the other flags. Gate every
// products entry point behind this until the schema has been promoted to
// production.
export const PRODUCTS_ENABLED = import.meta.env.VITE_ENABLE_PRODUCTS === 'true';

// Named, dated promotional campaigns (migrations 198-204) — client-curated
// events (e.g. "Dashain Offer") linked to specific services/categories,
// surfaced on the website as a banner/popup. Independent of the other
// flags. Gate every campaign entry point behind this until the schema has
// been promoted to production.
export const CAMPAIGNS_ENABLED = import.meta.env.VITE_ENABLE_CAMPAIGNS === 'true';

// Group booking (one checkout, up to 6 people, one shared time slot) — gated while
// it's being verified on staging; the entry-choice screen only renders when this is on.
export const GROUP_BOOKING_ENABLED = import.meta.env.VITE_ENABLE_GROUP_BOOKING === 'true';

// Customer messages inside the Assistant tab (inbox of chats from the spa's sites). UI only on sample data for now:
// no conversation tables yet. Gate the sidebar row and the /messages route behind this.
export const CUSTOMER_MESSAGES_ENABLED = import.meta.env.VITE_ENABLE_CUSTOMER_MESSAGES === 'true';

// Christmas look (Santa cap on the logo + falling snow). Seasonal: turn it off by removing the line from .env.staging / .env.production. Needs no schema.
export const CHRISTMAS_ENABLED = import.meta.env.VITE_ENABLE_CHRISTMAS === 'true';
