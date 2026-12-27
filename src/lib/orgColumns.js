// The organization columns the whole staff app needs, read ONCE with the profile (AuthContext embeds them) and again by OrgContext.refreshOrg.
// ZNLY-454: one list so the two can never drift apart.
export const ORG_COLUMNS = 'id, name, code, slug, timezone, currency, is_active, settings, industry_type, logo_url, hero_image_url, enforce_staff_availability, allow_staff_overlap, require_customer_phone, multi_service_bookings, extend_by_drag, calendar_color_by_category, class_cancel_hours, class_drop_ins';
// The profile row: who the user is and what they may see (ZNLY-411 access flags come from this same row), plus branch name and org (with industry).
export const PROFILE_SELECT = `id, email, full_name, role, branch_id, is_active, created_at, org_id, login_access, calendar_visibility, can_view_customer_details, can_view_prices, branches!users_branch_id_fkey(name), organizations(${ORG_COLUMNS}, industries(*))`;
