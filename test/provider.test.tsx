import { act, render, renderHook, screen, waitFor } from '@testing-library/react'
import { type ReactNode, StrictMode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { SSOJetReactError } from '../src/errors.js'
import { SSOJetProvider, useAuth, useUser } from '../src/provider.js'
import { deferred, jsonResponse, mockFetch, SIGNED_IN, SIGNED_OUT, USER } from './helpers.js'

function wrap(props: Omit<Parameters<typeof SSOJetProvider>[0], 'children'>, strict = false) {
  return ({ children }: { children: ReactNode }) => {
    const tree = <SSOJetProvider {...props}>{children}</SSOJetProvider>
    return strict ? <StrictMode>{tree}</StrictMode> : tree
  }
}

beforeEach(() => {
  window.history.replaceState(null, '', '/current/page?tab=1#top')
})
afterEach(() => {
  vi.useRealTimers()
})

describe('SSOJetProvider: session check', () => {
  it('starts loading, then exposes the signed-in user', async () => {
    const fetch = mockFetch(jsonResponse(SIGNED_IN))
    const { result } = renderHook(() => useAuth(), { wrapper: wrap({ fetch }) })
    expect(result.current.isLoading).toBe(true)
    expect(result.current.user).toBeNull()
    await waitFor(() => expect(result.current.isLoading).toBe(false))
    expect(result.current.isAuthenticated).toBe(true)
    expect(result.current.user).toEqual(USER)
    expect(result.current.error).toBeNull()
    expect(fetch).toHaveBeenCalledTimes(1)
  })

  it('fetches once on mount under React.StrictMode', async () => {
    const fetch = mockFetch(jsonResponse(SIGNED_IN))
    const { result } = renderHook(() => useAuth(), { wrapper: wrap({ fetch }, true) })
    await waitFor(() => expect(result.current.isLoading).toBe(false))
    expect(fetch).toHaveBeenCalledTimes(1)
    expect(result.current.isAuthenticated).toBe(true)
  })

  it('exposes signed out', async () => {
    const { result } = renderHook(() => useAuth(), {
      wrapper: wrap({ fetch: mockFetch(jsonResponse(SIGNED_OUT)) }),
    })
    await waitFor(() => expect(result.current.isLoading).toBe(false))
    expect(result.current.isAuthenticated).toBe(false)
    expect(result.current.user).toBeNull()
    expect(result.current.error).toBeNull()
  })

  it('treats 401 as signed out, not an error', async () => {
    const { result } = renderHook(() => useAuth(), {
      wrapper: wrap({ fetch: mockFetch(jsonResponse({}, 401)) }),
    })
    await waitFor(() => expect(result.current.isLoading).toBe(false))
    expect(result.current.isAuthenticated).toBe(false)
    expect(result.current.error).toBeNull()
  })

  it.each([
    ['network error', () => mockFetch(new TypeError('Failed to fetch')), 'network_error'],
    ['500', () => mockFetch(jsonResponse({}, 500)), 'http_error'],
    ['malformed JSON', () => mockFetch(new Response('not json')), 'invalid_response'],
    ['wrong shape', () => mockFetch(jsonResponse({ ok: true })), 'invalid_response'],
  ])('on %s: signed out with a typed error, no console noise', async (_l, make, code) => {
    const spy = vi.spyOn(console, 'error')
    const warn = vi.spyOn(console, 'warn')
    const { result } = renderHook(() => useAuth(), { wrapper: wrap({ fetch: make() }) })
    await waitFor(() => expect(result.current.isLoading).toBe(false))
    expect(result.current.isAuthenticated).toBe(false)
    expect(result.current.error).toBeInstanceOf(SSOJetReactError)
    expect(result.current.error?.code).toBe(code)
    expect(spy).not.toHaveBeenCalled()
    expect(warn).not.toHaveBeenCalled()
  })

  it('uses the baseUrl', async () => {
    const fetch = mockFetch(jsonResponse(SIGNED_OUT))
    renderHook(() => useAuth(), { wrapper: wrap({ fetch, baseUrl: 'https://api.example.com/' }) })
    await waitFor(() => expect(fetch).toHaveBeenCalled())
    expect(fetch.mock.calls[0]![0]).toBe('https://api.example.com/auth/session')
  })

  it('refuses an unsafe baseUrl', () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    expect(() =>
      renderHook(() => useAuth(), {
        wrapper: wrap({
          fetch: mockFetch(jsonResponse(SIGNED_OUT)),
          baseUrl: 'javascript:alert(1)',
        }),
      }),
    ).toThrow(/http: or https:/)
  })
})

describe('SSOJetProvider: refresh', () => {
  it('refresh() re-checks and updates the user', async () => {
    const fetch = mockFetch(jsonResponse(SIGNED_OUT), jsonResponse(SIGNED_IN))
    const { result } = renderHook(() => useAuth(), { wrapper: wrap({ fetch }) })
    await waitFor(() => expect(result.current.isLoading).toBe(false))
    expect(result.current.isAuthenticated).toBe(false)
    await act(() => result.current.refresh())
    expect(result.current.isAuthenticated).toBe(true)
    expect(fetch).toHaveBeenCalledTimes(2)
  })

  it('keeps the user (no flicker) when a later check fails', async () => {
    const fetch = mockFetch(jsonResponse(SIGNED_IN), new TypeError('offline'))
    const { result } = renderHook(() => useAuth(), { wrapper: wrap({ fetch }) })
    await waitFor(() => expect(result.current.isAuthenticated).toBe(true))
    await act(() => result.current.refresh())
    expect(result.current.isAuthenticated).toBe(true)
    expect(result.current.user).toEqual(USER)
    expect(result.current.error?.code).toBe('network_error')
  })

  it('does not show a loading state during a refresh', async () => {
    const slow = deferred<Response>()
    const fetch = mockFetch(jsonResponse(SIGNED_IN), () => slow.promise)
    const { result } = renderHook(() => useAuth(), { wrapper: wrap({ fetch }) })
    await waitFor(() => expect(result.current.isAuthenticated).toBe(true))
    let p!: Promise<void>
    act(() => {
      p = result.current.refresh()
    })
    expect(result.current.isLoading).toBe(false)
    expect(result.current.isAuthenticated).toBe(true)
    slow.resolve(jsonResponse(SIGNED_IN))
    await act(() => p)
  })

  it('shares one request between concurrent refresh() calls', async () => {
    const slow = deferred<Response>()
    const fetch = mockFetch(jsonResponse(SIGNED_IN), () => slow.promise)
    const { result } = renderHook(() => useAuth(), { wrapper: wrap({ fetch }) })
    await waitFor(() => expect(result.current.isLoading).toBe(false))
    let a!: Promise<void>
    let b!: Promise<void>
    act(() => {
      a = result.current.refresh()
      b = result.current.refresh()
    })
    expect(a).toBe(b)
    slow.resolve(jsonResponse(SIGNED_IN))
    await act(() => Promise.all([a, b]))
    expect(fetch).toHaveBeenCalledTimes(2)
  })

  it('re-checks on window focus, throttled', async () => {
    const fetch = mockFetch(jsonResponse(SIGNED_IN))
    const { result } = renderHook(() => useAuth(), { wrapper: wrap({ fetch }) })
    await waitFor(() => expect(result.current.isLoading).toBe(false))
    act(() => {
      window.dispatchEvent(new Event('focus'))
    })
    expect(fetch).toHaveBeenCalledTimes(1) // within the throttle window

    const now = Date.now()
    vi.spyOn(Date, 'now').mockReturnValue(now + 6_000)
    await act(async () => {
      window.dispatchEvent(new Event('focus'))
    })
    await waitFor(() => expect(fetch).toHaveBeenCalledTimes(2))
  })

  it('does not re-check on focus when refetchOnWindowFocus is false', async () => {
    const fetch = mockFetch(jsonResponse(SIGNED_IN))
    const { result } = renderHook(() => useAuth(), {
      wrapper: wrap({ fetch, refetchOnWindowFocus: false }),
    })
    await waitFor(() => expect(result.current.isLoading).toBe(false))
    vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 60_000)
    act(() => {
      window.dispatchEvent(new Event('focus'))
    })
    expect(fetch).toHaveBeenCalledTimes(1)
  })

  it('re-checks when restored from the back/forward cache', async () => {
    const fetch = mockFetch(jsonResponse(SIGNED_IN))
    const { result } = renderHook(() => useAuth(), { wrapper: wrap({ fetch }) })
    await waitFor(() => expect(result.current.isLoading).toBe(false))
    const ev = new Event('pageshow') as PageTransitionEvent
    Object.defineProperty(ev, 'persisted', { value: true })
    await act(async () => {
      window.dispatchEvent(ev)
    })
    await waitFor(() => expect(fetch).toHaveBeenCalledTimes(2))
  })

  it('does not update state after unmount', async () => {
    const slow = deferred<Response>()
    const spy = vi.spyOn(console, 'error')
    const { unmount } = renderHook(() => useAuth(), {
      wrapper: wrap({ fetch: mockFetch(() => slow.promise) }),
    })
    unmount()
    slow.resolve(jsonResponse(SIGNED_IN))
    await new Promise((r) => setTimeout(r, 10))
    expect(spy).not.toHaveBeenCalled()
  })
})

describe('login and logout', () => {
  async function ready(props: Omit<Parameters<typeof SSOJetProvider>[0], 'children'> = {}) {
    const onRedirect = vi.fn()
    const fetch = vi.fn(async () => jsonResponse(SIGNED_IN))
    const { result } = renderHook(() => useAuth(), {
      wrapper: wrap({ fetch, onRedirect, ...props }),
    })
    await waitFor(() => expect(result.current.isLoading).toBe(false))
    return { result, onRedirect, fetch }
  }

  it('login() navigates to /auth/login and returns to the current page by default', async () => {
    const { result, onRedirect, fetch } = await ready()
    act(() => result.current.login())
    expect(onRedirect).toHaveBeenCalledWith(
      `/auth/login?returnTo=${encodeURIComponent('/current/page?tab=1#top')}`,
    )
    expect(fetch).toHaveBeenCalledTimes(1) // navigation, not a fetch
  })

  it('login() encodes returnTo, connectionId, loginHint and params', async () => {
    const { result, onRedirect } = await ready({ baseUrl: 'https://api.example.com' })
    act(() =>
      result.current.login({
        returnTo: '/a b?x=1&y=2',
        connectionId: 'conn_1',
        loginHint: 'ada@acme.com',
        params: { prompt: 'login' },
      }),
    )
    const url = new URL(onRedirect.mock.calls[0]![0])
    expect(url.origin + url.pathname).toBe('https://api.example.com/auth/login')
    expect(url.searchParams.get('returnTo')).toBe('/a b?x=1&y=2')
    expect(url.searchParams.get('connection_id')).toBe('conn_1')
    expect(url.searchParams.get('login_hint')).toBe('ada@acme.com')
    expect(url.searchParams.get('prompt')).toBe('login')
  })

  it('keeps connection_id and login_hint from params when the options are not set', async () => {
    const { result, onRedirect } = await ready()
    act(() =>
      result.current.login({ params: { connection_id: 'p_conn', login_hint: 'p@acme.com' } }),
    )
    const url = new URL(onRedirect.mock.calls[0]![0], 'https://app.example')
    expect(url.searchParams.get('connection_id')).toBe('p_conn')
    expect(url.searchParams.get('login_hint')).toBe('p@acme.com')
  })

  it('params cannot override returnTo, connection_id or login_hint', async () => {
    const { result, onRedirect } = await ready()
    act(() =>
      result.current.login({
        returnTo: '/safe',
        params: { returnTo: 'https://evil.example', connection_id: 'x' },
        connectionId: 'real',
      }),
    )
    const url = new URL(onRedirect.mock.calls[0]![0], 'https://app.example')
    expect(url.searchParams.get('returnTo')).toBe('/safe')
    expect(url.searchParams.get('connection_id')).toBe('real')
  })

  it.each(['https://evil.example', '//evil.example', '/\\evil.example', 'javascript:alert(1)'])(
    'login() never puts an off-site returnTo (%s) in the URL',
    async (bad) => {
      const { result, onRedirect } = await ready()
      act(() => result.current.login({ returnTo: bad }))
      const url = new URL(onRedirect.mock.calls[0]![0], 'https://app.example')
      expect(url.searchParams.get('returnTo')).toBe('/current/page?tab=1#top')
    },
  )

  it('logout() navigates to /auth/logout without first clearing state', async () => {
    const { result, onRedirect } = await ready()
    act(() => result.current.logout({ returnTo: '/bye' }))
    expect(onRedirect).toHaveBeenCalledWith('/auth/logout?returnTo=%2Fbye')
    expect(onRedirect).toHaveBeenCalledTimes(1)
  })

  it('logout() defaults returnTo to / and rejects off-site targets', async () => {
    const { result, onRedirect } = await ready()
    act(() => result.current.logout({ returnTo: 'https://evil.example' }))
    expect(onRedirect).toHaveBeenCalledWith('/auth/logout?returnTo=%2F')
  })

  it('uses window.location.assign when no onRedirect is given', async () => {
    const assign = vi.fn()
    const original = window.location
    Object.defineProperty(window, 'location', {
      configurable: true,
      value: { ...original, assign, pathname: '/p', search: '', hash: '' },
    })
    try {
      const fetch = vi.fn(async () => jsonResponse(SIGNED_OUT))
      const { result } = renderHook(() => useAuth(), { wrapper: wrap({ fetch }) })
      await waitFor(() => expect(result.current.isLoading).toBe(false))
      act(() => result.current.login())
      expect(assign).toHaveBeenCalledWith('/auth/login?returnTo=%2Fp')
    } finally {
      Object.defineProperty(window, 'location', { configurable: true, value: original })
    }
  })
})

describe('hooks outside the provider', () => {
  it('useAuth() throws missing_provider', () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    try {
      renderHook(() => useAuth())
      expect.unreachable()
    } catch (e) {
      expect((e as SSOJetReactError).code).toBe('missing_provider')
    }
  })

  it('useUser() returns the user', async () => {
    const { result } = renderHook(() => useUser(), {
      wrapper: wrap({ fetch: mockFetch(jsonResponse(SIGNED_IN)) }),
    })
    await waitFor(() => expect(result.current).toEqual(USER))
  })
})

function Name() {
  const user = useUser()
  return <p data-testid="name">{user?.name}</p>
}

describe('rendering user data', () => {
  it('renders hostile claim values as text, never HTML', async () => {
    const evil = '<img src=x onerror="window.__pwned=1"><script>window.__pwned=1</script>'
    const fetch = mockFetch(
      jsonResponse({ isAuthenticated: true, user: { sub: 'u', name: evil, claims: {} } }),
    )
    render(
      <SSOJetProvider fetch={fetch}>
        <Name />
      </SSOJetProvider>,
    )
    await waitFor(() => expect(screen.getByTestId('name').textContent).toBe(evil))
    expect(document.querySelector('img')).toBeNull()
    expect((window as unknown as { __pwned?: number }).__pwned).toBeUndefined()
  })
})
