import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { useMutation } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { ResetPasswordPayload, updatePassword } from '@/api/auth';
import { PasswordInput } from '@/components/PasswordInput';
import { cn } from '@/utils/cn';

const inputCls = 'w-full rounded bg-surface-card px-3 py-2 outline-none border border-ink-muted/20 focus:border-brand-primary';
const linkCls = 'font-semibold text-brand-primary-pressed underline-offset-4 hover:underline';
const buttonCls = cn(
  'w-full rounded-full bg-brand-primary-pressed px-5 py-3 font-semibold text-white shadow-lift',
  'disabled:opacity-60 disabled:cursor-not-allowed',
);
const FIELDS = [
  { name: 'password', label: 'New password', fieldName: 'new password' },
  { name: 'confirmPassword', label: 'Confirm new password', fieldName: 'confirm new password' },
] as const;

export function ResetPasswordForm() {
  const { register, handleSubmit, formState: { errors } } = useForm<ResetPasswordPayload>({
    resolver: zodResolver(ResetPasswordPayload),
    defaultValues: { password: '', confirmPassword: '' },
  });
  const mutation = useMutation({
    mutationFn: (data: ResetPasswordPayload) => updatePassword(data.password),
  });

  if (mutation.isSuccess) {
    return (
      <div className="space-y-4">
        <p role="status" className="text-ink-lead">Your new password is saved.</p>
        <Link to="/" className={cn('block', linkCls)}>Continue to fofafu</Link>
      </div>
    );
  }

  return (
    <form onSubmit={handleSubmit((data) => mutation.mutate(data))} className="space-y-4" noValidate>
      {FIELDS.map(({ name, label, fieldName }) => (
        <div key={name} className="space-y-1">
          <label htmlFor={`reset-${name}`} className="block text-sm font-medium">{label}</label>
          <PasswordInput
            id={`reset-${name}`}
            fieldName={fieldName}
            autoComplete="new-password"
            aria-invalid={Boolean(errors[name])}
            aria-describedby={errors[name] ? `reset-${name}-error` : undefined}
            {...register(name)}
            className={inputCls}
          />
          {errors[name] && <p id={`reset-${name}-error`} className="text-feedback-error text-xs">{errors[name]?.message}</p>}
        </div>
      ))}

      {mutation.isError && <p role="alert" className="text-feedback-error text-sm">{mutation.error.message}</p>}

      <button type="submit" disabled={mutation.isPending} className={buttonCls}>
        {mutation.isPending ? 'Saving…' : 'Save new password'}
      </button>
    </form>
  );
}
