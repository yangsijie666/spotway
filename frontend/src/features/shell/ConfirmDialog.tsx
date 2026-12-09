"use client";

import React, { useRef } from 'react';
import { Store } from 'lucide-react';
import { BeModal } from '@/components/ui/BeModal';
import { cn } from '@/lib/utils';

export interface ConfirmSubject {
  title: string;
  subtitle?: string;
  thumbUrl?: string;
  badge?: string;
}

export interface ConfirmRequest {
  title: string;
  message?: string;
  confirmLabel?: string;
  cancelLabel?: string;
  isDanger?: boolean;
  subject?: ConfirmSubject;
  onConfirm: () => void;
}

interface Props {
  request: ConfirmRequest | null;
  onClose: () => void;
}

export const ConfirmDialog: React.FC<Props> = ({ request, onClose }) => {
  const cancelBtnRef = useRef<HTMLButtonElement | null>(null);
  const confirmBtnRef = useRef<HTMLButtonElement | null>(null);
  const hasMessage = Boolean(request?.message?.trim());

  return (
    <BeModal
      open={Boolean(request)}
      onClose={onClose}
      variant="alert"
      role="alertdialog"
      ariaDescribedBy={hasMessage ? 'sw_confirm_dialog_desc' : undefined}
      width="small"
      zIndex={680}
      title={request?.title ?? ''}
      initialFocusRef={request?.isDanger ? cancelBtnRef : confirmBtnRef}
      footer={
        request ? (
          <div className="grid w-full grid-cols-2 gap-2.5">
            <button
              ref={cancelBtnRef}
              type="button"
              onClick={onClose}
              className="inline-flex h-9 w-full cursor-pointer items-center justify-center rounded-[10px] bg-card px-3.5 text-[13px] font-medium text-foreground ring-1 ring-inset ring-black/[0.09] transition-[background-color,transform] duration-150 hover:bg-foreground/[0.06] active:scale-[0.985] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2"
            >
              {request.cancelLabel || '取消'}
            </button>
            <button
              ref={confirmBtnRef}
              type="button"
              onClick={() => {
                const cb = request.onConfirm;
                onClose();
                cb();
              }}
              className={cn(
                'inline-flex h-9 w-full cursor-pointer items-center justify-center rounded-[10px] px-3.5 text-[13px] font-medium text-white shadow-[0_1px_2px_rgb(0_0_0/0.12)] transition-[background-color,transform] duration-150 active:scale-[0.985] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-offset-2',
                request.isDanger
                  ? 'bg-[#C82D26] hover:bg-[#B42318] focus-visible:ring-[#C82D26]'
                  : 'bg-primary text-primary-foreground hover:bg-primary/90 focus-visible:ring-primary',
              )}
            >
              {request.confirmLabel || '确认'}
            </button>
          </div>
        ) : undefined
      }
    >
      {request && (
        <div className="flex flex-col gap-3">
          {hasMessage && (
            <p
              id="sw_confirm_dialog_desc"
              className="m-0 text-pretty text-[13.5px] leading-[1.55] text-muted-foreground"
            >
              {request.message}
            </p>
          )}

          {request.subject && (
            <div className="flex items-center gap-3 rounded-[12px] bg-card px-3 py-2.5 ring-1 ring-inset ring-black/[0.055]">
              {request.subject.thumbUrl ? (
                <img
                  src={request.subject.thumbUrl}
                  alt=""
                  aria-hidden="true"
                  className="h-9 w-9 shrink-0 rounded-[8px] object-cover ring-1 ring-black/[0.06]"
                />
              ) : request.subject.badge ? (
                <span
                  aria-hidden="true"
                  className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-[8px] bg-background font-mono text-[12px] font-semibold tracking-tight text-foreground ring-1 ring-inset ring-black/[0.08]"
                >
                  {request.subject.badge}
                </span>
              ) : (
                <span
                  aria-hidden="true"
                  className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-[8px] bg-background text-muted-foreground ring-1 ring-inset ring-black/[0.08]"
                >
                  <Store className="size-4" strokeWidth={1.6} />
                </span>
              )}
              <div className="min-w-0 flex-1">
                <div className="truncate text-[13px] font-semibold leading-snug text-foreground">
                  {request.subject.title}
                </div>
                {request.subject.subtitle && (
                  <div className="mt-0.5 truncate text-[12px] leading-snug text-muted-foreground">
                    {request.subject.subtitle}
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
      )}
    </BeModal>
  );
};
