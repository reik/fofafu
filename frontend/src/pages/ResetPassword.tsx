import { Link, useLocation } from 'react-router-dom';
import { useAuthStore } from '@/stores/auth';
import { Layout } from '@/components/Layout';
import { ResetPasswordForm } from '@/features/auth/components/ResetPasswordForm';

function ResetPasswordContent() {
  const initialized = useAuthStore((s) => s.initialized);
  const email = useAuthStore((s) => s.user?.email);
  const { hash } = useLocation();
  // Supabase reports a used or expired link as `#error=...` on this URL.
  const linkFailed = new URLSearchParams(hash.slice(1)).has('error');

  if (!initialized) {
    return <p role="status" className="text-ink-lead">Checking your link…</p>;
  }

  if (linkFailed || !email) {
    return (
      <div className="space-y-4">
        <p className="text-ink-lead">This reset link has expired or was already used.</p>
        <Link
          to="/forgot-password"
          className="block font-semibold text-brand-primary-pressed underline-offset-4 hover:underline"
        >
          Send a new link
        </Link>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <p className="text-ink-lead">Setting a new password for <strong>{email}</strong>.</p>
      <ResetPasswordForm />
    </div>
  );
}

/** Public on purpose: the emailed link signs the visitor in as it lands here. */
export default function ResetPasswordPage() {
  return (
    <Layout>
      <h1 className="text-3xl font-semibold tracking-tight">Choose a new password</h1>
      <div className="mt-6">
        <ResetPasswordContent />
      </div>
    </Layout>
  );
}
