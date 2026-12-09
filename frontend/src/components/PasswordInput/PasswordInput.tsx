import { forwardRef, useState, type InputHTMLAttributes } from 'react';
import { EyeIcon, EyeOffIcon } from '@/components/icons';
import { cn } from '@/utils/cn';

export interface PasswordInputProps extends Omit<InputHTMLAttributes<HTMLInputElement>, 'type'> {
  /** Names the button ("Show <fieldName>") so two fields on one page stay distinguishable. */
  fieldName?: string;
}

export const PasswordInput = forwardRef<HTMLInputElement, PasswordInputProps>(
  function PasswordInput({ className, fieldName = 'password', ...props }, ref) {
    const [visible, setVisible] = useState(false);
    const Icon = visible ? EyeOffIcon : EyeIcon;

    return (
      <div className="relative">
        <input
          {...props}
          ref={ref}
          type={visible ? 'text' : 'password'}
          autoCapitalize="none"
          autoCorrect="off"
          spellCheck={false}
          className={cn(className, 'pr-12 [&::-ms-reveal]:hidden')}
        />
        <button
          type="button"
          onClick={() => setVisible((current) => !current)}
          aria-label={`${visible ? 'Hide' : 'Show'} ${fieldName}`}
          className={cn(
            'absolute right-0 top-1/2 flex h-11 w-11 -translate-y-1/2 items-center justify-center rounded',
            'text-ink-muted hover:text-ink-lead',
            'focus-visible:outline focus-visible:outline-2 focus-visible:outline-brand-primary-pressed',
          )}
        >
          <Icon className="h-5 w-5" />
        </button>
      </div>
    );
  },
);
