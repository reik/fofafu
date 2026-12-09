import { createRef } from 'react';
import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { PasswordInput } from './PasswordInput';

function setup() {
  render(
    <>
      <label htmlFor="pw">Password</label>
      <PasswordInput id="pw" autoComplete="current-password" />
    </>,
  );
  return { user: userEvent.setup(), input: screen.getByLabelText('Password') };
}

describe('PasswordInput', () => {
  it('should_hide_the_password_by_default', () => {
    const { input } = setup();

    expect(input).toHaveAttribute('type', 'password');
  });

  it('should_reveal_the_password_when_show_is_pressed', async () => {
    const { user, input } = setup();

    await user.click(screen.getByRole('button', { name: 'Show password' }));

    expect(input).toHaveAttribute('type', 'text');
  });

  it('should_hide_the_password_again_when_hide_is_pressed', async () => {
    const { user, input } = setup();
    await user.click(screen.getByRole('button', { name: 'Show password' }));

    await user.click(screen.getByRole('button', { name: 'Hide password' }));

    expect(input).toHaveAttribute('type', 'password');
  });

  it('should_keep_the_typed_value_when_toggled', async () => {
    const { user, input } = setup();
    await user.type(input, 'sunflower-porch');

    await user.click(screen.getByRole('button', { name: 'Show password' }));

    expect(input).toHaveValue('sunflower-porch');
  });

  it('should_toggle_from_the_keyboard', async () => {
    const { user, input } = setup();
    await user.tab();
    await user.tab();

    await user.keyboard('{Enter}');

    expect(input).toHaveAttribute('type', 'text');
  });

  it('should_not_submit_the_surrounding_form', async () => {
    const onSubmit = vi.fn();
    render(
      <form onSubmit={onSubmit}>
        <PasswordInput aria-label="Password" />
      </form>,
    );

    await userEvent.setup().click(screen.getByRole('button', { name: 'Show password' }));

    expect(onSubmit).not.toHaveBeenCalled();
  });

  it('should_toggle_only_its_own_field', async () => {
    render(
      <>
        <PasswordInput aria-label="New" />
        <PasswordInput aria-label="Confirm" />
      </>,
    );

    await userEvent.setup().click(screen.getAllByRole('button', { name: 'Show password' })[0]!);

    expect(screen.getByLabelText('Confirm')).toHaveAttribute('type', 'password');
  });

  it('should_name_the_button_after_the_field_when_a_field_name_is_given', async () => {
    render(<PasswordInput aria-label="New" fieldName="new password" />);

    await userEvent.setup().click(screen.getByRole('button', { name: 'Show new password' }));

    expect(screen.getByRole('button', { name: 'Hide new password' })).toBeInTheDocument();
  });

  it('should_forward_the_ref_to_the_input', () => {
    const ref = createRef<HTMLInputElement>();

    render(<PasswordInput ref={ref} aria-label="Password" />);

    expect(ref.current).toBe(screen.getByLabelText('Password'));
  });

  it('should_pass_autocomplete_through', () => {
    const { input } = setup();

    expect(input).toHaveAttribute('autocomplete', 'current-password');
  });
});
