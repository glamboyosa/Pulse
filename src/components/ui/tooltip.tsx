'use client'

import * as React from 'react'
import * as TooltipPrimitive from '@radix-ui/react-tooltip'

import { cn } from '@/lib/utils'

// One provider for the app, so moving between neighbouring controls shows the
// next tooltip at once instead of waiting out the delay again.
const TooltipProvider = ({ children }: { children: React.ReactNode }) => (
  <TooltipPrimitive.Provider delayDuration={400} skipDelayDuration={300}>
    {children}
  </TooltipPrimitive.Provider>
)

/**
 * A short label on hover and keyboard focus. Radix doesn't open it on touch,
 * so it repeats what the control already says (its text or aria-label) and
 * never carries anything a touch user needs.
 */
const Tooltip = ({
  content,
  children,
  className,
}: {
  content: React.ReactNode
  /** One element that takes focus or wraps something that does. */
  children: React.ReactElement
  className?: string
}) => (
  <TooltipPrimitive.Root>
    <TooltipPrimitive.Trigger asChild>{children}</TooltipPrimitive.Trigger>
    <TooltipPrimitive.Portal>
      <TooltipPrimitive.Content
        sideOffset={6}
        collisionPadding={8}
        className={cn(
          'z-50 max-w-60 origin-(--radix-tooltip-content-transform-origin) rounded-md bg-foreground px-2 py-1 text-xs font-bold text-background text-balance animate-in fade-in-0 zoom-in-95 duration-100 ease-out data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=closed]:zoom-out-95 motion-reduce:animate-none',
          className,
        )}
      >
        {content}
      </TooltipPrimitive.Content>
    </TooltipPrimitive.Portal>
  </TooltipPrimitive.Root>
)

export { Tooltip, TooltipProvider }
