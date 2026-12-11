"use client";

/**
 * shadcn/ui-style wrappers over Radix, restyled to the Dark Horse dark theme.
 * Radix brings focus trapping, Escape, outside-click, scroll lock and screen-reader wiring;
 * tw-animate-css (imported by the app) drives the open/close animations via data-state.
 */
import * as React from "react";
import {
  Dialog as DialogPrimitive,
  Popover as PopoverPrimitive,
} from "radix-ui";
import { cn } from "./lib/cn";

export const Dialog = DialogPrimitive.Root;
export const DialogClose = DialogPrimitive.Close;
export const DialogTitle = DialogPrimitive.Title;

function DialogOverlay({ className }: { className?: string }) {
  return (
    <DialogPrimitive.Overlay
      className={cn(
        "fixed inset-0 z-[90] bg-black/60",
        "data-[state=open]:animate-in data-[state=open]:fade-in-0 data-[state=closed]:animate-out data-[state=closed]:fade-out-0",
        className,
      )}
    />
  );
}

type ContentProps = React.ComponentPropsWithoutRef<
  typeof DialogPrimitive.Content
> & {
  /** Accessible name, rendered visually hidden. Omit only when the children render a <DialogTitle>. */
  label?: string;
  overlayClassName?: string;
};

/**
 * Our dialogs open from state, not a Radix <Trigger>, so Radix has nothing to refocus on close.
 * Remember whatever had focus when the dialog opened and hand focus back to it.
 */
function useReturnFocus({ onOpenAutoFocus, onCloseAutoFocus }: ContentProps) {
  const opener = React.useRef<HTMLElement | null>(null);
  return {
    onOpenAutoFocus: (event: Event) => {
      opener.current = document.activeElement as HTMLElement | null;
      onOpenAutoFocus?.(event);
    },
    onCloseAutoFocus: (event: Event) => {
      onCloseAutoFocus?.(event);
      if (event.defaultPrevented) return;
      event.preventDefault();
      if (opener.current?.isConnected) opener.current.focus();
    },
  };
}

function withHiddenTitle(label: string | undefined, children: React.ReactNode) {
  return (
    <>
      {label ? (
        <DialogPrimitive.Title className="sr-only">
          {label}
        </DialogPrimitive.Title>
      ) : null}
      {children}
    </>
  );
}

/** Centered panel. */
export const DialogContent = React.forwardRef<HTMLDivElement, ContentProps>(
  ({ label, overlayClassName, className, children, ...props }, ref) => {
    const focus = useReturnFocus(props);
    return (
      <DialogPrimitive.Portal>
        <DialogOverlay className={overlayClassName} />
        <DialogPrimitive.Content
          ref={ref}
          aria-describedby={undefined}
          className={cn(
            "fixed left-1/2 top-1/2 z-[90] max-h-[min(92vh,900px)] w-[calc(100%-2rem)] -translate-x-1/2 -translate-y-1/2 overflow-y-auto overscroll-contain rounded-lg border-[0.5px] border-[#27272A] bg-[#09090B] shadow-2xl outline-none",
            "duration-200 data-[state=open]:animate-in data-[state=open]:fade-in-0 data-[state=open]:zoom-in-95 data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=closed]:zoom-out-95",
            className,
          )}
          {...props}
          {...focus}
        >
          {withHiddenTitle(label, children)}
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    );
  },
);
DialogContent.displayName = "DialogContent";

/** Right-hand drawer (shadcn "Sheet"). */
export const SheetContent = React.forwardRef<HTMLDivElement, ContentProps>(
  ({ label, overlayClassName, className, children, ...props }, ref) => {
    const focus = useReturnFocus(props);
    return (
      <DialogPrimitive.Portal>
        <DialogOverlay className={overlayClassName} />
        <DialogPrimitive.Content
          ref={ref}
          aria-describedby={undefined}
          className={cn(
            "fixed inset-y-0 right-0 z-[90] flex w-full flex-col border-l-[0.5px] border-[#27272A] bg-[#0D0D0D] shadow-2xl outline-none",
            "duration-300 ease-out data-[state=open]:animate-in data-[state=open]:slide-in-from-right data-[state=closed]:animate-out data-[state=closed]:slide-out-to-right data-[state=closed]:duration-200",
            className,
          )}
          {...props}
          {...focus}
        >
          {withHiddenTitle(label, children)}
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    );
  },
);
SheetContent.displayName = "SheetContent";

export const Popover = PopoverPrimitive.Root;
export const PopoverTrigger = PopoverPrimitive.Trigger;
export const PopoverAnchor = PopoverPrimitive.Anchor;

export const PopoverContent = React.forwardRef<
  HTMLDivElement,
  React.ComponentPropsWithoutRef<typeof PopoverPrimitive.Content>
>(({ className, sideOffset = 8, collisionPadding = 8, ...props }, ref) => (
  <PopoverPrimitive.Portal>
    <PopoverPrimitive.Content
      ref={ref}
      sideOffset={sideOffset}
      collisionPadding={collisionPadding}
      className={cn(
        "z-[100] max-h-[var(--radix-popover-content-available-height)] min-w-[140px] overflow-y-auto overscroll-contain rounded-lg border-[0.5px] border-[#27272A] bg-[#09090B] shadow-xl outline-none [scrollbar-width:thin]",
        "origin-[var(--radix-popover-content-transform-origin)] duration-150 data-[state=open]:animate-in data-[state=open]:fade-in-0 data-[state=open]:zoom-in-95 data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=closed]:zoom-out-95",
        className,
      )}
      {...props}
    />
  </PopoverPrimitive.Portal>
));
PopoverContent.displayName = "PopoverContent";
