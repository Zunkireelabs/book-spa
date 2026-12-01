import { useSyncExternalStore } from 'react';

// One shared state for the desktop sidebar rail, so a page change (new AppShell/StaffSidebar mount) never resets it.
// New key (v2) = one-time reset: everyone starts collapsed, then each device remembers its last choice.
export const SIDEBAR_KEY = 'sidebar.rail.v2';

const listeners = new Set();
let value = null; // null = not read yet

const read = () => {
  try { return localStorage.getItem(SIDEBAR_KEY) !== '0'; } catch { return true; } // default collapsed
};
const get = () => (value === null ? (value = read()) : value);

export const setSidebarCollapsed = (next) => {
  value = next;
  try { localStorage.setItem(SIDEBAR_KEY, next ? '1' : '0'); } catch { /* private mode: not remembered */ }
  listeners.forEach((l) => l());
};

// test helper: forget the in-memory copy so the next read hits storage again
export const resetSidebarCollapsedCache = () => { value = null; };

const subscribe = (l) => { listeners.add(l); return () => listeners.delete(l); };

export function useSidebarCollapsed() {
  return [useSyncExternalStore(subscribe, get, () => true), setSidebarCollapsed];
}
