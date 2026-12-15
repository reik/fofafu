import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { useMutation } from '@tanstack/react-query';
import { Link, useNavigate } from 'react-router-dom';
import { AuthError, login as loginApi, LoginPayload } from '@/api/auth';
import { PasswordInput } from '@/components/PasswordInput';
import { cn } from '@/utils/cn';
import { fieldErrorProps } from './fieldErrorProps';

export function LoginForm() {
  const navigate = useNavigate();
  const [serverError, setServerError] = useState<string | null>(null);
  const { register, handleSubmit, formState: { errors, isSubmitting } } = useForm<LoginPayload>({
    resolver: zodResolver(LoginPayload),
    defaultValues: { email: '', password: '' },
  });

  const mutation = useMutation({
    mutationFn: loginApi,
    onSuccess: () => {
      // useAuthStore is updated by supabase.auth.onAuthStateChange.
      navigate('/');
    },
    onError: (err: unknown) => {
      setServerError(err instanceof AuthError ? err.message : 'Something went wrong. Try again?');
    },
  });

  return (
    <form
      onSubmit={handleSubmit((data) => { setServerError(null); mutation.mutate(data); })}
      className="space-y-4"
      noValidate
    >
      <div className="space-y-1">
        <label htmlFor="login-email" className="block text-sm font-medium">Email</label>
        <input
          id="login-email"
          type="email"
          autoComplete="email"
          {...fieldErrorProps('login-email-error', errors.email?.message)}
          {...register('email')}
          className={inputCls}
        />
        {errors.email && <p id="login-email-error" className="text-feedback-error text-xs">{errors.email.message}</p>}
      </div>
      <div className="space-y-1">
        <label htmlFor="login-password" className="block text-sm font-medium">Password</label>
        <PasswordInput
          id="login-password"
          autoComplete="current-password"
          {...fieldErrorProps('login-password-error', errors.password?.message)}
          {...register('password')}
          className={inputCls}
        />
        {errors.password && <p id="login-password-error" className="text-feedback-error text-xs">{errors.password.message}</p>}
        <p className="text-sm">
          <Link to="/forgot-password" className="font-semibold text-brand-primary-pressed underline-offset-4 hover:underline">
            Forgot password?
          </Link>
        </p>
      </div>

      {serverError && <p role="alert" className="text-feedback-error text-sm">{serverError}</p>}

      <button
        type="submit"
        disabled={isSubmitting || mutation.isPending}
        className={cn(
          'w-full rounded-full bg-brand-primary-pressed px-5 py-3 font-semibold text-white shadow-lift',
          'disabled:opacity-60 disabled:cursor-not-allowed',
        )}
      >
        {isSubmitting || mutation.isPending ? 'Signing in…' : 'Sign in'}
      </button>
    </form>
  );
}

const inputCls = 'w-full rounded bg-surface-card px-3 py-2 outline-none border border-ink-muted/20 focus:border-brand-primary';
