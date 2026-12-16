import { act, fireEvent, render, renderHook, screen, waitFor } from '@testing-library/react'
import type { ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { SignOutButton } from '../src/components.js'
import { SSOJetReactError } from '../src/errors.js'
import { SSOJetProvider, type SSOJetProviderProps, useAuth } from '../src/provider.js'
import { jsonResponse, SIGNED_IN } from './helpers.js'

type Props = Omit<SSOJetProviderProps, 'children'>

let submit: ReturnType<typeof vi.spyOn>
beforeEach(() => {
  // jsdom does not navigate; record the submission instead.
  submit = vi.spyOn(HTMLFormElement.prototype, 'submit').mockImplementation(() => {})
})
afterEach(() => {
  for (const f of Array.from(document.querySelectorAll('body > form'))) f.remove()
})

async function ready(props: Props = {}) {
  const onRedirect = vi.fn()
  const fetch = vi.fn(async () => jsonResponse(SIGNED_IN))
  const { result } = renderHook(() => useAuth(), {
    wrapper: ({ children }: { children: ReactNode }) => (
      <SSOJetProvider fetch={fetch} onRedirect={onRedirect} {...props}>
        {children}
      </SSOJetProvider>
    ),
  })
  await waitFor(() => expect(result.current.isLoading).toBe(false))
  return { result, onRedirect }
}

/** The one submitted form, as plain data. */
function submitted() {
  expect(submit).toHaveBeenCalledTimes(1)
  const form = submit.mock.contexts[0] as HTMLFormElement
  expect(form.isConnected).toBe(true)
  return {
    method: form.getAttribute('method'),
    action: form.getAttribute('action'),
    target: form.getAttribute('target'),
    hidden: form.hidden,
    fields: Array.from(form.elements).map((e) => {
      const i = e as HTMLInputElement
      return [i.type, i.name, i.value]
    }),
  }
}

// React 18 writes <form method action>, React 19 <form action method>: same element.
function sameAttrOrder(html: string) {
  return html.replace(/<form method="post" action="([^"]*)">/g, '<form action="$1" method="post">')
}

function markup(ui: ReactNode, props: Props = {}) {
  return sameAttrOrder(renderToStaticMarkup(<SSOJetProvider {...props}>{ui}</SSOJetProvider>))
}

describe('backward compatibility: the default is the GET logout of earlier releases', () => {
  it('logout() navigates with window.location.assign to the exact same URLs', async () => {
    const assign = vi.fn()
    const original = window.location
    Object.defineProperty(window, 'location', {
      configurable: true,
      value: { ...original, assign, pathname: '/p', search: '', hash: '' },
    })
    try {
      const fetch = vi.fn(async () => jsonResponse(SIGNED_IN))
      const { result } = renderHook(() => useAuth(), {
        wrapper: ({ children }: { children: ReactNode }) => (
          <SSOJetProvider fetch={fetch} baseUrl="https://api.example.com/v1">
            {children}
          </SSOJetProvider>
        ),
      })
      await waitFor(() => expect(result.current.isLoading).toBe(false))
      act(() => result.current.logout())
      act(() => result.current.logout({ returnTo: '/bye?x=1#h' }))
      act(() => result.current.logout({ returnTo: 'https://evil.example' }))
      expect(assign.mock.calls).toEqual([
        ['https://api.example.com/v1/auth/logout?returnTo=%2F'],
        ['https://api.example.com/v1/auth/logout?returnTo=%2Fbye%3Fx%3D1%23h'],
        ['https://api.example.com/v1/auth/logout?returnTo=%2F'],
      ])
      expect(submit).not.toHaveBeenCalled()
      expect(document.querySelectorAll('form')).toHaveLength(0)
    } finally {
      Object.defineProperty(window, 'location', { configurable: true, value: original })
    }
  })

  it('<SignOutButton> renders the same HTML as before', () => {
    expect(markup(<SignOutButton />)).toBe('<button type="button">Log out</button>')
    expect(
      markup(
        <SignOutButton returnTo="/bye" className="btn" disabled aria-label="Sign out">
          <span>Bye</span>
        </SignOutButton>,
        { baseUrl: '/api' },
      ),
    ).toBe(
      '<button type="button" class="btn" disabled="" aria-label="Sign out"><span>Bye</span></button>',
    )
    expect(markup(<SignOutButton />, { logoutMethod: 'get' })).toBe(
      '<button type="button">Log out</button>',
    )
  })

  it('<SignOutButton> click navigates to the same URL as before', async () => {
    const onRedirect = vi.fn()
    render(
      <SSOJetProvider fetch={async () => jsonResponse(SIGNED_IN)} onRedirect={onRedirect}>
        <SignOutButton returnTo="/bye" />
      </SSOJetProvider>,
    )
    fireEvent.click(screen.getByRole('button', { name: 'Log out' }))
    expect(onRedirect.mock.calls).toEqual([['/auth/logout?returnTo=%2Fbye']])
    expect(submit).not.toHaveBeenCalled()
  })
})

describe("logoutMethod: 'post'", () => {
  it('logout() submits one hidden POST form to /auth/logout with returnTo', async () => {
    const { result, onRedirect } = await ready({
      baseUrl: 'https://api.example.com',
      logoutMethod: 'post',
    })
    act(() => result.current.logout({ returnTo: '/bye?x=1' }))
    expect(submitted()).toEqual({
      method: 'post',
      action: 'https://api.example.com/auth/logout',
      target: '_self',
      hidden: true,
      fields: [['hidden', 'returnTo', '/bye?x=1']],
    })
    expect(onRedirect).not.toHaveBeenCalled()
    // State is left as it is, as for the GET.
    expect(result.current.isAuthenticated).toBe(true)
  })

  it('defaults returnTo to / and refuses an off-site one, like the GET', async () => {
    const { result } = await ready({ logoutMethod: 'post' })
    act(() => result.current.logout({ returnTo: '//evil.example' }))
    expect(submitted().fields).toEqual([['hidden', 'returnTo', '/']])
  })

  it('<SignOutButton> renders a real form with a submit button', () => {
    expect(
      markup(<SignOutButton returnTo="/bye" className="btn" />, {
        baseUrl: '/api',
        logoutMethod: 'post',
      }),
    ).toBe(
      '<form action="/api/auth/logout" method="post">' +
        '<input type="hidden" name="returnTo" value="/bye"/>' +
        '<button class="btn" type="submit">Log out</button></form>',
    )
    expect(
      markup(<SignOutButton returnTo="https://evil.example" />, { logoutMethod: 'post' }),
    ).toBe(
      '<form action="/auth/logout" method="post">' +
        '<input type="hidden" name="returnTo" value="/"/>' +
        '<button type="submit">Log out</button></form>',
    )
  })
})

describe('per-call method', () => {
  it("logout({ method: 'post' }) overrides a 'get' provider", async () => {
    const { result, onRedirect } = await ready()
    act(() => result.current.logout({ method: 'post', returnTo: '/x' }))
    expect(submitted().fields).toEqual([['hidden', 'returnTo', '/x']])
    expect(onRedirect).not.toHaveBeenCalled()
  })

  it("logout({ method: 'get' }) overrides a 'post' provider", async () => {
    const { result, onRedirect } = await ready({ logoutMethod: 'post' })
    act(() => result.current.logout({ method: 'get' }))
    expect(onRedirect).toHaveBeenCalledWith('/auth/logout?returnTo=%2F')
    expect(submit).not.toHaveBeenCalled()
  })

  it('<SignOutButton method> overrides the provider either way', async () => {
    expect(markup(<SignOutButton method="post" />)).toContain('method="post"')
    expect(markup(<SignOutButton method="get" />, { logoutMethod: 'post' })).toBe(
      '<button type="button">Log out</button>',
    )
    const onRedirect = vi.fn()
    render(
      <SSOJetProvider
        fetch={async () => jsonResponse(SIGNED_IN)}
        onRedirect={onRedirect}
        logoutMethod="post"
      >
        <SignOutButton method="get" />
      </SSOJetProvider>,
    )
    fireEvent.click(screen.getByRole('button', { name: 'Log out' }))
    expect(onRedirect).toHaveBeenCalledWith('/auth/logout?returnTo=%2F')
    expect(submit).not.toHaveBeenCalled()
  })
})

describe('an invalid logoutMethod prop fails loudly', () => {
  it('as a provider prop', () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    expect(() => markup(null, { logoutMethod: 'POST' as never })).toThrow(SSOJetReactError)
  })
})

describe('backward compatibility: unknown per-call methods are ignored, as before', () => {
  it('logout({ method }) with another value navigates like a plain logout()', async () => {
    const { result, onRedirect } = await ready()
    for (const method of ['POST', 'delete', '', null, 1]) {
      act(() => result.current.logout({ method: method as never, returnTo: '/bye' }))
    }
    expect(onRedirect.mock.calls).toEqual(Array(5).fill(['/auth/logout?returnTo=%2Fbye']))
    expect(submit).not.toHaveBeenCalled()
  })

  it('<SignOutButton method> with another value is still a <button> attribute', () => {
    for (const method of ['POST', 'dialog']) {
      expect(markup(<SignOutButton {...({ method } as object)} className="btn" />)).toBe(
        `<button type="button" method="${method}" class="btn">Log out</button>`,
      )
    }
  })

  it('and its click navigates like a plain logout()', () => {
    const onRedirect = vi.fn()
    render(
      <SSOJetProvider fetch={async () => jsonResponse(SIGNED_IN)} onRedirect={onRedirect}>
        <SignOutButton {...({ method: 'POST' } as object)} returnTo="/bye" />
      </SSOJetProvider>,
    )
    fireEvent.click(screen.getByRole('button', { name: 'Log out' }))
    expect(onRedirect.mock.calls).toEqual([['/auth/logout?returnTo=%2Fbye']])
    expect(submit).not.toHaveBeenCalled()
  })
})

describe('unknown per-call methods with a post provider', () => {
  it('fall back to post', async () => {
    const { result } = await ready({ logoutMethod: 'post' })
    act(() => result.current.logout({ method: 'GET' as never }))
    expect(submit).toHaveBeenCalledTimes(1)
    expect(
      markup(<SignOutButton {...({ method: 'x' } as object)} />, { logoutMethod: 'post' }),
    ).toBe(
      '<form action="/auth/logout" method="post"><input type="hidden" name="returnTo" value="/"/><button method="x" type="submit">Log out</button></form>',
    )
  })
})
