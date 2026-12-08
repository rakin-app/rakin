import { createMemoryHistory } from '@tanstack/react-router'
import { cleanup, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createQueryClient } from './api/queryClient'
import { App } from './App'
import { STATUS_URL } from './config'
import { es } from './i18n/es'
import { createAppRouter } from './router'
import { asRole } from './test/access'

// An owner, who sees every tab; anything else the screens ask for is not found.
beforeEach(() => {
  vi.stubGlobal(
    'fetch',
    vi.fn<typeof fetch>(async (input) => {
      const owner = new URL(String(input), 'http://localhost').pathname === '/api/me/role'
      const me = { ...asRole('owner'), person_id: 'me', name: 'Martín', email: null, gym_name: 'Academia Sur' }
      return new Response(JSON.stringify(owner ? me : { detail: 'Not Found' }), {
        status: owner ? 200 : 404,
        headers: { 'Content-Type': 'application/json' },
      })
    }),
  )
})

afterEach(() => {
  vi.unstubAllGlobals()
  localStorage.clear()
})

type Answer = { status: number; body?: unknown }

// Every call answered by `answer`, by path; the calls made are returned.
function stubApi(answer: (path: string, init?: RequestInit) => Answer) {
  const calls: { path: string; method: string }[] = []
  vi.stubGlobal(
    'fetch',
    vi.fn<typeof fetch>(async (input, init) => {
      const path = new URL(String(input), 'http://localhost').pathname
      calls.push({ path, method: init?.method ?? 'GET' })
      const { status, body } = answer(path, init)
      return new Response(status === 204 ? null : JSON.stringify(body ?? {}), {
        status,
        headers: { 'Content-Type': 'application/json' },
      })
    }),
  )
  return calls
}

const signedOut = () => stubApi(() => ({ status: 401, body: { detail: 'Not authenticated' } }))

function renderAt(path: string) {
  const queryClient = createQueryClient()
  const router = createAppRouter({ queryClient }, createMemoryHistory({ initialEntries: [path] }))
  render(<App queryClient={queryClient} router={router} />)
  return router
}

describe('/admin route tree', () => {
  it('renders the bottom nav with Hoy, Alumnos, Clases, Pagos, Ajustes in order', async () => {
    renderAt('/admin')

    const nav = await screen.findByRole('navigation', { name: es.nav.label })
    // Pagos and Ajustes join once the role is known to reach them.
    await within(nav).findByRole('link', { name: es.nav.settings })
    const links = within(nav).getAllByRole('link')
    // Finanzas and Gastos are tabs of Pagos (#531); the sidebar's "Estado del servicio"
    // (#519) a phone's bar leaves out.
    expect(links.map((link) => link.textContent)).toEqual([
      'Hoy',
      'Alumnos',
      'Clases',
      'Pagos',
      'Ajustes',
      'Estado del servicio',
    ])
    expect(links.map((link) => link.getAttribute('href'))).toEqual([
      '/admin',
      '/admin/alumnos',
      '/admin/clases',
      '/admin/pagos',
      '/admin/ajustes',
      STATUS_URL,
    ])
  })

  it.each([
    // "Hoy, lun 9 nov": today's date follows.
    ['/admin', es.nav.today, new RegExp(`^${es.admin.today.title},`)],
    ['/admin/alumnos', es.nav.students, es.admin.students.title],
    ['/admin/clases', es.nav.classes, es.admin.classes.title],
    ['/admin/pagos', es.nav.payments, es.admin.payments.title],
    // Finanzas and Gastos are the money section's tabs, under Pagos (#531).
    ['/admin/finanzas', es.nav.payments, es.admin.finances.title],
    ['/admin/finanzas/gastos', es.nav.payments, es.admin.expenses.title],
    // A phone's section page is titled by its section.
    ['/admin/ajustes/planes', es.nav.settings, es.admin.settings.sections.plans],
  ])('%s marks %s as the current page', async (path, navLabel, title) => {
    renderAt(path)

    expect(await screen.findByRole('heading', { level: 1, name: title })).toBeInTheDocument()
    const nav = screen.getByRole('navigation', { name: es.nav.label })
    await within(nav).findByRole('link', { name: es.nav.payments })
    const current = within(nav)
      .getAllByRole('link')
      .filter((link) => link.getAttribute('aria-current') === 'page')
    expect(current.map((link) => link.textContent)).toEqual([navLabel])
  })

  it('names the gym in the sidebar, on Hoy and in each tab title', async () => {
    const router = renderAt('/admin')

    const nav = await screen.findByRole('navigation', { name: es.nav.label })
    expect(await within(nav).findByText('Academia Sur')).toBeInTheDocument()
    const main = screen.getByRole('main')
    expect(await within(main).findByText('Academia Sur')).toBeInTheDocument()
    await waitFor(() => expect(document.title).toBe(`${es.admin.today.title} · Academia Sur`))

    await router.navigate({ to: '/admin/alumnos' })
    await waitFor(() => expect(document.title).toBe(`${es.admin.students.title} · Academia Sur`))
  })

  it('navigates between sections from the nav', async () => {
    const router = renderAt('/admin')
    const nav = await screen.findByRole('navigation', { name: es.nav.label })

    await userEvent.click(await within(nav).findByRole('link', { name: es.nav.payments }))

    expect(await screen.findByRole('heading', { level: 1, name: es.admin.payments.title })).toBeInTheDocument()
    expect(router.state.location.pathname).toBe('/admin/pagos')
  })
})

describe('/me route tree', () => {
  it('renders the student shell without the admin nav', async () => {
    renderAt('/me')

    expect(await screen.findByRole('heading', { level: 1, name: es.me.home.title })).toBeInTheDocument()
    expect(screen.queryByRole('navigation')).not.toBeInTheDocument()
  })
})

describe('signing in', () => {
  it('sends a signed-out visitor from / to the sign-in page, not the empty shell', async () => {
    signedOut()
    const router = renderAt('/')

    expect(await screen.findByRole('heading', { level: 1, name: es.signIn.title })).toBeInTheDocument()
    expect(router.state.location.pathname).toBe('/ingresar')
    expect(router.state.location.search).toEqual({})
    expect(screen.queryByRole('navigation')).not.toBeInTheDocument()
  })

  it.each(['/admin/pagos', '/admin/alumnos?q=ana', '/me'])(
    'sends a signed-out visitor from %s to sign in, keeping the page',
    async (path) => {
      signedOut()
      const router = renderAt(path)

      expect(await screen.findByRole('heading', { level: 1, name: es.signIn.title })).toBeInTheDocument()
      expect(router.state.location.pathname).toBe('/ingresar')
      expect(router.state.location.search).toEqual({ redirect: path })
    },
  )

  it('lands a staff member in /admin with the full nav, and a member on /me', async () => {
    stubApi((path) => (path === '/api/me/role' ? { status: 200, body: asRole('owner') } : { status: 404 }))
    const router = renderAt('/')
    const nav = await screen.findByRole('navigation', { name: es.nav.label })
    expect(within(nav).getAllByRole('link').map((link) => link.textContent)).toEqual([
      'Hoy',
      'Alumnos',
      'Clases',
      'Pagos',
      'Ajustes',
      'Estado del servicio',
    ])
    expect(router.state.location.pathname).toBe('/admin')
  })

  it('lands a member on /me', async () => {
    stubApi((path) => (path === '/api/me/role' ? { status: 200, body: asRole(null) } : { status: 404 }))
    const router = renderAt('/')

    expect(await screen.findByRole('heading', { level: 1, name: es.me.home.title })).toBeInTheDocument()
    expect(router.state.location.pathname).toBe('/me')
  })

  it('returns them to the page they had asked for, once', async () => {
    localStorage.setItem('rakin.returnTo', '/admin/pagos')
    stubApi((path) => (path === '/api/me/role' ? { status: 200, body: asRole('owner') } : { status: 404 }))
    const router = renderAt('/')

    expect(await screen.findByRole('heading', { level: 1, name: es.admin.payments.title })).toBeInTheDocument()
    expect(router.state.location.pathname).toBe('/admin/pagos')
    expect(localStorage.getItem('rakin.returnTo')).toBeNull()
  })

  it('lands a member on /me although they had asked for an admin page', async () => {
    localStorage.setItem('rakin.returnTo', '/admin/pagos')
    stubApi((path) => (path === '/api/me/role' ? { status: 200, body: asRole(null) } : { status: 404 }))
    const router = renderAt('/')

    expect(await screen.findByRole('heading', { level: 1, name: es.me.home.title })).toBeInTheDocument()
    expect(router.state.location.pathname).toBe('/me')
  })

  it('sends them to sign in when the session ends mid-use', async () => {
    let live = true
    stubApi((path) => {
      if (!live) return { status: 401 }
      return path === '/api/me/role' ? { status: 200, body: asRole('owner') } : { status: 404 }
    })
    const router = renderAt('/admin')
    const nav = await screen.findByRole('navigation', { name: es.nav.label })
    // Hoy done asking: what ends the session is the next page's request, not Hoy's.
    await screen.findByRole('group', { name: es.admin.today.countersLabel })

    live = false
    await userEvent.click(within(nav).getByRole('link', { name: es.nav.students }))

    expect(await screen.findByRole('heading', { level: 1, name: es.signIn.title })).toBeInTheDocument()
    expect(router.state.location.pathname).toBe('/ingresar')
    expect(router.state.location.search).toEqual({ redirect: '/admin/alumnos', expired: true })
    expect(screen.getByText(es.signIn.expired)).toBeInTheDocument()
  })

  it('says the session expired when a page is opened after it did (#212)', async () => {
    stubApi((path) => (path === '/api/me/role' ? { status: 200, body: asRole(null) } : { status: 404 }))
    renderAt('/me')
    await screen.findByRole('heading', { level: 1, name: es.me.home.title })
    cleanup()

    signedOut()
    const router = renderAt('/me')

    expect(await screen.findByRole('heading', { level: 1, name: es.signIn.title })).toBeInTheDocument()
    expect(router.state.location.search).toEqual({ redirect: '/me', expired: true })
    expect(screen.getByText(es.signIn.expired)).toBeInTheDocument()
  })

  it('does not say a session expired to someone who signed out, or never signed in', async () => {
    stubApi((path) =>
      path === '/api/me/role' ? { status: 200, body: asRole(null) } : path === '/api/auth/logout' ? { status: 204 } : { status: 404 },
    )
    renderAt('/me')
    await userEvent.click(await screen.findByRole('button', { name: es.signOut.label }))
    await screen.findByRole('heading', { level: 1, name: es.signIn.title })
    cleanup()

    signedOut()
    const router = renderAt('/me')

    expect(await screen.findByRole('heading', { level: 1, name: es.signIn.title })).toBeInTheDocument()
    expect(router.state.location.search).toEqual({ redirect: '/me' })
    expect(screen.queryByText(es.signIn.expired)).not.toBeInTheDocument()
  })
})

describe('staff who also train (#214)', () => {
  const signedInAs = (role: string | null, studentPage: boolean) =>
    stubApi((path) =>
      path === '/api/me/role'
        ? { status: 200, body: { ...asRole(role), person_id: 'me', name: 'Felipe', email: null, gym_name: 'Academia Sur', student_page: studentPage } }
        : { status: 404 },
    )

  it('lands them on /me when that is the page they asked for', async () => {
    localStorage.setItem('rakin.returnTo', '/me')
    signedInAs('coach', true)
    const router = renderAt('/')

    expect(await screen.findByRole('heading', { level: 1, name: es.me.home.title })).toBeInTheDocument()
    expect(router.state.location.pathname).toBe('/me')
  })

  it('gives staff with a membership a "Mi página" link in the nav, and the student page a way back', async () => {
    signedInAs('coach', true)
    const router = renderAt('/admin')
    const nav = await screen.findByRole('navigation', { name: es.nav.label })

    await userEvent.click(await within(nav).findByRole('link', { name: es.nav.myPage }))
    expect(await screen.findByRole('heading', { level: 1, name: es.me.home.title })).toBeInTheDocument()
    expect(router.state.location.pathname).toBe('/me')

    await userEvent.click(screen.getByRole('link', { name: es.me.toAdmin }))
    expect(await screen.findByRole('navigation', { name: es.nav.label })).toBeInTheDocument()
    expect(router.state.location.pathname).toBe('/admin')
  })

  it("keeps a coach's sign-out off the phone's bar, in the top bar's account menu (#358)", async () => {
    const calls = stubApi((path) => {
      if (path === '/api/auth/logout') return { status: 204 }
      return path === '/api/me/role'
        ? { status: 200, body: { ...asRole('coach'), person_id: 'me', name: 'Felipe', email: null, gym_name: 'Academia Sur', student_page: true } }
        : { status: 404 }
    })
    const router = renderAt('/admin')
    const nav = await screen.findByRole('navigation', { name: es.nav.label })
    await within(nav).findByRole('link', { name: es.nav.myPage })

    // "Mi página" is a tab of a coach's bar; "Cerrar sesión" is the sidebar's alone.
    expect(within(nav).getByRole('link', { name: es.nav.myPage }).closest('li')).toHaveClass('admin-nav__end--bar')
    expect(within(nav).getByRole('button', { name: es.signOut.label }).closest('li')).not.toHaveClass('admin-nav__end--bar')

    const account = screen.getByRole('button', { name: es.nav.account })
    expect(account).toHaveAttribute('aria-expanded', 'false')
    await userEvent.click(account)
    expect(account).toHaveAttribute('aria-expanded', 'true')
    const menu = document.getElementById(account.getAttribute('aria-controls')!)!
    expect(menu).toHaveTextContent('Felipe')
    await userEvent.click(within(menu).getByRole('button', { name: es.signOut.label }))

    expect(await screen.findByRole('heading', { level: 1, name: es.signIn.title })).toBeInTheDocument()
    expect(router.state.location.pathname).toBe('/ingresar')
    expect(calls).toContainEqual({ path: '/api/auth/logout', method: 'POST' })
  })

  it('gives an owner no account menu: theirs is Ajustes › Cuenta', async () => {
    signedInAs('owner', false)
    renderAt('/admin')
    const nav = await screen.findByRole('navigation', { name: es.nav.label })
    await within(nav).findByRole('link', { name: es.nav.settings })

    expect(screen.queryByRole('button', { name: es.nav.account })).not.toBeInTheDocument()
  })

  it('shows no "Mi página" to staff without a membership', async () => {
    signedInAs('owner', false)
    renderAt('/admin')
    const nav = await screen.findByRole('navigation', { name: es.nav.label })
    await within(nav).findByRole('link', { name: es.nav.settings })

    expect(within(nav).queryByRole('link', { name: es.nav.myPage })).not.toBeInTheDocument()
  })

  it.each(['owner', 'admin', 'coach'])('gives a %s "Estado del servicio" in the sidebar, in a new tab (#519)', async (role) => {
    signedInAs(role, false)
    renderAt('/admin')
    const nav = await screen.findByRole('navigation', { name: es.nav.label })

    const status = await within(nav).findByRole('link', { name: es.nav.status })
    expect(status).toHaveAttribute('href', STATUS_URL)
    expect(status).toHaveAttribute('target', '_blank')
    expect(status).toHaveAttribute('rel', expect.stringContaining('noopener'))
    // The sidebar's alone, as Cerrar sesión is: on a phone it is in Cuenta or the account menu.
    expect(status.closest('li')).toHaveClass('admin-nav__end')
    expect(status.closest('li')).not.toHaveClass('admin-nav__end--bar')
  })

  it("puts \"Estado del servicio\" in a coach's account menu, the phone's way to it (#519)", async () => {
    signedInAs('coach', false)
    renderAt('/admin')
    const account = await screen.findByRole('button', { name: es.nav.account })
    await userEvent.click(account)
    const menu = document.getElementById(account.getAttribute('aria-controls')!)!

    const status = within(menu).getByRole('link', { name: es.nav.status })
    expect(status).toHaveAttribute('href', STATUS_URL)
    expect(status).toHaveAttribute('target', '_blank')
  })

  it('takes a coach who holds a role members see to Cuenta\'s "Tus cargos", from the sidebar and the phone\'s menu (#312)', async () => {
    stubApi((path) => {
      if (path === '/api/me/role') {
        return { status: 200, body: { ...asRole('coach'), person_id: 'me', name: 'Felipe', email: null, gym_name: 'Academia Sur', student_page: false } }
      }
      if (path === '/api/me/appointments') {
        const coach = { id: 'st-1', title_name: 'Coach', public: true, starts_on: '2026-03-01', ends_on: null, public_contact: null }
        return { status: 200, body: { appointments: [coach], has_email: false, has_phone: true } }
      }
      return { status: 404 }
    })
    const router = renderAt('/admin')
    const nav = await screen.findByRole('navigation', { name: es.nav.label })
    expect(await within(nav).findByRole('link', { name: es.nav.myRoles })).toHaveAttribute('href', '/admin/ajustes/cuenta')

    const account = screen.getByRole('button', { name: es.nav.account })
    await userEvent.click(account)
    const menu = document.getElementById(account.getAttribute('aria-controls')!)!
    await userEvent.click(within(menu).getByRole('link', { name: es.nav.myRoles }))

    expect(router.state.location.pathname).toBe('/admin/ajustes/cuenta')
    // Their own section, with no way to the gym's others.
    const roles = await screen.findByRole('region', { name: es.admin.settings.account.appointments.title })
    expect(within(roles).getByRole('group', { name: es.admin.settings.account.appointments.contact('Coach') })).toBeInTheDocument()
    expect(screen.queryByText(es.admin.settings.adminsOnly)).not.toBeInTheDocument()
    expect(screen.queryByRole('link', { name: es.admin.settings.backLabel })).not.toBeInTheDocument()
  })

  it('gives a coach who holds no public role no "Tus cargos"', async () => {
    signedInAs('coach', false)
    renderAt('/admin')
    const nav = await screen.findByRole('navigation', { name: es.nav.label })
    await within(nav).findByRole('link', { name: es.nav.status })

    expect(within(nav).queryByRole('link', { name: es.nav.myRoles })).not.toBeInTheDocument()
  })

  it('shows a member no "Estado del servicio" (#519)', async () => {
    signedInAs(null, true)
    renderAt('/me')

    expect(await screen.findByRole('heading', { level: 1, name: es.me.home.title })).toBeInTheDocument()
    expect(screen.queryByRole('link', { name: es.nav.status })).not.toBeInTheDocument()
  })

  it('shows a member no way into the panel', async () => {
    signedInAs(null, true)
    renderAt('/me')

    expect(await screen.findByRole('heading', { level: 1, name: es.me.home.title })).toBeInTheDocument()
    expect(screen.queryByRole('link', { name: es.me.toAdmin })).not.toBeInTheDocument()
  })
})

describe('someone on no team at /admin (#418)', () => {
  const signedInAs = (role: string | null, studentPage: boolean) =>
    stubApi((path) =>
      path === '/api/me/role'
        ? { status: 200, body: { ...asRole(role), person_id: 'me', name: 'Ana', email: null, gym_name: 'Academia Sur', student_page: studentPage } }
        : { status: 404 },
    )

  it.each(['/admin', '/admin/alumnos', '/admin/x'])('lands a student who opens %s on /me, with no staff shell', async (path) => {
    signedInAs(null, true)
    const router = renderAt(path)

    expect(await screen.findByRole('heading', { level: 1, name: es.me.home.title })).toBeInTheDocument()
    expect(router.state.location.pathname).toBe('/me')
    expect(screen.queryByRole('navigation', { name: es.nav.label })).not.toBeInTheDocument()
  })

  it('sends someone with no student page either to sign in, saying why and keeping the page', async () => {
    signedInAs(null, false)
    const router = renderAt('/admin/alumnos')

    expect(await screen.findByRole('heading', { level: 1, name: es.signIn.title })).toBeInTheDocument()
    expect(router.state.location.pathname).toBe('/ingresar')
    expect(router.state.location.search).toEqual({ redirect: '/admin/alumnos', noPanel: true })
    expect(screen.getByText(es.signIn.noPanel)).toBeInTheDocument()
    expect(screen.queryByText(es.signIn.expired)).not.toBeInTheDocument()
  })

  it.each(['owner', 'coach'])('leaves a %s who also trains in /admin', async (role) => {
    signedInAs(role, true)
    const router = renderAt('/admin/alumnos')

    expect(await screen.findByRole('heading', { level: 1, name: es.admin.students.title })).toBeInTheDocument()
    expect(router.state.location.pathname).toBe('/admin/alumnos')
  })
})

describe('one trip to sign in', () => {
  // The handler's navigations to /ingresar, counted on `router.navigate`; `hold` keeps
  // the router where it is, as if the first navigation had not landed yet.
  function navigationsToSignIn(router: ReturnType<typeof renderAt>, { hold = false } = {}) {
    const navigate = router.navigate.bind(router)
    const spy = vi.spyOn(router, 'navigate').mockImplementation((options) =>
      hold && options.to === '/ingresar' ? Promise.resolve() : navigate(options),
    )
    return () => spy.mock.calls.filter(([options]) => options.to === '/ingresar').length
  }

  it('navigates once and clears once for a burst of 401s, before the first navigation lands', async () => {
    let live = true
    const calls = stubApi((path) => {
      if (!live) return { status: 401 }
      return path === '/api/me/role' ? { status: 200, body: asRole('owner') } : { status: 404 }
    })
    const router = renderAt('/admin')
    const { queryClient } = router.options.context
    const nav = await screen.findByRole('navigation', { name: es.nav.label })
    await within(nav).findByRole('link', { name: es.nav.payments })
    const navigations = navigationsToSignIn(router, { hold: true })
    const clear = vi.spyOn(queryClient, 'clear')

    live = false
    const before = calls.length
    // Every query on the screen asks again at once, and each one is refused.
    queryClient.getQueryCache().getAll().forEach((query) => void query.fetch().catch(() => {}))

    await waitFor(() => expect(calls.length - before).toBeGreaterThan(2))
    await waitFor(() => expect(navigations()).toBe(1))
    expect(clear).toHaveBeenCalledTimes(1)
  })

  it('leaves a 401 on the session check to the check: one redirect, no second navigation', async () => {
    signedOut()
    const queryClient = createQueryClient()
    const clear = vi.spyOn(queryClient, 'clear')
    const router = createAppRouter({ queryClient }, createMemoryHistory({ initialEntries: ['/admin/pagos'] }))
    const navigations = navigationsToSignIn(router)
    render(<App queryClient={queryClient} router={router} />)

    expect(await screen.findByRole('heading', { level: 1, name: es.signIn.title })).toBeInTheDocument()
    expect(router.state.location.href).toBe('/ingresar?redirect=%2Fadmin%2Fpagos')
    // The handler never navigates: the check's `redirect` is the only trip.
    expect(navigations()).toBe(0)
    expect(clear).toHaveBeenCalledTimes(1)
  })

  it('goes again the next time the session ends', async () => {
    let live = true
    stubApi((path) => {
      if (!live) return { status: 401 }
      return path === '/api/me/role' ? { status: 200, body: asRole('owner') } : { status: 404 }
    })
    const router = renderAt('/admin')
    const { queryClient } = router.options.context
    await screen.findByRole('navigation', { name: es.nav.label })
    live = false
    void queryClient.invalidateQueries()
    await screen.findByRole('heading', { level: 1, name: es.signIn.title })

    // Signed in again, in this tab, and the session ends once more.
    live = true
    await router.navigate({ to: '/admin' })
    await screen.findByRole('navigation', { name: es.nav.label })
    const navigations = navigationsToSignIn(router)
    live = false
    void queryClient.invalidateQueries()

    expect(await screen.findByRole('heading', { level: 1, name: es.signIn.title })).toBeInTheDocument()
    expect(navigations()).toBe(1)
  })
})

describe('Cerrar sesión', () => {
  it.each([
    ['owner', '/admin'],
    [null, '/me'],
  ])('ends the session of a %s on %s and returns to sign in', async (role, path) => {
    let live = true
    const calls = stubApi((api) => {
      if (api === '/api/auth/logout') {
        live = false
        return { status: 204 }
      }
      if (!live) return { status: 401 }
      return api === '/api/me/role' ? { status: 200, body: asRole(role) } : { status: 404 }
    })
    const router = renderAt(path)

    await userEvent.click(await screen.findByRole('button', { name: es.signOut.label }))

    expect(await screen.findByRole('heading', { level: 1, name: es.signIn.title })).toBeInTheDocument()
    expect(router.state.location.pathname).toBe('/ingresar')
    expect(calls).toContainEqual({ path: '/api/auth/logout', method: 'POST' })
  })

  it('stays put and says so when the session could not be ended', async () => {
    stubApi((api) => {
      if (api === '/api/auth/logout') return { status: 503 }
      return api === '/api/me/role' ? { status: 200, body: asRole('owner') } : { status: 404 }
    })
    const router = renderAt('/admin')

    await userEvent.click(await screen.findByRole('button', { name: es.signOut.label }))

    expect(await screen.findByText(es.signOut.failed)).toHaveAttribute('role', 'alert')
    await waitFor(() => expect(router.state.location.pathname).toBe('/admin'))
  })
})

describe('other paths', () => {
  it('redirects / to /admin', async () => {
    const router = renderAt('/')

    const title = new RegExp(`^${es.admin.today.title},`)
    expect(await screen.findByRole('heading', { level: 1, name: title })).toBeInTheDocument()
    expect(router.state.location.pathname).toBe('/admin')
  })

  it('shows the not-found page for unknown paths', async () => {
    renderAt('/nope')
    expect(await screen.findByRole('heading', { level: 1, name: es.notFound.title })).toBeInTheDocument()
    expect(screen.getByRole('main')).toBeInTheDocument()
  })

  it('keeps the admin shell around an unknown /admin path (#362)', async () => {
    stubApi((api) => (api === '/api/me/role' ? { status: 200, body: asRole('owner') } : { status: 404 }))
    renderAt('/admin/nada')

    expect(await screen.findByRole('heading', { level: 1, name: es.notFound.title })).toBeInTheDocument()
    expect(screen.getByRole('navigation', { name: es.nav.label })).toBeInTheDocument()
    expect(screen.getAllByRole('main')).toHaveLength(1)
  })
})
