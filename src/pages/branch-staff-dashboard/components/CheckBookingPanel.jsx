import { friendlyError } from '../../../utils/friendlyError';
import React, { useRef, useState } from 'react';
import Icon from '../../../components/AppIcon';
import BookingSearch from '../../booking-management-portal/components/BookingSearch';
import BookingCard from '../../booking-management-portal/components/BookingCard';
import BookingHistory from '../../booking-management-portal/components/BookingHistory';
import StaffReschedulePanel from './StaffReschedulePanel';
import ConfirmDialog from '../../../components/ui/ConfirmDialog';
import { searchBookings, updateBookingStatus, rescheduleBooking } from '../../../services/api';
import { transformBookings, toDbStatus } from '../../../services/bookingTransformers';
import { useIndustry } from '../../../hooks/useIndustry';

const CheckBookingPanel = ({ branchId }) => {
  const { staffLabel } = useIndustry();
  const [currentBooking, setCurrentBooking] = useState(null);
  const [bookingHistory, setBookingHistory] = useState([]);
  const [isSearching, setIsSearching] = useState(false);
  const [searchPerformed, setSearchPerformed] = useState(false);
  const [showRescheduleModal, setShowRescheduleModal] = useState(false);
  const [selectedBooking, setSelectedBooking] = useState(null);
  const [pendingCancel, setPendingCancel] = useState(null);
  const [notification, setNotification] = useState(null);

  const showNotification = (message, type) => {
    setNotification({ message, type });
    setTimeout(() => setNotification(null), 5000);
  };

  // Last request wins: a slower earlier search must not overwrite a newer one (ZNLY-561).
  const reqRef = useRef(0);

  const handleSearch = async (query) => {
    const req = ++reqRef.current;
    setIsSearching(true);
    setSearchPerformed(true);

    try {
      const result = await searchBookings(branchId, query);
      if (req !== reqRef.current) return;

      if (result.error) {
        showNotification('Failed to search bookings. Please try again.', 'error');
        setCurrentBooking(null);
        setBookingHistory([]);
      } else if (result.data && result.data.length > 0) {
        const transformed = transformBookings(result.data);
        setCurrentBooking(transformed[0]);
        setBookingHistory(transformed.slice(1));
      } else {
        setCurrentBooking(null);
        setBookingHistory([]);
      }
    } catch (error) {
      if (req === reqRef.current) showNotification('Failed to search booking. Please try again.', 'error');
    } finally {
      if (req === reqRef.current) setIsSearching(false);
    }
  };

  const handleReschedule = (booking) => {
    setSelectedBooking(booking);
    setShowRescheduleModal(true);
  };

  const handleCancel = async (booking, reason) => {
    const dbStatus = toDbStatus('cancelled');
    const result = await updateBookingStatus({ bookingId: booking.bookingId, newStatus: dbStatus, reason });

    if (result.error) {
      showNotification(friendlyError(result.error, 'Failed to cancel booking.'), 'error');
    } else {
      showNotification('Booking cancelled successfully.', 'success');
      setCurrentBooking(prev => prev ? { ...prev, status: 'cancelled' } : null);
    }
    setPendingCancel(null);
  };

  const handleRescheduleConfirm = async ({ bookingId, newDate, newStartTime }) => {
    const result = await rescheduleBooking({ bookingId, newDate, newStartTime });

    if (result.error) {
      return result; // StaffReschedulePanel displays the error
    }

    // rescheduleBooking returns only the new times: merge them, keep the rest of the card (ZNLY-567).
    const { bookingDate, startTime, endTime } = result.data || {};
    if (bookingDate) {
      setCurrentBooking(prev => prev && { ...prev, date: bookingDate, time: startTime?.slice(0, 5) || '', startTime, endTime });
    }
    showNotification('Booking rescheduled successfully!', 'success');
    return result;
  };

  const getNotificationIcon = (type) => {
    switch (type) {
      case 'success': return 'CheckCircle';
      case 'error': return 'XCircle';
      case 'warning': return 'AlertTriangle';
      default: return 'Info';
    }
  };

  const getNotificationColor = (type) => {
    switch (type) {
      case 'success': return 'bg-success/10 border-success/20 text-success';
      case 'error': return 'bg-error/10 border-error/20 text-error';
      case 'warning': return 'bg-warning/10 border-warning/20 text-warning';
      default: return 'bg-primary/10 border-primary/20 text-primary';
    }
  };

  return (
    <div className="space-y-6">
      {notification && (
        <div className={`flex items-center space-x-3 px-4 py-3 rounded-spa border spa-shadow-elevated ${getNotificationColor(notification.type)}`}>
          <Icon name={getNotificationIcon(notification.type)} size={16} />
          <span className="font-body font-body-normal text-sm">
            {notification.message}
          </span>
          <button
            onClick={() => setNotification(null)}
            className="p-1 rounded-sm hover:bg-black/10 spa-transition-fast ml-auto"
          >
            <Icon name="X" size={14} />
          </button>
        </div>
      )}

      <BookingSearch onSearch={handleSearch} isLoading={isSearching} />

      {searchPerformed && (
        <div className="space-y-8">
          {currentBooking ? (
            <>
              <div className="space-y-4">
                <div className="flex items-center justify-between">
                  <h2 className="font-heading font-heading-semibold text-xl text-text-primary">
                    Booking Found
                  </h2>
                  <div className="flex items-center space-x-2 text-sm text-text-secondary">
                    <Icon name="Clock" size={16} />
                    <span className="font-caption font-caption-normal">
                      Last updated: {new Date().toLocaleString('en-GB')}
                    </span>
                  </div>
                </div>
                <BookingCard
                  booking={currentBooking}
                  onReschedule={handleReschedule}
                  onCancel={() => setPendingCancel(currentBooking)}
                />
              </div>

              {bookingHistory.length > 0 && (
                <div className="border-t border-border pt-8">
                  <BookingHistory bookings={bookingHistory} staffLabel={staffLabel} />
                </div>
              )}
            </>
          ) : (
            <div className="text-center py-12">
              <div className="w-16 h-16 bg-text-secondary/10 rounded-full flex items-center justify-center mx-auto mb-4">
                <Icon name="Search" size={24} className="text-text-secondary" />
              </div>
              <h3 className="font-heading font-heading-medium text-xl text-text-primary mb-2">
                No Booking Found
              </h3>
              <p className="font-body font-body-normal text-text-secondary max-w-md mx-auto">
                No booking matched that search. Check the booking ID, name, or phone number and try again.
              </p>
            </div>
          )}
        </div>
      )}

      {showRescheduleModal && selectedBooking && (
        <StaffReschedulePanel
          booking={selectedBooking}
          staffLabel={staffLabel}
          onClose={() => setShowRescheduleModal(false)}
          onConfirm={handleRescheduleConfirm}
        />
      )}

      {pendingCancel && (
        <ConfirmDialog
          title="Cancel Booking"
          message="This will cancel the booking. This cannot be undone."
          confirmLabel="Cancel Booking"
          onClose={() => setPendingCancel(null)}
          onConfirm={(reason) => handleCancel(pendingCancel, reason)}
        />
      )}
    </div>
  );
};

export default CheckBookingPanel;
