import { motion } from 'motion/react';
import React, { useCallback, useState } from 'react';

interface Ripple {
  id: number;
  x: number;
  y: number;
  size: number;
}

export interface RippleButtonProps
  extends Omit<
    React.ButtonHTMLAttributes<HTMLButtonElement>,
    'onAnimationStart' | 'onDragStart' | 'onDragEnd' | 'onDrag'
  > {
  variant?: 'primary' | 'secondary' | 'ghost' | 'danger';
  size?: 'sm' | 'md' | 'lg';
}

const VARIANT_CLASSES: Record<NonNullable<RippleButtonProps['variant']>, string> = {
  primary:
    'bg-gradient-to-r from-[#7C3AED] to-[#06B6D4] text-white font-semibold shadow-[0_10px_30px_-10px_rgba(124,58,237,0.65)] hover:shadow-[0_14px_34px_-8px_rgba(6,182,212,0.55)]',
  secondary:
    'bg-slate-900/5 dark:bg-white/[0.06] text-slate-900 dark:text-slate-100 border border-slate-200/90 dark:border-white/[0.1] hover:bg-slate-900/10 dark:hover:bg-white/[0.11] font-medium',
  ghost:
    'bg-transparent text-slate-700 dark:text-slate-300 hover:bg-slate-900/5 dark:hover:bg-white/[0.07] font-medium',
  danger:
    'bg-rose-500/10 text-rose-600 dark:text-rose-400 border border-rose-500/20 hover:bg-rose-500/20 font-medium',
};

const SIZE_CLASSES: Record<NonNullable<RippleButtonProps['size']>, string> = {
  sm: 'min-h-[40px] px-3.5 py-2 text-xs rounded-xl gap-1.5',
  md: 'min-h-[44px] px-5 py-2.5 text-sm rounded-xl gap-2',
  lg: 'min-h-[50px] px-6 py-3 text-sm sm:text-base rounded-2xl gap-2.5',
};

export const RippleButton: React.FC<RippleButtonProps> = ({
  variant = 'primary',
  size = 'md',
  className = '',
  onClick,
  disabled,
  children,
  type = 'button',
  ...rest
}) => {
  const [ripples, setRipples] = useState<Ripple[]>([]);

  const handleClick = useCallback(
    (e: React.MouseEvent<HTMLButtonElement>) => {
      if (disabled) return;
      const rect = e.currentTarget.getBoundingClientRect();
      const sizePx = Math.max(rect.width, rect.height);
      const ripple: Ripple = {
        id: Date.now() + Math.random(),
        x: e.clientX - rect.left,
        y: e.clientY - rect.top,
        size: sizePx,
      };
      setRipples((prev) => [...prev.slice(-3), ripple]);
      window.setTimeout(() => {
        setRipples((prev) => prev.filter((r) => r.id !== ripple.id));
      }, 540);
      onClick?.(e);
    },
    [disabled, onClick],
  );

  return (
    <motion.button
      type={type}
      disabled={disabled}
      onClick={handleClick}
      whileHover={disabled ? undefined : { scale: 1.015 }}
      whileTap={disabled ? undefined : { scale: 0.975 }}
      transition={{ duration: 0.16, ease: [0.16, 1, 0.3, 1] }}
      className={`relative inline-flex items-center justify-center overflow-hidden whitespace-nowrap shrink-0 select-none transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-500 focus-visible:ring-offset-2 focus-visible:ring-offset-white dark:focus-visible:ring-offset-[#0B1020] disabled:opacity-50 disabled:pointer-events-none cursor-pointer ${VARIANT_CLASSES[variant]} ${SIZE_CLASSES[size]} ${className}`}
      {...rest}
    >
      {ripples.map((r) => (
        <span
          key={r.id}
          aria-hidden="true"
          className="pointer-events-none absolute rounded-full bg-white/35 animate-ripple"
          style={{
            left: r.x,
            top: r.y,
            width: r.size,
            height: r.size,
          }}
        />
      ))}
      <span className="relative z-10 inline-flex items-center justify-center gap-2">{children}</span>
    </motion.button>
  );
};
