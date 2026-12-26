// Kept out of services/api.js so the login page can resolve its org without downloading the whole API module (ZNLY-508).
// ZNLY-751: these run before login, so they use the public reads that return named safe fields only, never the organizations table.
import { supabase } from '../lib/supabase';

export async function fetchOrganizationBySlug(slug) {
  try {
    const { data, error } = await supabase.rpc('public_get_studio', { p_org_slug: slug });

    if (error) throw error;
    if (!data) throw new Error('Organization not found');
    return { data, error: null };
  } catch (error) {
    console.error('[API] fetchOrganizationBySlug error:', error.message);
    return { data: null, error };
  }
}

/** About, amenities and policy text for the booking page. Null if the read fails: the page works without them. */
export async function fetchBusinessProfile(slug) {
  const { data, error } = await supabase.rpc('public_get_business_profile', { p_org_slug: slug });
  if (error) console.error('[API] fetchBusinessProfile error:', error.message);
  return data || null;
}
