// Kept out of services/api.js so the login page can resolve its org without downloading the whole API module (ZNLY-508).
// ZNLY-751: these run before login, so they use the public read that returns named safe fields only, never the organizations table.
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
