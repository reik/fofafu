import { describe, it, expect } from 'vitest';
import { http, HttpResponse } from 'msw';
import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderWithProviders } from '@/tests/render';
import { server, handlers, GOTRUE_BASE, JANE } from '@/tests/msw-server';
import { login } from '@/api/auth';
import { ResetPasswordForm } from './ResetPasswordForm';

/** updateUser needs a session, which the emailed link provides in real use. */
async function startSession() {
  server.use(handlers.loginOk());
  await login({ email: JANE.email, password: 'old-password' });
}

async function submit(password: string, confirmation = password) {
  const user = userEvent.setup();
  await user.type(screen.getByLabelText('New password'), password);
  await user.type(screen.getByLabelText('Confirm new password'), confirmation);
  await user.click(screen.getByRole('button', { name: /save new password/i }));
}

describe('ResetPasswordForm', () => {
  it('should_give_each_password_field_its_own_show_button', () => {
    renderWithProviders(<ResetPasswordForm />);
    expect(screen.getByRole('button', { name: 'Show new password' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Show confirm new password' })).toBeInTheDocument();
  });

  it('should_reveal_only_the_field_whose_button_was_pressed', async () => {
    renderWithProviders(<ResetPasswordForm />);

    await userEvent.setup().click(screen.getByRole('button', { name: 'Show new password' }));

    expect(screen.getByLabelText('Confirm new password')).toHaveAttribute('type', 'password');
  });

  it('should_link_each_error_to_its_own_field', async () => {
    renderWithProviders(<ResetPasswordForm />);
    await submit('long-enough-1', 'long-enough-2');

    await screen.findByText(/passwords don.t match/i);

    expect(screen.getByLabelText('Confirm new password')).toHaveAccessibleDescription(/passwords don.t match/i);
  });

  it('should_mark_only_the_invalid_field_as_invalid', async () => {
    renderWithProviders(<ResetPasswordForm />);
    await submit('long-enough-1', 'long-enough-2');

    await screen.findByText(/passwords don.t match/i);

    expect(screen.getByLabelText('New password')).not.toHaveAttribute('aria-invalid', 'true');
  });

  it('should_show_a_field_error_when_the_password_is_too_short', async () => {
    renderWithProviders(<ResetPasswordForm />);
    await submit('short');
    expect(await screen.findByText('Use at least 8 characters.')).toBeInTheDocument();
  });

  it('should_show_a_field_error_when_the_passwords_do_not_match', async () => {
    renderWithProviders(<ResetPasswordForm />);
    await submit('long-enough-1', 'long-enough-2');
    expect(await screen.findByText(/passwords don.t match/i)).toBeInTheDocument();
  });

  it('should_send_the_new_password_to_supabase', async () => {
    await startSession();
    let sent: unknown;
    server.use(
      http.put(`${GOTRUE_BASE}/user`, async ({ request }) => {
        sent = await request.json();
        return HttpResponse.json({ id: JANE.id, email: JANE.email });
      }),
    );
    renderWithProviders(<ResetPasswordForm />);
    await submit('a-brand-new-password');
    await screen.findByRole('status');
    expect(sent).toMatchObject({ password: 'a-brand-new-password' });
  });

  it('should_offer_a_way_into_the_app_after_saving', async () => {
    await startSession();
    server.use(handlers.updateUserOk());
    renderWithProviders(<ResetPasswordForm />);
    await submit('a-brand-new-password');
    expect(await screen.findByRole('link', { name: /continue/i })).toHaveAttribute('href', '/');
  });

  it('should_show_the_reason_when_supabase_rejects_the_password', async () => {
    await startSession();
    server.use(
      http.put(`${GOTRUE_BASE}/user`, () =>
        HttpResponse.json(
          { error_code: 'same_password', msg: 'New password should be different from the old password.' },
          { status: 422 },
        ),
      ),
    );
    renderWithProviders(<ResetPasswordForm />);
    await submit('a-brand-new-password');
    expect(await screen.findByRole('alert')).toHaveTextContent(/should be different/i);
  });
});
