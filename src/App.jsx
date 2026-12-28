import React, { useEffect, Suspense } from "react";
import { preloadableLazy } from "./lib/preloadableLazy";
import { hasStoredSession } from "./lib/session";
import { AuthProvider, useAuth } from "./contexts/AuthContext";
import { LockProvider } from "./contexts/LockContext";
import { OrgProvider } from "./contexts/OrgContext";
import { BranchProvider } from "./contexts/BranchContext";
import { AIAssistantProvider } from "./contexts/AIAssistantContext";
import { CustomerAuthProvider } from "./contexts/CustomerAuthContext";
import { AvailabilityOverrideProvider } from "./contexts/AvailabilityOverrideContext";
import Routes from "./Routes";
// Lazy: it pulls the whole API module, which the login page does not need (ZNLY-508). It renders nothing and only runs after login.
const PickerPreload = preloadableLazy(() => import("./components/PickerPreload"));
// A stored session means it will be wanted: fetched early, its empty Suspense fallback never delays the page (ZNLY-566).
if (hasStoredSession()) PickerPreload.preload();
import { init as initAnalytics } from "./lib/analytics";

// Mounted only once someone is signed in, so the login page never downloads PickerPreload and the API module behind it.
const PickerPreloadWhenSignedIn = () => {
  const { profile } = useAuth();
  return profile ? <Suspense fallback={null}><PickerPreload /></Suspense> : null;
};

function App() {
  useEffect(() => { initAnalytics(); }, []);

  return (
    <AuthProvider>
      <LockProvider>
        <OrgProvider>
          <BranchProvider>
            <PickerPreloadWhenSignedIn />
            <AIAssistantProvider>
              <CustomerAuthProvider>
                <AvailabilityOverrideProvider>
                  <Routes />
                </AvailabilityOverrideProvider>
              </CustomerAuthProvider>
            </AIAssistantProvider>
          </BranchProvider>
        </OrgProvider>
      </LockProvider>
    </AuthProvider>
  );
}

export default App;
