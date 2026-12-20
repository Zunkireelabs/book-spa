import React, { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { AuthCard } from 'components/application/auth/auth-card';
import { Chip } from 'components/base/badges/chip';
import BrandMark from 'components/ui/BrandMark';
import { usePlatformAuth } from 'contexts/PlatformAuthContext';

const PlatformLogin = () => {
  const { signIn } = usePlatformAuth();
  const navigate = useNavigate();
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  const handleSubmit = async (form) => {
    if (loading) return;
    setLoading(true); setError('');
    try {
      await signIn(String(form.get('email')).trim(), String(form.get('password')));
      navigate('/platform/dashboard', { replace: true });
    } catch (err) {
      setError(err.message === 'Invalid login credentials'
        ? 'Invalid email or password.' : (err.message || 'Login failed.'));
    } finally { setLoading(false); }
  };

  return (
    <div className="flex min-h-dvh flex-col items-center justify-center gap-4 bg-background-secondary-default p-4" data-ph-mask>
      <div className="flex items-center gap-2"><BrandMark className="h-6 w-auto" /><Chip color="neutral">Platform</Chip></div>
      <AuthCard providers={[]} switchHref={null} forgotHref={null} title="Sign in" description="For Zunkiree platform admins only." onSubmit={handleSubmit}
        status={error ? <p role="alert" className="text-body-regular text-status-rose-text">{error}</p> : loading ? <p className="text-body-regular text-text-secondary">Signing in…</p> : null} />
    </div>
  );
};

export default PlatformLogin;
