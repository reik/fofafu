import { describe, it, expect, beforeEach } from 'vitest';
import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderWithProviders } from '@/tests/render';
import { server, handlers } from '@/tests/msw-server';
import { useAuthStore } from '@/stores/auth';
import RegisterPage from './Register';

async function fillAndSubmit() {
  const user = userEvent.setup();
  await user.type(screen.getByLabelText(/your name/i), 'Jane Garcia');
  await user.type(screen.getByLabelText(/^email$/i), 'jane@example.com');
  await user.type(screen.getByLabelText('Password', { exact: true }), 'correct-horse-battery');
  await user.type(screen.getByLabelText(/city/i), 'Phoenix');
  await user.type(screen.getByLabelText(/state/i), 'AZ');
  await user.click(screen.getByRole('button', { name: /create my account/i }));
}

describe('RegisterPage', () => {
  beforeEach(() => {
    useAuthStore.getState().clear();
  });

  it('should_set_its_own_document_title', () => {
    renderWithProviders(<RegisterPage />);

    expect(document.title).toBe('Create your account – fofafu');
  });

  it('should_use_an_accessible_link_colour_for_the_sign_in_link', () => {
    renderWithProviders(<RegisterPage />);

    expect(screen.getByRole('link', { name: 'Sign in' })).toHaveClass('text-brand-primary-pressed');
  });

  it('should_move_focus_to_the_confirmation_heading_after_signing_up', async () => {
    server.use(handlers.signUpOk());
    renderWithProviders(<RegisterPage />);

    await fillAndSubmit();

    expect(await screen.findByRole('heading', { name: /check your email/i })).toHaveFocus();
  });

  it('should_retitle_the_page_after_signing_up', async () => {
    server.use(handlers.signUpOk());
    renderWithProviders(<RegisterPage />);

    await fillAndSubmit();

    await screen.findByRole('heading', { name: /check your email/i });
    expect(document.title).toBe('Check your email – fofafu');
  });

  it('should_use_an_accessible_link_colour_for_back_to_sign_in', async () => {
    server.use(handlers.signUpOk());
    renderWithProviders(<RegisterPage />);

    await fillAndSubmit();

    expect(await screen.findByRole('link', { name: /back to sign in/i })).toHaveClass('text-brand-primary-pressed');
  });
});
