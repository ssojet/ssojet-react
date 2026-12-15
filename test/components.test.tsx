import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { type ReactNode, StrictMode } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  AUTO_LOGIN_KEY,
  ProtectedRoute,
  SignedIn,
  SignedOut,
  SignInButton,
  SignOutButton,
} from '../src/components.js'
import { SSOJetProvider } from '../src/provider.js'
import { deferred, jsonResponse, mockFetch, SIGNED_IN, SIGNED_OUT } from './helpers.js'

function setup(body: unknown, ui: ReactNode, opts: { strict?: boolean; status?: number } = {}) {
  const onRedirect = vi.fn()
  const fetch = mockFetch(body instanceof Error ? body : jsonResponse(body, opts.status ?? 200))
  const tree = (
    <SSOJetProvider fetch={fetch} onRedirect={onRedirect}>
      {ui}
    </SSOJetProvider>
  )
  render(opts.strict ? <StrictMode>{tree}</StrictMode> : tree)
  return { onRedirect, fetch }
}

beforeEach(() => {
  window.sessionStorage.clear()
  window.history.replaceState(null, '', '/private?x=1')
})

describe('SignedIn / SignedOut', () => {
  const ui = (
    <>
      <SignedIn>
        <span>in</span>
      </SignedIn>
      <SignedOut>
        <span>out</span>
      </SignedOut>
    </>
  )

  it('render nothing while loading (no flicker)', () => {
    const pending = deferred<Response>()
    render(<SSOJetProvider fetch={mockFetch(() => pending.promise)}>{ui}</SSOJetProvider>)
    expect(screen.queryByText('in')).toBeNull()
    expect(screen.queryByText('out')).toBeNull()
  })

  it('signed in: only SignedIn renders', async () => {
    setup(SIGNED_IN, ui)
    await screen.findByText('in')
    expect(screen.queryByText('out')).toBeNull()
  })

  it('signed out: only SignedOut renders', async () => {
    setup(SIGNED_OUT, ui)
    await screen.findByText('out')
    expect(screen.queryByText('in')).toBeNull()
  })

  it('after a failed check: SignedOut renders', async () => {
    setup(new TypeError('offline'), ui)
    await screen.findByText('out')
  })
})

describe('ProtectedRoute', () => {
  const page = (props: Partial<Parameters<typeof ProtectedRoute>[0]> = {}) => (
    <ProtectedRoute fallback={<span>loading</span>} {...props}>
      <span>secret</span>
    </ProtectedRoute>
  )

  it('shows the fallback while loading', () => {
    const pending = deferred<Response>()
    render(<SSOJetProvider fetch={mockFetch(() => pending.promise)}>{page()}</SSOJetProvider>)
    expect(screen.getByText('loading')).toBeTruthy()
    expect(screen.queryByText('secret')).toBeNull()
  })

  it('renders children for a signed-in user, without redirecting', async () => {
    const { onRedirect } = setup(SIGNED_IN, page())
    await screen.findByText('secret')
    expect(onRedirect).not.toHaveBeenCalled()
  })

  it('sends a signed-out user to login once, returning to this page', async () => {
    const { onRedirect } = setup(SIGNED_OUT, page())
    await waitFor(() => expect(onRedirect).toHaveBeenCalledTimes(1))
    expect(onRedirect).toHaveBeenCalledWith(
      `/auth/login?returnTo=${encodeURIComponent('/private?x=1')}`,
    )
    expect(screen.queryByText('secret')).toBeNull()
    expect(screen.getByText('loading')).toBeTruthy()
  })

  it('redirects only once under StrictMode', async () => {
    const { onRedirect, fetch } = setup(SIGNED_OUT, page(), { strict: true })
    await waitFor(() => expect(onRedirect).toHaveBeenCalled())
    await new Promise((r) => setTimeout(r, 20))
    expect(onRedirect).toHaveBeenCalledTimes(1)
    expect(fetch).toHaveBeenCalledTimes(1)
  })

  it('passes loginOptions to login', async () => {
    const { onRedirect } = setup(SIGNED_OUT, page({ loginOptions: { connectionId: 'c1' } }))
    await waitFor(() => expect(onRedirect).toHaveBeenCalled())
    expect(onRedirect.mock.calls[0]![0]).toContain('connection_id=c1')
  })

  it('never redirects after a failed session check (no outage loop)', async () => {
    const { onRedirect } = setup(
      new TypeError('offline'),
      page({ unauthenticated: <span>unavailable</span> }),
    )
    await screen.findByText('unavailable')
    expect(onRedirect).not.toHaveBeenCalled()
    expect(screen.queryByText('secret')).toBeNull()
  })

  it('does not redirect when redirectToLogin is false', async () => {
    const { onRedirect } = setup(
      SIGNED_OUT,
      page({ redirectToLogin: false, unauthenticated: <span>please log in</span> }),
    )
    await screen.findByText('please log in')
    expect(onRedirect).not.toHaveBeenCalled()
  })

  it('stops a login loop: no second automatic redirect within 30 seconds', async () => {
    window.sessionStorage.setItem(AUTO_LOGIN_KEY, String(Date.now() - 2_000))
    const { onRedirect } = setup(SIGNED_OUT, page({ unauthenticated: <span>cookie blocked</span> }))
    await screen.findByText('cookie blocked')
    expect(onRedirect).not.toHaveBeenCalled()
  })

  it('redirects again once the loop window has passed', async () => {
    window.sessionStorage.setItem(AUTO_LOGIN_KEY, String(Date.now() - 60_000))
    const { onRedirect } = setup(SIGNED_OUT, page())
    await waitFor(() => expect(onRedirect).toHaveBeenCalledTimes(1))
  })

  it('clears the loop marker once signed in', async () => {
    window.sessionStorage.setItem(AUTO_LOGIN_KEY, String(Date.now()))
    setup(SIGNED_IN, page())
    await screen.findByText('secret')
    // Cleared in an effect that runs after the render: wait for it.
    await waitFor(() => expect(window.sessionStorage.getItem(AUTO_LOGIN_KEY)).toBeNull())
  })
})

describe('logout from a protected page', () => {
  it('only logs out: ProtectedRoute does not start a new login', async () => {
    const { onRedirect } = setup(
      SIGNED_IN,
      <ProtectedRoute fallback={<span>loading</span>}>
        <SignOutButton />
      </ProtectedRoute>,
    )
    fireEvent.click(await screen.findByRole('button', { name: 'Log out' }))
    await new Promise((r) => setTimeout(r, 20))
    expect(onRedirect).toHaveBeenCalledTimes(1)
    expect(onRedirect).toHaveBeenCalledWith('/auth/logout?returnTo=%2F')
  })
})

describe('buttons', () => {
  it('SignInButton starts login with its props', async () => {
    const { onRedirect } = setup(
      SIGNED_OUT,
      <SignInButton returnTo="/dashboard" connectionId="c1" className="btn" />,
    )
    const btn = await screen.findByRole('button', { name: 'Log in' })
    expect(btn.getAttribute('type')).toBe('button')
    expect(btn.className).toBe('btn')
    fireEvent.click(btn)
    const url = new URL(onRedirect.mock.calls[0]![0], 'https://app.example')
    expect(url.pathname).toBe('/auth/login')
    expect(url.searchParams.get('returnTo')).toBe('/dashboard')
    expect(url.searchParams.get('connection_id')).toBe('c1')
  })

  it('SignOutButton logs out, with custom children', async () => {
    const { onRedirect } = setup(SIGNED_IN, <SignOutButton returnTo="/bye">Sign out</SignOutButton>)
    fireEvent.click(await screen.findByRole('button', { name: 'Sign out' }))
    expect(onRedirect).toHaveBeenCalledWith('/auth/logout?returnTo=%2Fbye')
  })
})
