import {
  type ButtonHTMLAttributes,
  type ReactNode,
  useContext,
  useEffect,
  useRef,
  useState,
} from 'react'
import { LogoutContext, useAuth } from './provider.js'
import type { LoginOptions, LogoutOptions } from './types.js'
import { isLogoutMethod, safeReturnTo } from './url.js'

/** Renders its children only once the user is known to be signed in. */
export function SignedIn({ children }: { children?: ReactNode }) {
  const { isLoading, isAuthenticated } = useAuth()
  return !isLoading && isAuthenticated ? children : null
}

/** Renders its children only once the user is known to be signed out. */
export function SignedOut({ children }: { children?: ReactNode }) {
  const { isLoading, isAuthenticated } = useAuth()
  return !isLoading && !isAuthenticated ? children : null
}

type ButtonProps = Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'onClick' | 'type'>

export interface SignInButtonProps extends ButtonProps, Omit<LoginOptions, 'params'> {
  params?: Record<string, string>
}

/** A `<button>` that starts login. Children default to "Log in". */
export function SignInButton({
  returnTo,
  connectionId,
  loginHint,
  params,
  children,
  ...rest
}: SignInButtonProps) {
  const { login } = useAuth()
  return (
    <button
      type="button"
      {...rest}
      onClick={() =>
        login({
          ...(returnTo !== undefined ? { returnTo } : {}),
          ...(connectionId !== undefined ? { connectionId } : {}),
          ...(loginHint !== undefined ? { loginHint } : {}),
          ...(params !== undefined ? { params } : {}),
        })
      }
    >
      {children ?? 'Log in'}
    </button>
  )
}

export interface SignOutButtonProps extends ButtonProps, LogoutOptions {}

/**
 * A `<button>` that logs out. Children default to "Log out".
 *
 * With `method="post"` (or the provider's `logoutMethod="post"`) it is a
 * submit button inside a `<form method="post">`, so it works before the
 * page's JavaScript has loaded.
 */
export function SignOutButton({ returnTo, children, ...props }: SignOutButtonProps) {
  const { logout } = useAuth()
  const config = useContext(LogoutContext)
  // Earlier releases passed `method` through to the <button> like any other
  // attribute. Only 'get' and 'post' are taken; anything else still goes through.
  const { method, ...withoutMethod } = props
  const picked = isLogoutMethod(method) ? method : undefined
  const rest = picked === undefined ? props : withoutMethod
  if ((picked ?? config.method) === 'post') {
    return (
      <form method="post" action={`${config.base}/auth/logout`}>
        <input type="hidden" name="returnTo" value={safeReturnTo(returnTo, '/')} />
        <button {...rest} type="submit">
          {children ?? 'Log out'}
        </button>
      </form>
    )
  }
  return (
    <button
      type="button"
      {...rest}
      onClick={() =>
        logout({
          ...(returnTo !== undefined ? { returnTo } : {}),
          ...(picked !== undefined ? { method: picked } : {}),
        })
      }
    >
      {children ?? 'Log out'}
    </button>
  )
}

/** sessionStorage key: when ProtectedRoute last sent the browser to login. */
export const AUTO_LOGIN_KEY = 'ssojet:auto-login-at'
/** A second automatic redirect within this window means login is not sticking. */
const LOOP_WINDOW_MS = 30_000

export interface ProtectedRouteProps {
  children?: ReactNode
  /** Shown while the session is checked and while redirecting to login. */
  fallback?: ReactNode
  /**
   * Shown when the user is signed out and no redirect happens: when
   * `redirectToLogin` is false, after a failed session check, or when login
   * is not sticking (the session cookie is refused). Defaults to `fallback`.
   */
  unauthenticated?: ReactNode
  /** Send a signed-out user to login automatically. Default `true`. */
  redirectToLogin?: boolean
  /** Passed to `login()` on the automatic redirect. `returnTo` defaults to this page. */
  loginOptions?: LoginOptions
}

/**
 * Renders its children only for a signed-in user. A signed-out user is sent
 * to login once, then returned here.
 *
 * It never redirects after a failed session check (that would turn an outage
 * into a redirect loop), and never twice within 30 seconds (a session cookie
 * the browser refuses would otherwise loop forever).
 */
export function ProtectedRoute({
  children,
  fallback = null,
  unauthenticated,
  redirectToLogin = true,
  loginOptions,
}: ProtectedRouteProps) {
  const { isLoading, isAuthenticated, error, login } = useAuth()
  const redirected = useRef(false)
  const [loop, setLoop] = useState(false)
  const shouldRedirect = !isLoading && !isAuthenticated && !error && redirectToLogin

  useEffect(() => {
    if (isAuthenticated) {
      safeStorage()?.removeItem(AUTO_LOGIN_KEY)
      return
    }
    if (!shouldRedirect || redirected.current) return
    const storage = safeStorage()
    const last = Number(storage?.getItem(AUTO_LOGIN_KEY) ?? 0)
    if (last && Date.now() - last < LOOP_WINDOW_MS) {
      setLoop(true)
      return
    }
    redirected.current = true
    storage?.setItem(AUTO_LOGIN_KEY, String(Date.now()))
    login(loginOptions)
  }, [isAuthenticated, shouldRedirect, login, loginOptions])

  if (isLoading) return <>{fallback}</>
  if (isAuthenticated) return <>{children}</>
  if (loop || error || !redirectToLogin) return <>{unauthenticated ?? fallback}</>
  return <>{fallback}</>
}

function safeStorage(): Storage | null {
  try {
    return typeof window !== 'undefined' ? window.sessionStorage : null
  } catch {
    // Storage can throw (privacy modes, sandboxed iframes). The guard then
    // falls back to the per-mount ref, which still stops a render loop.
    return null
  }
}
