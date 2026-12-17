import type { LogoutMethod } from './url.js'

/** The signed-in user, as returned by `GET /auth/session`. */
export interface SSOJetUser {
  /** Stable user identifier (the ID token's `sub`). */
  sub: string
  email?: string
  name?: string
  /** Every other claim about the user from the ID token. Never a token. */
  claims: Record<string, unknown>
}

/** Body of `GET /auth/session`. The same in every SSOJet backend adapter. */
export type SessionResponse =
  | { isAuthenticated: true; user: SSOJetUser; expiresAt?: number }
  | { isAuthenticated: false; user: null }

/** Options for `login()`. */
export interface LoginOptions {
  /** Same-origin path to land on after login, e.g. `/dashboard`. Defaults to the current page. */
  returnTo?: string
  /** Send the user straight to one customer's identity provider. */
  connectionId?: string
  /** Route by email domain to the right customer's identity provider. */
  loginHint?: string
  /** Extra query parameters for `/auth/login`. The backend decides which it forwards. */
  params?: Record<string, string>
}

/** Options for `logout()`. */
export interface LogoutOptions {
  /** Same-origin path to land on after logout. Defaults to `/`. */
  returnTo?: string
  /** Overrides the provider's `logoutMethod` for this call. */
  method?: LogoutMethod
}

/** What `useAuth()` returns. */
export interface AuthContextValue {
  user: SSOJetUser | null
  isAuthenticated: boolean
  /** True only until the first session check finishes. */
  isLoading: boolean
  /** The last session-check error, or null. */
  error: import('./errors.js').SSOJetReactError | null
  /** Navigate the browser to the backend's login route. */
  login: (options?: LoginOptions) => void
  /**
   * Send the browser to the backend's logout route: a navigation, or with
   * `logoutMethod: 'post'` a form submission.
   */
  logout: (options?: LogoutOptions) => void
  /** Ask the backend again who is signed in. */
  refresh: () => Promise<void>
}
