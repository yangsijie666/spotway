"use client";

import React, { forwardRef } from 'react';
import { Button, type ButtonProps } from '@/components/motion/button/base';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/motion/tooltip';
import { cn } from '@/lib/utils';

export interface BeIconButtonProps extends Omit<ButtonProps, 'size' | 'children'> {
  label: string;
  icon: React.ReactNode;
  showTooltip?: boolean;
  compact?: boolean;
}

export const BeIconButton = forwardRef<HTMLButtonElement, BeIconButtonProps>(
  function BeIconButton(
    {
      label,
      icon,
      variant = 'ghost',
      showTooltip = false,
      compact = false,
      className,
      disabled,
      'aria-label': ariaLabelProp,
      ...rest
    },
    ref,
  ) {
    const hasCustomAriaLabel = Boolean(ariaLabelProp && ariaLabelProp !== label);
    const useTooltipAsLabel = showTooltip && !disabled && !hasCustomAriaLabel;

    const btn = (
      <Button
        ref={ref}
        variant={variant}
        size="icon"
        disabled={disabled}
        aria-label={useTooltipAsLabel ? undefined : (ariaLabelProp ?? label)}
        className={cn(compact ? 'h-7 w-7' : 'h-8 w-8', className)}
        {...rest}
      >
        {icon}
      </Button>
    );

    if (!showTooltip) return btn;

    if (disabled) {
      return (
        <Tooltip openOnTap={false}>
          <TooltipTrigger asChild>
            <span className="inline-flex">{btn}</span>
          </TooltipTrigger>
          <TooltipContent>{label}</TooltipContent>
        </Tooltip>
      );
    }

    return (
      <Tooltip asLabel={useTooltipAsLabel} openOnTap={false}>
        <TooltipTrigger asChild>{btn}</TooltipTrigger>
        <TooltipContent>{label}</TooltipContent>
      </Tooltip>
    );
  },
);
