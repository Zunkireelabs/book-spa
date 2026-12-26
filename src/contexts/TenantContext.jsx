import React, { createContext, useContext, useState, useEffect } from 'react';
import { useParams } from 'react-router-dom';
import { fetchOrganizationBySlug, fetchBusinessProfile } from '../services/orgLookup';

const TenantContext = createContext(null);

export const useTenant = () => {
  const context = useContext(TenantContext);
  if (!context) {
    throw new Error('useTenant must be used within a TenantProvider');
  }
  return context;
};

export const TenantProvider = ({ children }) => {
  const { orgSlug } = useParams();
  const [org, setOrg] = useState(null);
  const [industry, setIndustry] = useState(null);
  const [profile, setProfile] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);

  useEffect(() => {
    async function loadTenant() {
      if (!orgSlug) {
        setError('No organization specified');
        setLoading(false);
        return;
      }

      setLoading(true);
      setError(null);

      const [{ data, error: fetchError }, businessProfile] = await Promise.all([
        fetchOrganizationBySlug(orgSlug),
        fetchBusinessProfile(orgSlug),
      ]);

      if (fetchError || !data) {
        setError('Organization not found');
        setLoading(false);
        return;
      }

      setOrg(data);
      setIndustry(data.industries || null);
      setProfile(businessProfile);
      setLoading(false);
    }

    loadTenant();
  }, [orgSlug]);

  // Industry-based terminology
  const staffLabel = industry?.staff_label || 'Therapist';
  const staffLabelPlural = industry?.staff_label_plural || 'Therapists';
  const locationLabel = industry?.location_label || 'Room';
  const locationLabelPlural = industry?.location_label_plural || 'Rooms';
  const enableRooms = industry?.enable_rooms !== false;
  const enableStaffGender = industry?.enable_staff_gender !== false;

  // Industry checks
  const isSpa = org?.industry_type === 'spa';
  const isCleaning = org?.industry_type === 'cleaning';
  const isSalon = org?.industry_type === 'salon';
  const isBeauty = org?.industry_type === 'beauty';

  // Booking flow text based on industry
  const getBookingJourneyText = () => {
    if (isCleaning) return 'Complete your cleaning service booking';
    if (isSalon) return 'Complete your salon booking';
    if (isBeauty) return 'Complete your beauty booking';
    return 'Complete your booking';
  };

  const value = {
    // Organization data
    org,
    orgId: org?.id,
    orgName: org?.name,
    orgSlug: org?.slug,
    industryType: org?.industry_type || 'spa',

    // Industry config
    industry,
    staffLabel,
    staffLabelPlural,
    locationLabel,
    locationLabelPlural,
    enableRooms,
    enableStaffGender,

    // Industry checks
    isSpa,
    isCleaning,
    isSalon,
    isBeauty,

    // Helper text
    getBookingJourneyText,

    // Org booking settings
    showStaffSelection: org?.show_staff_selection === true,
    // ZNLY-390: the online form asks for a phone only when the org requires one (default on)
    requireCustomerPhone: org?.require_customer_phone !== false,
    enableStaffRatings: org?.enable_staff_ratings === true,
    // Opposite default from the two toggles above: group booking is already live today
    // for every tenant with the VITE_ENABLE_GROUP_BOOKING env flag on, via no per-org gate
    // at all. Defaulting this to false like the opt-in toggles above would silently take
    // it away from every one of those tenants the moment this setting ships.
    enableGroupBooking: org?.enable_group_booking !== false,
    logoUrl: org?.logo_url || null,
    heroImageUrl: org?.hero_image_url || null,
    orgAbout: profile?.about || '',
    orgAmenities: profile?.amenities || [],
    includedWithVisit: profile?.included_with_visit || [],
    optionalExtras: profile?.optional_extras || [],
    cancellationPolicy: profile?.cancellation_policy || '',

    // Loading state
    loading,
    error,
  };

  return (
    <TenantContext.Provider value={value}>
      {children}
    </TenantContext.Provider>
  );
};

export default TenantContext;
