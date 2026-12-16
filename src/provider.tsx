import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react'
import { SSOJetReactError } from './errors.js'
import { fetchSession, isAbort } from './session.js'
import type { AuthContextValue, LoginOptions, LogoutOptions, SessionResponse } from './types.js'
import {
  buildUrl,
  checkLogoutMethod,
  currentPath,
  type LogoutMethod,
  normalizeBaseUrl,
  pickLogoutMethod,
  postLogout,
  safeReturnTo,
} from './url.js'

export interface SSOJetProviderProps {
  children?: ReactNode
  /**
   * Where the backend running an SSOJet adapter (e.g. `@ssojet/hono`) lives.
   * `""` (default) for the same origin, a path prefix such as `/api`, or an
   * absolute URL such as `https://api.example.com`.
   */
  baseUrl?: string
  /** Re-check the session when the window regains focus. Default `true`. */
  refetchOnWindowFocus?: boolean
  /**
   * How to send the browser to login/logout. Defaults to
   * `window.location.assign`. Override for tests or a custom navigation.
   * Not used by a `'post'` logout, which submits a form instead.
   */
  onRedirect?: (url: string) => void
  /**
   * How `logout()` and `<SignOutButton>` reach `/auth/logout`. Default
   * `'get'`, which works with every backend adapter. `'post'` is safe against
   * cross-site logout and needs a backend adapter that accepts
   * `POST /auth/logout`. The default becomes `'post'` in the next major version.
   */
  logoutMethod?: LogoutMethod
  /** The `fetch` to use. Defaults to the global `fetch`. */
  fetch?: typeof fetch
}

interface State {
  session: SessionResponse | null
  isLoading: boolean
  error: SSOJetReactError | null
}

const FOCUS_THROTTLE_MS = 5_000
/** setTimeout overflows past ~24.8 days; re-check at least daily anyway. */
const MAX_TIMER_MS = 24 * 60 * 60 * 1000

export const AuthContext = createContext<AuthContextValue | null>(null)
/** What <SignOutButton> needs to render a logout form. Not part of the public API. */
export const LogoutContext = createContext<{ base: string; method: LogoutMethod }>({
  base: '',
  method: 'get',
})

export function SSOJetProvider({
  children,
  baseUrl,
  refetchOnWindowFocus = true,
  onRedirect,
  fetch: fetchProp,
  logoutMethod,
}: SSOJetProviderProps) {
  // Validate on every render that changes it: a bad baseUrl is a programming
  // error and must fail loudly, not navigate the window somewhere unexpected.
  const base = useMemo(() => normalizeBaseUrl(baseUrl), [baseUrl])
  const method = useMemo(() => checkLogoutMethod(logoutMethod ?? 'get'), [logoutMethod])
  const logoutConfig = useMemo(() => ({ base, method }), [base, method])

  const [state, setState] = useState<State>({ session: null, isLoading: true, error: null })

  const mounted = useRef(false)
  const inflight = useRef<Promise<void> | null>(null)
  const lastCheck = useRef(0)
  const fetchRef = useRef(fetchProp)
  fetchRef.current = fetchProp
  const redirectRef = useRef(onRedirect)
  redirectRef.current = onRedirect

  const check = useCallback((): Promise<void> => {
    // One request at a time. This is also what keeps React.StrictMode, which
    // runs effects twice in development, down to a single request.
    if (inflight.current) return inflight.current
    lastCheck.current = Date.now()
    const impl = fetchRef.current ?? globalThis.fetch.bind(globalThis)
    const p = fetchSession(base, impl)
      .then((session) => {
        if (mounted.current) setState({ session, isLoading: false, error: null })
      })
      .catch((err: unknown) => {
        if (!mounted.current || isAbort(err)) return
        const error =
          err instanceof SSOJetReactError
            ? err
            : new SSOJetReactError('network_error', 'Session check failed', { cause: err })
        // Keep what we last knew (no flicker on a transient failure); only the
        // first check falls back to signed out.
        setState((prev) => ({
          session: prev.session ?? { isAuthenticated: false, user: null },
          isLoading: false,
          error,
        }))
      })
      .finally(() => {
        inflight.current = null
      })
    inflight.current = p
    return p
  }, [base])

  // First check on mount (and again if baseUrl changes).
  useEffect(() => {
    mounted.current = true
    void check()
    return () => {
      mounted.current = false
    }
  }, [check])

  // Re-check when the user comes back to the tab, or the page is restored
  // from the back/forward cache (e.g. Back after logging in elsewhere).
  useEffect(() => {
    if (!refetchOnWindowFocus || typeof window === 'undefined') return
    const maybeCheck = () => {
      if (Date.now() - lastCheck.current >= FOCUS_THROTTLE_MS) void check()
    }
    const onVisibility = () => {
      if (document.visibilityState === 'visible') maybeCheck()
    }
    const onPageShow = (e: PageTransitionEvent) => {
      if (e.persisted) void check()
    }
    window.addEventListener('focus', maybeCheck)
    document.addEventListener('visibilitychange', onVisibility)
    window.addEventListener('pageshow', onPageShow)
    return () => {
      window.removeEventListener('focus', maybeCheck)
      document.removeEventListener('visibilitychange', onVisibility)
      window.removeEventListener('pageshow', onPageShow)
    }
  }, [refetchOnWindowFocus, check])

  // Re-check when the backend says the session's tokens expire.
  const expiresAt = state.session?.isAuthenticated ? state.session.expiresAt : undefined
  useEffect(() => {
    if (expiresAt === undefined) return
    const ms = Math.min(Math.max(expiresAt * 1000 - Date.now() + 1_000, 1_000), MAX_TIMER_MS)
    const t = setTimeout(() => void check(), ms)
    return () => clearTimeout(t)
  }, [expiresAt, check])

  const navigate = useCallback((url: string) => {
    const go = redirectRef.current
    if (go) go(url)
    else window.location.assign(url)
  }, [])

  const login = useCallback(
    (options: LoginOptions = {}) => {
      navigate(
        buildUrl(base, '/auth/login', {
          ...options.params,
          ...(options.connectionId === undefined ? {} : { connection_id: options.connectionId }),
          ...(options.loginHint === undefined ? {} : { login_hint: options.loginHint }),
          returnTo: safeReturnTo(options.returnTo, currentPath()),
        }),
      )
    },
    [base, navigate],
  )

  const logout = useCallback(
    (options: LogoutOptions = {}) => {
      // State is left as it is: the navigation ends the session and leaves the
      // page. Clearing the user here first would make <ProtectedRoute> see
      // "signed out" and start a login that overrides this logout.
      const returnTo = safeReturnTo(options.returnTo, '/')
      if (pickLogoutMethod(options.method, method) === 'get') {
        navigate(buildUrl(base, '/auth/logout', { returnTo }))
      } else if (!postLogout(base, returnTo)) {
        throw new SSOJetReactError('invalid_config', 'A "post" logout() needs a browser')
      }
    },
    [base, navigate, method],
  )

  const value = useMemo<AuthContextValue>(() => {
    const session = state.session
    return {
      user: session?.isAuthenticated ? session.user : null,
      isAuthenticated: session?.isAuthenticated === true,
      isLoading: state.isLoading,
      error: state.error,
      login,
      logout,
      refresh: check,
    }
  }, [state, login, logout, check])

  return (
    <AuthContext.Provider value={value}>
      <LogoutContext.Provider value={logoutConfig}>{children}</LogoutContext.Provider>
    </AuthContext.Provider>
  )
}

/** Everything about the current session, plus `login`, `logout` and `refresh`. */
export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext)
  if (!ctx) {
    throw new SSOJetReactError('missing_provider', 'useAuth() must be used inside <SSOJetProvider>')
  }
  return ctx
}

/** The signed-in user, or null. */
export function useUser() {
  return useAuth().user
}
