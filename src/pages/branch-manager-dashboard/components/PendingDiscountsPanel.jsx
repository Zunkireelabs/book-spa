import { friendlyError } from '../../../utils/friendlyError';
import React, { useState, useEffect, useCallback, useRef } from 'react';
import Icon from '../../../components/AppIcon';
import Button from '../../../components/ui/Button';
import { fetchPendingDiscounts, approveDiscount, rejectDiscount } from '../../../services/api';
import { usePendingApprovalsReload } from '../../../hooks/usePendingApprovalsReload';
import Tooltip from 'components/ui/Tooltip';
import { formatNPR } from '../../../services/bookingTransformers';

const PendingDiscountsPanel = ({ branchId, highlightBookingId }) => {
  const [discounts, setDiscounts] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [processingId, setProcessingId] = useState(null);
  const [highlightId, setHighlightId] = useState(null);
  const rowRefs = useRef({});

  // Only the very first load shows the full skeleton; later reloads swap data in silently
  // so the panel doesn't flash back to a loading state while someone's viewing it.
  const hasLoadedRef = useRef(false);
  const loadPending = useCallback(async () => {
    if (!branchId) return;
    if (!hasLoadedRef.current) setLoading(true);
    setError(null);

    const result = await fetchPendingDiscounts(branchId);
    if (result.error) {
      setError(friendlyError(result.error, 'Failed to load pending discounts.'));
    } else {
      setDiscounts(result.data || []);
    }
    hasLoadedRef.current = true;
    setLoading(false);
  }, [branchId]);

  usePendingApprovalsReload(loadPending); // ZNLY-556: events + tab shown again, no 60 s poll

  // Scroll to + briefly highlight the row targeted from a notification click
  useEffect(() => {
    if (!highlightBookingId || discounts.length === 0) return;
    const el = rowRefs.current[highlightBookingId];
    if (!el) return;
    el.scrollIntoView({ behavior: 'smooth', block: 'center' });
    setHighlightId(highlightBookingId);
    const t = setTimeout(() => setHighlightId(null), 2500);
    return () => clearTimeout(t);
  }, [highlightBookingId, discounts]);

  const handleApprove = async (bookingId) => {
    setProcessingId(bookingId);
    const result = await approveDiscount(bookingId);
    setProcessingId(null);
    if (!result.error) {
      setDiscounts(prev => prev.filter(d => d.bookingId !== bookingId));
      window.dispatchEvent(new CustomEvent('pending-approvals-changed'));
    }
  };

  const handleReject = async (bookingId) => {
    setProcessingId(bookingId);
    const result = await rejectDiscount(bookingId);
    setProcessingId(null);
    if (!result.error) {
      setDiscounts(prev => prev.filter(d => d.bookingId !== bookingId));
      window.dispatchEvent(new CustomEvent('pending-approvals-changed'));
    }
  };

  // ZNLY-272b: a card that may turn out empty draws nothing until its data is in (no spinner card that vanishes, no layout jump).
  if (loading) return null;

  if (discounts.length === 0) return null;

  return (
    <div className="bg-white rounded-lg border border-amber-200 p-6">
      <div className="flex items-center justify-between mb-4">
        <div className="flex items-center space-x-3">
          <div className="w-8 h-8 bg-amber-50 rounded-lg flex items-center justify-center">
            <Icon name="Percent" size={16} className="text-amber-600" />
          </div>
          <div>
            <h3 className="text-base font-semibold text-gray-900">
              Pending Discounts
            </h3>
            <p className="text-xs text-gray-500">
              {discounts.length} request{discounts.length !== 1 ? 's' : ''} awaiting approval
            </p>
          </div>
        </div>
        <Tooltip label="Refresh" className="contents"><button aria-label="Refresh"
          onClick={loadPending}
          className="p-2 rounded-lg hover:bg-gray-100 transition-colors"
        >
          <Icon name="RefreshCw" size={16} className="text-gray-500" />
        </button></Tooltip>
      </div>

      {error && (
        <div className="mb-4 p-3 bg-red-50 border border-red-200 rounded-lg">
          <span className="text-sm text-red-600">{error}</span>
        </div>
      )}

      <div className="@container space-y-3">
        {discounts.map(d => (
          <div
            key={d.bookingId}
            ref={(el) => { rowRefs.current[d.bookingId] = el; }}
            className={`bg-gray-50 rounded-lg p-4 flex items-start justify-between gap-4 @max-lg:flex-col @max-lg:items-stretch @max-lg:gap-3 spa-transition-fast ${highlightId === d.bookingId ? 'ring-2 ring-amber-400 bg-amber-50' : ''}`}
          >
            <div className="flex-1 min-w-0">
              <div className="flex items-center gap-2 mb-1">
                <span className="text-sm font-medium text-gray-900 truncate min-w-0">
                  {d.customerName}
                </span>
                <span className="text-xs text-gray-400 shrink-0">
                  {d.bookingNumber}
                </span>
              </div>
              <div className="flex items-center gap-2 text-xs text-gray-500 mb-2">
                <span className="truncate min-w-0">{d.serviceName}</span>
                <span className="text-gray-400">·</span>
                <span className="shrink-0 whitespace-nowrap">{new Date(d.date).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })}</span>
              </div>
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
                <span className="font-medium text-amber-700 bg-amber-50 px-2 py-0.5 rounded-sm whitespace-nowrap">
                  {d.discountPercent}% off ({formatNPR(d.discountAmount)})
                </span>
                <span className="text-gray-500 whitespace-nowrap">
                  Base: {formatNPR(d.baseAmount)}
                </span>
              </div>
              {d.discountReason && (
                <p className="mt-2 text-xs text-gray-500 italic">
                  &ldquo;{d.discountReason}&rdquo;
                </p>
              )}
              {d.requestedByName && (
                <p className="mt-1 text-xs text-gray-400">
                  Requested by {d.requestedByName}
                </p>
              )}
            </div>

            <div className="flex items-center gap-2 shrink-0 @max-lg:[&>button]:flex-1 max-md:[&>button]:min-h-11">
              <Button
                variant="outline"
                size="sm"
                onClick={() => handleReject(d.bookingId)}
                loading={processingId === d.bookingId}
                disabled={!!processingId}
                iconName="X"
                iconPosition="left"
              >
                Reject
              </Button>
              <Button
                variant="primary"
                size="sm"
                onClick={() => handleApprove(d.bookingId)}
                loading={processingId === d.bookingId}
                disabled={!!processingId}
                iconName="Check"
                iconPosition="left"
              >
                Approve
              </Button>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
};

export default PendingDiscountsPanel;
