import { useCallback } from 'react';
import { useAuth } from 'contexts/AuthContext';
import { useOrg } from 'contexts/OrgContext';
import { canOpenView } from 'navigation/viewAccess';
import { isRestricted } from 'services/dataMasking';

// ZNLY-411: can the signed-in person open this `?view=`? For links that should not be offered when the owner took the area away.
export const useCanOpenView = () => {
  const { profile } = useAuth();
  const roleAccess = useOrg().orgSettings?.role_access;
  const role = profile?.role;
  const restricted = isRestricted(profile);
  return useCallback((view) => canOpenView(role, view, roleAccess, restricted), [role, roleAccess, restricted]);
};
