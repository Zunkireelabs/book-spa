import React, { useState, useEffect } from 'react';
import { bookingErrorMessage } from '../bookingErrorMessage';
import { comboLineItems } from '../../../utils/comboLines';
import Button from '../../../components/ui/Button';
import Icon from '../../../components/AppIcon';
import Image from '../../../components/AppImage';
import { createBooking, createBookingGroup, lookupReferrerByPhone, fetchServiceComboComponents } from '../../../services/api';
import { toE164 } from '../../../utils/phone';
import { useResolvedServicePricing } from '../../../hooks/useCustomerServicePricing';
import { formatNPR } from '../../../services/bookingTransformers';

const BookingConfirmation = ({
  orgSlug,
  selectedBranch,
  selectedService,
  selectedDateTime,
  customerInfo,
  genderPreference,
  customerAccountId,
  therapistId = null,
  // Multi-service visits (provider-profile flow) pass the full list; every other
  // caller omits it and takes the single-service path below, unchanged.
  additionalServices = null,
  therapistName = null,
  onConfirmBooking,
  onEditBooking
}) => {
  const [isConfirming, setIsConfirming] = useState(false);
  const [bookingError, setBookingError] = useState(null);
  const [showQRCode, setShowQRCode] = useState(false);

  const formatDateTime = () => {
    if (!selectedDateTime?.date || !selectedDateTime?.time) return '';
    const date = new Date(selectedDateTime.date);
    const dateStr = date.toLocaleDateString('en-GB', {
      weekday: 'long',
      year: 'numeric',
      month: 'long',
      day: 'numeric'
    });
    const timeObj = new Date();
    const [hours, minutes] = selectedDateTime.time.split(':');
    timeObj.setHours(parseInt(hours), parseInt(minutes));
    const timeStr = timeObj.toLocaleTimeString('en-US', {
      hour: 'numeric',
      minute: '2-digit',
      hour12: true
    });
    return dateStr + ' at ' + timeStr;
  };

  const referralSummary = () => {
    if (customerInfo.referralSource === 'client') {
      const name = customerInfo.referralClientName?.trim();
      const dialCode = customerInfo.referralCountryCode || '+977';
      const phone = customerInfo.referralPhone ? `${dialCode} ${customerInfo.referralPhone}` : '';
      return [name, phone].filter(Boolean).join(' · ') || null;
    }
    if (customerInfo.referralSource === 'social_media') {
      return customerInfo.referralSocialPlatform || null;
    }
    if (customerInfo.referralSource === 'staff') {
      return customerInfo.referralStaffName?.trim() || null;
    }
    return null;
  };

  const handleConfirmBooking = async () => {
    setIsConfirming(true);
    setBookingError(null);
    try {
      let referringCustomerId = null;
      let referralSourceDetail = null;

      if (customerInfo.referralSource === 'client') {
        const namePart = customerInfo.referralClientName?.trim() || '';
        const dialCode = customerInfo.referralCountryCode || '+977';
        const referralE164 = toE164(customerInfo.referralPhone, dialCode);
        const phonePart = referralE164 ? `(${referralE164})` : '';
        referralSourceDetail = [namePart, phonePart].filter(Boolean).join(' ') || null;

        if (
          referralE164 &&
          referralE164 !== toE164(customerInfo.phone, customerInfo.phoneCountryCode || '+977')
        ) {
          const { data: referrer } = await lookupReferrerByPhone(orgSlug, customerInfo.referralPhone, dialCode);
          referringCustomerId = referrer?.id || null;
        }
      } else if (customerInfo.referralSource === 'social_media') {
        referralSourceDetail = customerInfo.referralSocialPlatform || null;
      } else if (customerInfo.referralSource === 'staff') {
        referralSourceDetail = customerInfo.referralStaffName?.trim() || null;
      }

      const commonFields = {
        branchId: selectedBranch?.id,
        date: selectedDateTime?.date,
        startTime: selectedDateTime?.time,
        customerName: (customerInfo.firstName + ' ' + customerInfo.lastName).trim(),
        customerEmail: customerInfo.email || null,
        customerPhone: toE164(customerInfo.phone, customerInfo.phoneCountryCode || '+977'),
        customerGender: customerInfo.gender || null,
        specialRequests: customerInfo.specialRequests || null,
        genderPreference: genderPreference || 'no-preference',
        referringCustomerId,
        orgSlug,
        referralSource: customerInfo.referralSource || null,
        referralSourceDetail,
        customerAccountId,
        therapistId,
      };

      // Several services become one back-to-back group booking; a single service takes
      // the original path untouched, so every other tenant's flow is unaffected.
      const isGroup = Array.isArray(additionalServices) && additionalServices.length > 1;

      // ZNLY-182 / ZNLY-570: a combo service books one line per bundled service. The lines are computed here and sent WITH the
      // booking (createBooking comboItems -> migration 481), so a refused line refuses the whole booking: the customer gets the
      // house message and no booking is left without its lines. Not the group path: that is several distinct services back to back.
      // Online customers never get a per-component staff picker: a component flagged default_same_staff inherits the one chosen
      // professional (or stays unassigned when none was chosen); default_same_staff: false stays unassigned for staff to pick later.
      let comboItems = null;
      if (!isGroup && selectedService?.is_combo) {
        const { data: components, error: componentsError } = await fetchServiceComboComponents(selectedService.id);
        if (componentsError) {
          console.error('[BookingConfirmation] fetchServiceComboComponents failed:', componentsError.message);
          setBookingError(bookingErrorMessage(null));
          return;
        }
        comboItems = comboLineItems({
          date: commonFields.date,
          startTime: commonFields.startTime,
          components: (components || []).map((c) => ({
            serviceId: c.serviceId,
            componentId: c.componentId,
            defaultTiming: c.defaultTiming,
            durationMinutes: c.service?.durationMinutes,
            therapistId: c.defaultSameStaff ? (therapistId || null) : null,
          })),
        });
      }

      const { data, error } = isGroup
        ? await createBookingGroup({ ...commonFields, services: additionalServices })
            .then(({ data: groupData, error: groupError }) => ({
              data: groupData ? groupData.bookings[0] : null,
              error: groupError,
            }))
        : await createBooking({ ...commonFields, serviceId: selectedService?.id, comboItems });

      if (error) {
        console.error('[BookingConfirmation] createBooking failed:', error.code, error.message);
        setBookingError(bookingErrorMessage(error));
        return;
      }

      onConfirmBooking({ bookingId: data.booking_number });
    } catch (err) {
      console.error('[BookingConfirmation] unexpected error confirming booking:', err);
      setBookingError('Something went wrong while confirming your booking. Please check your connection and try again.');
    } finally {
      setIsConfirming(false);
    }
  };

  // additionalServices carries the full list for a group booking; every other caller
  // omits it and this falls back to the single selectedService — same shape either way.
  const servicesToShow = (Array.isArray(additionalServices) && additionalServices.length > 0)
    ? additionalServices
    : (selectedService ? [selectedService] : []);
  const pricingItems = servicesToShow.map((s, i) => ({ key: s?.id ?? i, service: s, therapistId }));
  const { perItem: pricedServices, totalLabel } = useResolvedServicePricing(pricingItems);
  const labelFor = (s, i) => pricedServices.find((p) => p.key === (s?.id ?? i))?.label ?? null;
  const stepsFor = (s, i) => pricedServices.find((p) => p.key === (s?.id ?? i))?.steps ?? []; // ZNLY-611: a combo shows one line per step
  const heroService = servicesToShow[0];

  return (
    <div className="space-y-4">
      <div className="relative overflow-hidden rounded-spa-lg shadow-xs">
        <Image src={heroService?.image ?? heroService?.image_url} alt={heroService?.name} className="w-full h-48 object-cover" />
        <div className="absolute inset-0 bg-linear-to-t from-black/60 to-transparent" />
        <div className="absolute bottom-3 left-4">
          <h3 className="font-heading font-bold text-xl text-white">
            {servicesToShow.length > 1 ? `${servicesToShow.length} services` : heroService?.name}
          </h3>
          {servicesToShow.length === 1 && (
            <p className="text-xs text-white/80">{heroService?.duration_minutes ?? heroService?.durationMinutes ?? parseInt(heroService?.duration, 10)} min</p>
          )}
        </div>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <div className="bg-surface rounded-spa-lg border border-border p-5 space-y-4">
          <h3 className="font-heading font-semibold text-text-primary">Your booking</h3>
          <div className="space-y-3">
            <div className="flex justify-between text-sm"><span className="text-text-secondary">Branch</span><span className="font-medium">{selectedBranch?.name}</span></div>
            <div className="flex justify-between text-sm"><span className="text-text-secondary">Date & Time</span><span className="font-medium">{formatDateTime()}</span></div>
            {therapistName && (
              <div className="flex justify-between text-sm"><span className="text-text-secondary">With</span><span className="font-medium">{therapistName}</span></div>
            )}
            {servicesToShow.map((s, i) => (
              <div key={s?.id ?? i} className="space-y-1">
                <div className="flex justify-between text-sm">
                  <span className="text-text-secondary">{s?.name}</span>
                  {labelFor(s, i) != null && <span className="font-medium">{labelFor(s, i)}</span>}
                </div>
                {stepsFor(s, i).map((st) => (
                  <div key={st.key} className="flex justify-between text-xs pl-3">
                    <span className="text-text-tertiary">{st.name}</span>
                    <span className="text-text-secondary">{formatNPR(st.amount)}</span>
                  </div>
                ))}
              </div>
            ))}
            <div className="flex justify-between text-sm pt-2 border-t border-border">
              <span className="text-text-secondary font-medium">Total</span>
              <span className="text-primary font-bold">{totalLabel}</span>
            </div>
          </div>
        </div>

        <div className="bg-surface rounded-spa-lg border border-border p-5 space-y-4">
          <h3 className="font-heading font-semibold text-text-primary">Your details</h3>
          <div className="space-y-3">
            <div className="flex justify-between text-sm"><span className="text-text-secondary">Name</span><span className="font-medium">{customerInfo.firstName} {customerInfo.lastName}</span></div>
            {customerInfo.phone && <div className="flex justify-between text-sm"><span className="text-text-secondary">Phone</span><span className="font-medium">{customerInfo.phoneCountryCode || '+977'} {customerInfo.phone}</span></div>}
            {referralSummary() && (
              <div className="flex justify-between text-sm gap-3">
                <span className="text-text-secondary shrink-0">
                  {customerInfo.referralSource === 'client' ? 'Referred by' : 'How you heard about us'}
                </span>
                <span className="font-medium text-right">{referralSummary()}</span>
              </div>
            )}
          </div>
        </div>
      </div>

      {bookingError && (
        <div className="bg-error/10 border border-error/20 rounded-spa p-4 flex items-center gap-3 text-error">
          <Icon name="AlertCircle" size={18} />
          <p className="text-sm font-medium">{bookingError}</p>
        </div>
      )}

      <div className="flex flex-col sm:flex-row gap-4">
        <Button variant="outline" onClick={() => onEditBooking(1)} iconName="Edit" className="flex-1">Edit booking</Button>
        <Button variant="primary" onClick={handleConfirmBooking} loading={isConfirming} iconName="Check" className="flex-1">
          {isConfirming ? 'Confirming...' : 'Confirm booking'}
        </Button>
      </div>
    </div>
  );
};

export default BookingConfirmation;