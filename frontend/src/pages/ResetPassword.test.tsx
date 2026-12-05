import { describe, it, expect, beforeEach } from 'vitest';
import { screen } from '@testing-library/react';
import { renderWithProviders } from '@/tests/render';
import { useAuthStore } from '@/stores/auth';
import ResetPasswordPage from './ResetPassword';

function signIn() {
  useAuthStore.getState().setAuth({
    token: 'recovery-token',
    user: { id: 'u1', email: 'jane@example.com', name: 'Jane', city: 'Phoenix', state: 'AZ' },
  });
}

describe('ResetPasswordPage', () => {
  beforeEach(() => {
    useAuthStore.setState({ token: null, user: null, initialized: true });
  });

  it('should_wait_while_the_session_is_still_loading', () => {
    useAuthStore.setState({ initialized: false });
    renderWithProviders(<ResetPasswordPage />);
    expect(screen.getByRole('status')).toHaveTextContent(/checking your link/i);
  });

  it('should_offer_a_new_link_when_there_is_no_recovery_session', () => {
    renderWithProviders(<ResetPasswordPage />);
    expect(screen.getByRole('link', { name: /send a new link/i })).toHaveAttribute('href', '/forgot-password');
  });

  it('should_treat_the_link_as_expired_when_supabase_returns_an_error', () => {
    signIn();
    renderWithProviders(<ResetPasswordPage />, {
      route: '/reset-password#error=access_denied&error_code=otp_expired',
    });
    expect(screen.queryByLabelText('New password')).not.toBeInTheDocument();
  });

  it('should_show_the_form_when_the_link_signed_the_visitor_in', () => {
    signIn();
    renderWithProviders(<ResetPasswordPage />);
    expect(screen.getByLabelText('New password')).toBeInTheDocument();
  });

  it('should_say_which_account_is_being_changed', () => {
    signIn();
    renderWithProviders(<ResetPasswordPage />);
    expect(screen.getByText('jane@example.com')).toBeInTheDocument();
  });
});
