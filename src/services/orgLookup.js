// Kept out of services/api.js so the login page can resolve its org without downloading the whole API module (ZNLY-508).
import { supabase } from '../lib/supabase';

export async function fetchOrganizationBySlug(slug) {
  try {
    const { data, error } = await supabase
      .from('organizations')
      .select(`
        id,
        name,
        code,
        slug,
        owner_email,
        timezone,
        currency,
        industry_type,
        is_active,
        settings,
        logo_url,
        hero_image_url,
        require_customer_phone,
        industries (
          id,
          name,
          staff_label,
          staff_label_plural,
          location_label,
          location_label_plural,
          enable_rooms,
          enable_staff_gender,
          default_categories
        )
      `)
      .eq('slug', slug)
      .eq('is_active', true)
      .single();

    if (error) throw error;
    return { data, error: null };
  } catch (error) {
    console.error('[API] fetchOrganizationBySlug error:', error.message);
    return { data: null, error };
  }
}
