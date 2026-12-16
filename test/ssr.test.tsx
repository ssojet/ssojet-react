// @vitest-environment node
import { renderToString } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { SignOutButton } from '../src/components.js'
import { SSOJetReactError } from '../src/errors.js'
import { SSOJetProvider, useAuth } from '../src/provider.js'
import type { AuthContextValue } from '../src/types.js'

// React 18 writes <form method action>, React 19 <form action method>: same element.
const sameAttrOrder = (html: string) =>
  html.replace(/<form method="post" action="([^"]*)">/g, '<form action="$1" method="post">')

let auth: AuthContextValue | undefined
function Grab() {
  auth = useAuth()
  return null
}

describe('server-side rendering', () => {
  it('has no window or document', () => {
    expect(typeof window).toBe('undefined')
    expect(typeof document).toBe('undefined')
  })

  it('renders <SignOutButton> in both modes without a document', () => {
    expect(
      renderToString(
        <SSOJetProvider>
          <SignOutButton />
        </SSOJetProvider>,
      ),
    ).toBe('<button type="button">Log out</button>')
    expect(
      sameAttrOrder(
        renderToString(
          <SSOJetProvider logoutMethod="post">
            <SignOutButton returnTo="/bye" />
          </SSOJetProvider>,
        ),
      ),
    ).toBe(
      '<form action="/auth/logout" method="post"><input type="hidden" name="returnTo" value="/bye"/><button type="submit">Log out</button></form>',
    )
  })

  it("a 'post' logout() refuses without a document, and does not navigate instead", () => {
    const onRedirect = vi.fn()
    renderToString(
      <SSOJetProvider logoutMethod="post" onRedirect={onRedirect}>
        <Grab />
      </SSOJetProvider>,
    )
    expect(() => auth?.logout()).toThrow(SSOJetReactError)
    expect(() => auth?.logout({ method: 'post' })).toThrow(/needs a browser/)
    expect(onRedirect).not.toHaveBeenCalled()
  })
})
