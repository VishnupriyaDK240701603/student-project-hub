import React, { forwardRef } from "react";

export type ButtonVariant = "primary" | "secondary" | "outline" | "ghost" | "danger";
export type ButtonSize = "sm" | "md" | "lg";

export interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: ButtonSize;
  isLoading?: boolean;
  leftIcon?: React.ReactNode;
  rightIcon?: React.ReactNode;
}

const variantStyles: Record<ButtonVariant, string> = {
  primary:
    "border border-emerald-200/40 bg-emerald-500/75 text-white backdrop-blur-xl shadow-[inset_0_1px_0_rgba(255,255,255,.34),0_5px_18px_rgba(5,40,30,.2)] hover:bg-emerald-400/80 hover:shadow-[0_0_20px_rgba(80,220,190,.3)] active:translate-y-px active:shadow-inner focus-visible:ring-emerald-300 focus-visible:ring-offset-[#071b16]",
  secondary:
    "border border-emerald-300/35 bg-white/55 text-[#15392b] backdrop-blur-xl shadow-[inset_0_1px_0_rgba(255,255,255,.7),0_3px_12px_rgba(10,50,35,.08)] hover:bg-emerald-100/65 active:translate-y-px dark:border-emerald-200/20 dark:bg-emerald-900/35 dark:text-emerald-50 dark:hover:bg-emerald-800/45 focus-visible:ring-emerald-400",
  outline:
    "border border-emerald-300/35 bg-white/35 text-[#173b2c] backdrop-blur-xl shadow-[inset_0_1px_0_rgba(255,255,255,.45)] hover:border-emerald-500/50 hover:bg-emerald-50/60 dark:border-emerald-100/20 dark:bg-emerald-950/30 dark:text-emerald-50 dark:hover:border-emerald-300/50 dark:hover:bg-emerald-800/35 focus-visible:ring-emerald-400",
  ghost:
    "bg-white/20 text-[#315a48] backdrop-blur-lg hover:bg-emerald-100/50 dark:bg-white/5 dark:text-emerald-100/80 dark:hover:bg-emerald-300/10 focus-visible:ring-emerald-400",
  danger:
    "border border-rose-200/30 bg-gradient-to-b from-rose-600 to-rose-800 text-white shadow-[inset_0_1px_0_rgba(255,255,255,.16),0_4px_12px_rgba(100,15,30,.22)] hover:from-rose-500 hover:to-rose-700 active:translate-y-px focus-visible:ring-rose-400",
};

const sizeStyles: Record<ButtonSize, string> = {
  sm: "text-xs px-3 py-1.5 gap-1.5 rounded-full",
  md: "text-sm px-4 py-2 gap-2 rounded-full",
  lg: "text-base px-5 py-2.5 gap-2.5 rounded-full font-semibold",
};

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(
  (
    {
      variant = "primary",
      size = "md",
      isLoading = false,
      leftIcon,
      rightIcon,
      children,
      disabled,
      className = "",
      ...props
    },
    ref,
  ) => {
    return (
      <button
        ref={ref}
        disabled={disabled || isLoading}
        aria-busy={isLoading}
        className={`inline-flex items-center justify-center font-semibold transition-all duration-200 ease-out focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-offset-2 disabled:opacity-50 disabled:cursor-not-allowed motion-reduce:transition-none ${variantStyles[variant]} ${sizeStyles[size]} ${className}`}
        {...props}
      >
        {isLoading && (
          <svg
            className="animate-spin -ml-0.5 h-4 w-4 text-current"
            xmlns="http://www.w3.org/2000/svg"
            fill="none"
            viewBox="0 0 24 24"
            aria-hidden="true"
          >
            <circle
              className="opacity-25"
              cx="12"
              cy="12"
              r="10"
              stroke="currentColor"
              strokeWidth="4"
            />
            <path
              className="opacity-75"
              fill="currentColor"
              d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z"
            />
          </svg>
        )}
        {!isLoading && leftIcon}
        <span>{children}</span>
        {!isLoading && rightIcon}
      </button>
    );
  },
);

Button.displayName = "Button";
