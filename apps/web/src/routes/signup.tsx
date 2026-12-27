import { createFileRoute, redirect } from '@tanstack/react-router';
import { AuthPage } from '@inkwell/ui/AuthPage';
import { loadUser } from '@inkwell/ui/auth';

import { Logo } from '../components/Logo.tsx';

/** Make an account, with a name, an email and a password; then it's home. */
export const Route = createFileRoute('/signup')({
  beforeLoad: async () => {
    if (await loadUser()) throw redirect({ to: '/' });
  },
  component: function Signup() {
    return <AuthPage mode="signup" appName="Inkwell" logo={<Logo size={48} />} />;
  },
});
