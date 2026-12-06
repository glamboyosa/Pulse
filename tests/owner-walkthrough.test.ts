// @vitest-environment jsdom
import React from 'react'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import {
  OwnerWalkthrough,
  ReplayWalkthrough,
} from '@/components/owner-walkthrough'

vi.mock('next/link', () => ({
  default: ({ href, ...props }: { href: string }) =>
    React.createElement('a', { href, ...props }),
}))

const props = {
  userId: 'owner-1',
  email: 'owner@example.test',
  question: null,
  logoUrl: null,
  testPath: '/f/test-cafe?test=abc.def',
  testNotesLeft: 3,
}

// One dashboard visit: a fresh page with what this device remembers.
const visit = ({ autoStart }: { autoStart: boolean }) => {
  cleanup()
  // What the server would have read from the request.
  const cookie = document.cookie
    .split('; ')
    .find((pair) => pair.startsWith('pulse-walkthrough-owner-1='))
  const saved = cookie ? decodeURIComponent(cookie.split('=')[1]) : null
  const client = new QueryClient()
  client.setQueryData(['feedback'], { feedback: [] })
  return render(
    React.createElement(
      QueryClientProvider,
      { client },
      React.createElement(OwnerWalkthrough, { ...props, autoStart, saved }),
      React.createElement(ReplayWalkthrough, {
        userId: props.userId,
        autoStart,
        saved,
      }),
    ),
  )
}

const walkthrough = () => screen.queryByRole('region', { name: /./ })

beforeEach(() => {
  document.cookie = 'pulse-walkthrough-owner-1=; max-age=0; path=/'
  vi.stubGlobal(
    'fetch',
    vi.fn().mockResolvedValue(Response.json({ feedback: [] })),
  )
})

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

describe('owner walkthrough', () => {
  it('opens by itself on a first visit with no notes', () => {
    visit({ autoStart: true })
    expect(walkthrough()).toHaveProperty(
      'textContent',
      expect.stringContaining('Set your question and logo'),
    )
    expect(screen.queryByRole('button', { name: /replay/i })).toBeNull()
  })

  it("stays open when the owner's first note arrives mid-read", () => {
    const { rerender } = visit({ autoStart: true })
    const client = new QueryClient()
    client.setQueryData(['feedback'], { feedback: [] })
    rerender(
      React.createElement(
        QueryClientProvider,
        { client },
        React.createElement(OwnerWalkthrough, {
          ...props,
          autoStart: false,
          saved: null,
        }),
      ),
    )
    expect(walkthrough()?.textContent).toContain('Step 1 of 5')
  })

  it('stays closed for an owner who already has notes', () => {
    visit({ autoStart: false })
    expect(walkthrough()).toBeNull()
    expect(screen.getByRole('button', { name: /replay/i })).toBeTruthy()
  })

  it('stays skipped on later visits, and replays from the first step', () => {
    visit({ autoStart: true })
    fireEvent.click(screen.getByRole('button', { name: 'Next' }))
    expect(walkthrough()?.textContent).toContain('Leave yourself a test note')
    fireEvent.click(screen.getByRole('button', { name: 'Skip' }))
    expect(walkthrough()).toBeNull()

    visit({ autoStart: true })
    expect(walkthrough()).toBeNull()

    fireEvent.click(screen.getByRole('button', { name: /replay/i }))
    expect(walkthrough()?.textContent).toContain('Step 1 of 5')
    expect(screen.queryByRole('button', { name: /replay/i })).toBeNull()
  })

  it('picks up where the owner left off, and closes for good on Finish', () => {
    visit({ autoStart: true })
    fireEvent.click(screen.getByRole('button', { name: 'Next' }))
    fireEvent.click(screen.getByRole('button', { name: 'Next' }))

    visit({ autoStart: false })
    expect(walkthrough()?.textContent).toContain('Watch it arrive')

    fireEvent.click(screen.getByRole('button', { name: 'Next' }))
    fireEvent.click(screen.getByRole('button', { name: 'Next' }))
    fireEvent.click(screen.getByRole('button', { name: 'Finish' }))
    expect(walkthrough()).toBeNull()

    visit({ autoStart: true })
    expect(walkthrough()).toBeNull()
  })
})
