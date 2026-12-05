import React, { createContext, useContext, useState, useEffect, useCallback } from 'react';
import { useAuth } from './AuthContext';
import { OVERALL_BRANCH_ID } from '../lib/branchIds';
const api = () => import('../services/api'); // lazy: keeps the 14k-line API module out of the entry bundle (ZNLY-508)


export { OVERALL_BRANCH_ID };

const BranchContext = createContext(null);

// Use org-specific storage key to prevent cross-tenant branch selection
const getStorageKey = (orgId) => `bookspa_admin_branch_id_${orgId}`;
// Manager storage key is per-user too — a manager's accessible-branch set is
// theirs alone, unlike admins who all see the same org-wide list.
const getManagerStorageKey = (orgId, userId) => `bookspa_manager_branch_id_${orgId}_${userId}`;
// Legacy key (remove on first load to clean up)
const LEGACY_STORAGE_KEY = 'bookspa_admin_branch_id';

export const useBranch = () => {
  const context = useContext(BranchContext);
  if (!context) {
    throw new Error('useBranch must be used within a BranchProvider');
  }
  return context;
};

/** Active branch id, or null outside a provider (tests, public pages): never throws. */
export const useActiveBranchId = () => useContext(BranchContext)?.branchId ?? null;

export const BranchProvider = ({ children }) => {
  const { profile, loading: authLoading } = useAuth();

  const [branchId, setBranchId] = useState(null);
  const [branchName, setBranchName] = useState(null);
  const [branches, setBranches] = useState([]);
  const [loading, setLoading] = useState(true);

  const isAdmin = profile?.role === 'admin' || profile?.role === 'admin_viewer';
  const isManager = profile?.role === 'manager';

  // Load branches for admin, resolve branchId for all roles
  useEffect(() => {
    if (authLoading) return;
    if (!profile) {
      setBranchId(null);
      setBranchName(null);
      setBranches([]);
      setLoading(false);
      return;
    }

    if (isAdmin) {
      // Admin: load all branches, restore from localStorage or default to first
      loadAdminBranches();
    } else if (isManager) {
      // Manager: primary branch + any additional grants (migration-063)
      loadManagerBranches();
    } else {
      // Staff: fixed to their assigned branch
      setBranchId(profile.branch_id);
      setBranchName(profile.branches?.name || null);
      setBranches([]);
      setLoading(false);
    }
  }, [profile?.id, profile?.role, authLoading]);

  const loadAdminBranches = async ({ silent = false } = {}) => {
    if (!silent) setLoading(true);
    const result = await (await api()).fetchAllBranches();
    const allBranches = result.data || [];
    if (allBranches.length === 0) {
      console.warn('[BranchContext] fetchAllBranches returned no branches');
    }
    setBranches(allBranches);

    if (allBranches.length === 0) {
      setBranchId(null);
      setBranchName(null);
      setLoading(false);
      return;
    }

    // Clean up legacy non-org-specific key (one-time migration)
    if (localStorage.getItem(LEGACY_STORAGE_KEY)) {
      localStorage.removeItem(LEGACY_STORAGE_KEY);
    }

    // Use org-specific storage key to prevent cross-tenant branch selection
    const storageKey = getStorageKey(profile.org_id);
    const savedId = localStorage.getItem(storageKey);

    // Restore a saved "Overall" selection (admin-only aggregate view) — only
    // meaningful when there's more than one branch to aggregate across. A
    // single-branch org has no switcher to pick it from again, so a stale
    // save (e.g. from before this org dropped to one branch) must not pin
    // the admin in a degraded read-only mode with no way out.
    if (savedId === OVERALL_BRANCH_ID) {
      if (allBranches.length > 1) {
        setBranchId(OVERALL_BRANCH_ID);
        setBranchName('Overall');
        setLoading(false);
        return;
      }
      localStorage.removeItem(storageKey);
    }

    // Validate saved branch exists in current org's branches
    const savedBranch = savedId ? allBranches.find(b => b.id === savedId) : null;

    if (savedBranch) {
      setBranchId(savedBranch.id);
      setBranchName(savedBranch.name);
    } else {
      // Default to first branch of this org
      setBranchId(allBranches[0].id);
      setBranchName(allBranches[0].name);
      localStorage.setItem(storageKey, allBranches[0].id);
    }
    setLoading(false);
  };

  const loadManagerBranches = async ({ silent = false } = {}) => {
    if (!silent) setLoading(true);
    const result = await (await api()).fetchManagerBranches();
    const accessible = result.data || [];
    setBranches(accessible);

    if (accessible.length <= 1) {
      // Common case — unchanged from prior single-branch behavior.
      setBranchId(profile.branch_id);
      setBranchName(profile.branches?.name || accessible[0]?.name || null);
      setLoading(false);
      return;
    }

    const storageKey = getManagerStorageKey(profile.org_id, profile.id);
    const savedId = localStorage.getItem(storageKey);
    const savedBranch = savedId ? accessible.find(b => b.id === savedId) : null;

    if (savedBranch) {
      setBranchId(savedBranch.id);
      setBranchName(savedBranch.name);
    } else {
      // Default to their primary branch
      const primary = accessible.find(b => b.id === profile.branch_id) || accessible[0];
      setBranchId(primary.id);
      setBranchName(primary.name);
    }
    setLoading(false);
  };

  // Re-read the location list after one is added or edited, so the header and branchId follow without a reload.
  // Keeps the current selection (including "Overall"); an admin who had no location yet gets the new one selected
  // by loadAdminBranches' own default. Managers/staff have fixed branches, so re-run their loaders only.
  const refreshBranches = useCallback(async () => {
    if (!profile) return;
    if (isAdmin) await loadAdminBranches({ silent: true });
    else if (isManager) await loadManagerBranches({ silent: true });
  }, [profile?.id, profile?.role, profile?.org_id]);

  const switchBranch = useCallback((newBranchId) => {
    if (isAdmin) {
      // "Overall" — org-wide aggregate view (not a real branch row), admin-only
      if (newBranchId === OVERALL_BRANCH_ID) {
        setBranchId(OVERALL_BRANCH_ID);
        setBranchName('Overall');
        if (profile?.org_id) {
          localStorage.setItem(getStorageKey(profile.org_id), OVERALL_BRANCH_ID);
        }
        return;
      }

      const branch = branches.find(b => b.id === newBranchId);
      if (!branch) return;

      setBranchId(branch.id);
      setBranchName(branch.name);
      if (profile?.org_id) {
        localStorage.setItem(getStorageKey(profile.org_id), branch.id);
      }
      return;
    }

    if (isManager) {
      const branch = branches.find(b => b.id === newBranchId);
      if (!branch) return;

      setBranchId(branch.id);
      setBranchName(branch.name);
      if (profile?.org_id && profile?.id) {
        localStorage.setItem(getManagerStorageKey(profile.org_id, profile.id), branch.id);
      }
    }
  }, [isAdmin, isManager, branches, profile?.org_id, profile?.id]);

  const isOverall = branchId === OVERALL_BRANCH_ID;

  return (
    <BranchContext.Provider value={{
      branchId,
      branchName,
      branches,
      isAdmin,
      isManager,
      isOverall,
      switchBranch,
      refreshBranches,
      loading,
    }}>
      {children}
    </BranchContext.Provider>
  );
};
