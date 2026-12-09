"use client";

import React from 'react';
import {
  Alert,
  AlertContent,
  AlertDescription,
  AlertIcon,
  type AlertVariant,
} from '@/components/motion/alert';
import { cn } from '@/lib/utils';

interface BeAlertProps {
  variant?: AlertVariant;
  className?: string;
  children: React.ReactNode;
}

const VARIANT_SURFACE: Record<AlertVariant, string> = {
  default: 'border-border-strong bg-card text-foreground',
  info: 'border-blue-500/25 bg-blue-500/10 text-blue-900 dark:text-blue-200',
  success: 'border-emerald-600/25 bg-emerald-600/10 text-emerald-900 dark:text-emerald-200',
  warning: 'border-amber-500/30 bg-amber-500/10 text-amber-900 dark:text-amber-200',
  destructive: 'border-destructive/30 bg-destructive/10 text-destructive',
};

export const BeAlert: React.FC<BeAlertProps> = ({
  variant = 'warning',
  className,
  children,
}) => {
  return (
    <Alert
      variant={variant}
      className={cn(
        'rounded-xl border px-3 py-2 text-xs leading-relaxed',
        VARIANT_SURFACE[variant],
        className,
      )}
    >
      <AlertIcon />
      <AlertContent>
        <AlertDescription className="text-xs leading-relaxed text-current">
          {children}
        </AlertDescription>
      </AlertContent>
    </Alert>
  );
};
