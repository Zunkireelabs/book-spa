import React from 'react';
import { Navigate, useLocation, useParams } from 'react-router-dom';
import { useAuth } from '../contexts/AuthContext';
import { useLock } from '../contexts/LockContext';
import { useOrg } from '../contexts/OrgContext';
import { canOpenArea } from '../services/roleAccess';
import BrandMark from './ui/BrandMark';
import LockScreenOverlay from './ui/LockScreenOverlay';

export const LoadingScreen = () => {
  const { profileSlow } = useAuth();
  return (
    <div className="min-h-screen bg-background flex items-center justify-center">
      <div className="flex flex-col items-center space-y-4">
        <div className="animate-pulse">
          <BrandMark className="h-12 w-auto" />
        </div>
        <p className="font-body font-body-normal text-sm text-text-secondary" role="status">
          {profileSlow ? 'Taking longer than usual… still connecting' : 'Loading...'}
        </p>
      </div>
    </div>
  );
};

const ServiceUnavailableScreen = ({ onRetry }) => (
  <div className="min-h-screen bg-background flex items-center justify-center px-6">
    <div className="flex flex-col items-center space-y-4 max-w-sm text-center">
      <div className="w-12 h-12 bg-warning/10 rounded-spa-lg flex items-center justify-center">
        <svg width="24" height="24" viewBox="0 0 24 24" fill="none" className="text-warning">
          <path
            d="M12 9v4m0 4h.01M10.29 3.86 1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0Z"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      </div>
      <h1 className="font-heading text-lg font-semibold text-text-primary">
        The server is slow right now
      </h1>
      <p className="font-body text-sm text-text-secondary">
        You are still signed in. Try again in a moment.
      </p>
      <button
        type="button"
        onClick={onRetry}
        className="mt-2 px-4 py-2 rounded-spa bg-primary text-primary-foreground text-sm font-medium hover:opacity-90 transition-opacity"
      >
        Try again
      </button>
    </div>
  </div>
);

// A view of each access area: the dashboard router's own gate then shows "You don't have access to that page." (ZNLY-411).
const AREA_VIEW = { staff: 'therapists', settings: 'settings', reports: 'all-reports' };

// `area`: a standalone page that belongs to an access area the owner can take away from a role (services/roleAccess.js).
const ProtectedRoute = ({ children, allowedRoles, area }) => {
  const { orgSettings, loading: orgLoading } = useOrg();
  const { user, profile, loading, authUnavailable, retryProfile } = useAuth();
  const { isLocked } = useLock();
  const { orgSlug: urlOrgSlug } = useParams();
  const location = useLocation();
  // Remember where the user was headed so login can send them back (LoginForm only honours same-org in-app paths).
  const loginState = { from: { pathname: location.pathname, search: location.search, hash: location.hash } };

  if (loading) {
    return <LoadingScreen />;
  }

  // Authenticated, but the profile could not be loaded because the database was
  // unreachable (503 / timeout) — NOT because the profile is missing. Show a
  // retry screen instead of bouncing to login (which, during an outage, just
  // fails again with a misleading "profile not found").
  if (user && !profile && authUnavailable) {
    return <ServiceUnavailableScreen onRetry={retryProfile} />;
  }

  // Not authenticated - redirect to login
  if (!user) {
    // If we have an org slug in the URL, redirect to that org's login
    if (urlOrgSlug) {
      return <Navigate to={`/${urlOrgSlug}/login`} replace state={loginState} />;
    }
    return <Navigate to="/login" replace state={loginState} />;
  }

  // No profile loaded - something went wrong
  if (!profile) {
    if (urlOrgSlug) {
      return <Navigate to={`/${urlOrgSlug}/login`} replace state={loginState} />;
    }
    return <Navigate to="/login" replace state={loginState} />;
  }

  // Check role authorization
  if (allowedRoles && !allowedRoles.includes(profile.role)) {
    // User doesn't have the required role
    // Redirect to their appropriate dashboard based on their actual role
    const userOrgSlug = profile?.organizations?.slug;
    if (userOrgSlug) {
      return <Navigate to={`/${userOrgSlug}/dashboard`} replace />;
    }
    return <Navigate to="/login" replace />;
  }

  // If URL has an org slug, validate it matches the user's org
  if (urlOrgSlug) {
    const userOrgSlug = profile?.organizations?.slug;

    if (userOrgSlug && urlOrgSlug !== userOrgSlug) {
      // URL org doesn't match user's org - redirect to user's actual org
      return <Navigate to={`/${userOrgSlug}/dashboard`} replace />;
    }
  }

  if (area) {
    if (orgLoading) return <LoadingScreen />;
    if (!canOpenArea(profile.role, area, orgSettings?.role_access)) {
      return <Navigate to={`/${profile?.organizations?.slug || urlOrgSlug}/dashboard?view=${AREA_VIEW[area]}`} replace />;
    }
  }

  if (isLocked) {
    return <LockScreenOverlay />;
  }

  return children;
};

export default ProtectedRoute;
