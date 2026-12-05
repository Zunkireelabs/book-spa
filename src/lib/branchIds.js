// Sentinel "branch" meaning "all branches in the admin's org" (the Overall view). Own file so contexts need not load services/api.js (ZNLY-508).
export const OVERALL_BRANCH_ID = '__overall__';
export const isOverallBranch = (branchId) => branchId === OVERALL_BRANCH_ID;
