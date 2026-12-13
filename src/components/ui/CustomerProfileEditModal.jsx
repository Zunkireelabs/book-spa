import { friendlyError } from '../../utils/friendlyError';
import { LinkButton } from 'components/base/buttons/link-button';
import React, { useState } from 'react';
import Icon from '../AppIcon';
import PhoneField, { usePhoneState } from './PhoneField';
import { useCustomerAuth } from '../../contexts/CustomerAuthContext';
import EmailChangeOtpStep from './EmailChangeOtpStep';
import ModalShell from './ModalShell';
import Button from 'components/ui/Button';

// Customer self-service profile editor on /account. Name + phone save
// directly via updateContactInfo(); email is handled separately (a
// dedicated "Change email" flow below the main form) since it requires
// OTP re-verification at the new address before it takes effect
// (migration-176's guard trigger rejects any other path).
const CustomerProfileEditModal = ({ onClose }) => {
  const { customerProfile, updateContactInfo, requestEmailChange } = useCustomerAuth();

  const [fullName, setFullName] = useState(customerProfile?.full_name || '');
  const phone = usePhoneState(customerProfile?.phone || '');
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState(null);
  const [saved, setSaved] = useState(false);

  // 'view' | 'enter-email' | 'verify-email'
  const [emailStep, setEmailStep] = useState('view');
  const [newEmail, setNewEmail] = useState('');
  const [emailError, setEmailError] = useState(null);
  const [emailSubmitting, setEmailSubmitting] = useState(false);

  const handleSaveContactInfo = async (e) => {
    e.preventDefault();
    if (phone.problem) { setSaveError(phone.problem); return; }
    setSaving(true);
    setSaveError(null);
    setSaved(false);

    try {
      await updateContactInfo(fullName, phone.value || '');
      setSaved(true);
    } catch (err) {
      setSaveError(
        err.code === '23505'
          ? 'This phone number is already in use by another account.'
          : (friendlyError(err, 'Failed to save changes.'))
      );
    } finally {
      setSaving(false);
    }
  };

  const handleRequestEmailChange = async (e) => {
    e.preventDefault();
    setEmailSubmitting(true);
    setEmailError(null);

    try {
      await requestEmailChange(newEmail.trim());
      setEmailStep('verify-email');
    } catch (err) {
      setEmailError(friendlyError(err, 'Failed to send verification code.'));
    } finally {
      setEmailSubmitting(false);
    }
  };

  const handleEmailVerified = () => {
    setEmailStep('view');
    setNewEmail('');
  };

  return (
    <ModalShell onClose={onClose} aria-labelledby="profile-edit-title" className="max-w-md max-h-[90vh] overflow-y-auto" onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}>
          <div className="sticky top-0 bg-surface border-b border-border px-5 py-3 flex items-center justify-between z-header">
            <h2 id="profile-edit-title" className="font-heading font-heading-semibold text-base text-text-primary">
              Edit profile
            </h2>
            <Button variant="ghost" size="sm" iconOnly iconName="X" aria-label="Close" onClick={onClose} />
          </div>

          <div className="px-5 py-4 space-y-5">
            <form onSubmit={handleSaveContactInfo} className="space-y-3">
              <div>
                <label className="block font-body font-body-medium text-xs text-text-secondary mb-1.5">Full name</label>
                <input
                  type="text"
                  value={fullName}
                  onChange={(e) => { setFullName(e.target.value); setSaved(false); }}
                  className="w-full h-10 px-3 text-sm border border-border rounded-spa bg-background text-text-primary focus:outline-hidden focus:ring-2 focus:ring-primary/30 focus:border-primary"
                />
              </div>
              <div>
                <label className="block font-body font-body-medium text-xs text-text-secondary mb-1.5">Phone</label>
                <PhoneField
                  {...phone.field} id="profile-phone" placeholder="9841234567"
                  onChange={(v) => { phone.onChange(v); setSaved(false); }}
                />
              </div>

              {saveError && (
                <div className="bg-error/5 border border-error/20 rounded-spa px-3 py-2 flex items-start space-x-2">
                  <Icon name="AlertCircle" size={14} className="text-error shrink-0 mt-0.5" />
                  <p className="font-body text-xs text-error">{saveError}</p>
                </div>
              )}
              {saved && (
                <div className="bg-success/5 border border-success/20 rounded-spa px-3 py-2 flex items-center space-x-2">
                  <Icon name="CheckCircle2" size={14} className="text-success shrink-0" />
                  <p className="font-body text-xs text-success">Saved.</p>
                </div>
              )}

              <Button type="submit" loading={saving}>{saving ? 'Saving...' : 'Save'}</Button>
            </form>

            <div className="border-t border-border pt-4">
              <label className="block font-body font-body-medium text-xs text-text-secondary mb-1.5">Email</label>

              {emailStep === 'view' && (
                <div className="flex items-center justify-between gap-3">
                  <span className="font-body text-sm text-text-primary">{customerProfile?.email}</span>
                  <LinkButton
                    variant="primary"
                    size="xs"
                    onClick={() => { setEmailStep('enter-email'); setNewEmail(''); setEmailError(null); }}
                    className="shrink-0"
                  >
                    Change email
                  </LinkButton>
                </div>
              )}

              {emailStep === 'enter-email' && (
                <form onSubmit={handleRequestEmailChange} className="space-y-2.5">
                  <input
                    type="email"
                    value={newEmail}
                    onChange={(e) => setNewEmail(e.target.value)}
                    placeholder="new-email@example.com"
                    autoFocus
                    className="w-full h-10 px-3 text-sm border border-border rounded-spa bg-background text-text-primary placeholder:text-text-secondary/50 focus:outline-hidden focus:ring-2 focus:ring-primary/30 focus:border-primary"
                  />
                  {emailError && (
                    <div className="bg-error/5 border border-error/20 rounded-spa px-3 py-2 flex items-start space-x-2">
                      <Icon name="AlertCircle" size={14} className="text-error shrink-0 mt-0.5" />
                      <p className="font-body text-xs text-error">{emailError}</p>
                    </div>
                  )}
                  <div className="flex items-center gap-2">
                    <Button type="submit" size="sm" loading={emailSubmitting} disabled={!newEmail.trim()}>{emailSubmitting ? 'Sending...' : 'Send code'}</Button>
                    <Button variant="secondary" size="sm" onClick={() => setEmailStep('view')} disabled={emailSubmitting}>Cancel</Button>
                  </div>
                </form>
              )}

              {emailStep === 'verify-email' && (
                <EmailChangeOtpStep
                  newEmail={newEmail.trim()}
                  onVerified={handleEmailVerified}
                  onBack={() => setEmailStep('enter-email')}
                />
              )}
            </div>
          </div>
    </ModalShell>
  );
};

export default CustomerProfileEditModal;
