import React from 'react';
import AuthSplitLayout from 'components/auth/AuthSplitLayout';
import LoginForm from 'pages/login/components/LoginForm';
import { usePlatformAuth } from 'contexts/PlatformAuthContext';

const PlatformLogin = () => {
  const { signIn } = usePlatformAuth();

  return (
    <div data-ph-mask>
      <AuthSplitLayout title="Welcome back" subtitle="For Zunkiree platform admins only.">
        <LoginForm platformSignIn={signIn} />
      </AuthSplitLayout>
    </div>
  );
};

export default PlatformLogin;
