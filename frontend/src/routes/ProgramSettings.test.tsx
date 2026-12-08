import { createMemoryHistory } from '@tanstack/react-router'
import { act, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Activity } from '../api/activities'
import type { Program } from '../api/people'
import type { ClassType } from '../api/sessions'
import { createQueryClient } from '../api/queryClient'
import { App } from '../App'
import { es } from '../i18n/es'
import { wearPractice } from '../i18n/vocabulary'
import { createAppRouter } from '../router'
import { asRole } from '../test/access'

const settings = es.admin.settings
const copy = settings.programs
const form = copy.classTypeForm

const ADULTS: Program = { id: 'adultos', name: 'Adultos', active: true }
const KIDS: Program = { id: 'kids', name: 'Kids', active: true }
const OLD: Program = { id: 'old', name: 'Competición', active: false }

const at = {
  active: true,
  created_at: '2026-10-01T12:00:00Z',
  kind: 'class',
  counts_as_class: true,
  activity_id: null,
  activity_name: null,
} as const
const BJJ: Activity = { id: 'bjj', name: 'BJJ', uses_grades: true, class_types: 0, created_at: '2026-10-01T12:00:00Z' }
const YOGA: Activity = { ...BJJ, id: 'yoga', name: 'Yoga', uses_grades: false }

const FUNDAMENTOS: ClassType = {
  ...at,
  id: 'fund',
  name: 'Fundamentos',
  program_id: 'adultos',
  program_name: 'Adultos',
  credit_cost: 1,
}
const OPEN_MAT: ClassType = {
  ...at,
  id: 'open',
  name: 'Open mat',
  program_id: 'adultos',
  program_name: 'Adultos',
  credit_cost: 0,
  kind: 'open_mat',
  counts_as_class: false,
}
const SPARRING: ClassType = {
  ...at,
  active: false,
  id: 'spar',
  name: 'Sparring',
  program_id: 'old',
  program_name: 'Competición',
  credit_cost: 2,
}

type Call = { method: string; path: string; body: unknown }
type Answer = { status?: number; body?: unknown }

function stubApi({
  role = 'owner',
  saveProgram,
  saveClassType,
  activities = [],
  practice,
  plans = [],
}: {
  role?: string
  saveProgram?: Answer
  saveClassType?: Answer
  activities?: Activity[]
  practice?: { block: string; open_mat: string }
  // Only their programs matter here: an unused program's Desactivar says what it does.
  plans?: { id: string; program_id: string | null }[]
} = {}) {
  const calls: Call[] = []
  let programs = [ADULTS, KIDS, OLD]
  let classTypes = [FUNDAMENTOS, OPEN_MAT, SPARRING]
  vi.stubGlobal(
    'fetch',
    vi.fn<typeof fetch>(async (input, init) => {
      const url = new URL(String(input), 'http://localhost')
      const method = init?.method ?? 'GET'
      const raw = init?.body
      const body = (typeof raw === 'string' ? JSON.parse(raw) : raw) as Record<string, unknown>
      calls.push({ method, path: `${url.pathname}${url.search}`, body })
      const answer = route(url.pathname, method, body)
      return new Response(answer.body === undefined ? null : JSON.stringify(answer.body), {
        status: answer.status ?? 200,
        headers: { 'Content-Type': 'application/json' },
      })
    }),
  )

  function route(path: string, method: string, body: Record<string, unknown>): Answer {
    if (path === '/api/me/role') return { body: { ...asRole(role), practice } }
    if (path === '/api/activities') return { body: activities }
    if (path === '/api/plans') return { body: plans }
    if (path === '/api/programs' && method === 'GET') return { body: programs }
    if (path === '/api/programs' && method === 'POST') {
      if (saveProgram) return saveProgram
      const created = { id: 'nuevo', active: true, ...body } as Program
      programs = [...programs, created]
      return { status: 201, body: created }
    }
    const program = programs.find((p) => path === `/api/programs/${p.id}`)
    if (program && method === 'PATCH') {
      if (saveProgram) return saveProgram
      const updated = { ...program, ...body }
      programs = programs.map((p) => (p.id === program.id ? updated : p))
      return { body: updated }
    }
    if (path === '/api/class-types' && method === 'GET') return { body: classTypes }
    if (path === '/api/class-types' && method === 'POST') {
      if (saveClassType) return saveClassType
      const created = {
        ...at,
        id: 'nueva',
        program_name: '',
        ...body,
      } as ClassType
      classTypes = [...classTypes, created]
      return { status: 201, body: created }
    }
    const classType = classTypes.find((c) => path === `/api/class-types/${c.id}`)
    if (classType && method === 'PATCH') {
      if (saveClassType) return saveClassType
      const updated = { ...classType, ...body }
      // The activity's name, as the API joins it.
      if ('activity_id' in body) updated.activity_name = activities.find((a) => a.id === body.activity_id)?.name ?? null
      classTypes = classTypes.map((c) => (c.id === classType.id ? updated : c))
      return { body: updated }
    }
    return { status: 404, body: { detail: 'Not Found' } }
  }

  return calls
}

function renderAt(path: string) {
  const queryClient = createQueryClient()
  const router = createAppRouter({ queryClient }, createMemoryHistory({ initialEntries: [path] }))
  render(<App queryClient={queryClient} router={router} />)
}

async function programCard(name: string) {
  const section = await screen.findByRole('region', { name: copy.title })
  const heading = await within(section).findByRole('heading', {
    name: new RegExp(`^${name}`),
  })
  return heading.closest('li')!
}

/** A row of `card` by the start of its name: the program's own, or one of its class types'. */
function rowButton(card: HTMLElement, name: string) {
  return within(card).getByRole('button', { name: new RegExp(`^${name}`) })
}

afterEach(() => {
  vi.unstubAllGlobals()
  wearPractice(null)
})

describe('Ajustes: Programas y clases', () => {
  it('lists each program with its class types, their credit cost and whether they count as a class', async () => {
    stubApi()
    renderAt('/admin/ajustes/programas')

    const adults = await programCard('Adultos')
    const types = within(adults).getByRole('list', {
      name: copy.classTypesLabel('Adultos'),
    })
    const rows = within(types).getAllByRole('listitem')
    expect(copy.credits(1)).toBe('Descuenta 1 clase')
    expect(rows.map((r) => r.textContent)).toEqual([
      expect.stringContaining(`Fundamentos${copy.credits(1)}`),
      expect.stringContaining(`Open mat${copy.openMat} · ${copy.credits(0)} · ${copy.notCounted}`),
    ])
    expect(within(await programCard('Kids')).getByText(copy.noClassTypes)).toBeInTheDocument()

    const old = await programCard('Competición')
    expect(rowButton(old, 'Competición')).toHaveTextContent(copy.inactive)
    // No Editar / Desactivar pairs on the rows: those are in each one's form.
    expect(within(old).queryByRole('button', { name: copy.reactivate })).not.toBeInTheDocument()
    expect(within(old).queryByRole('button', { name: copy.edit })).not.toBeInTheDocument()
    expect(rowButton(old, 'Sparring')).toHaveTextContent(copy.inactive)
    // A deactivated program takes no new class types.
    expect(within(old).queryByRole('button', { name: copy.addClassType })).not.toBeInTheDocument()
  })

  it('creates a program', async () => {
    const calls = stubApi()
    renderAt('/admin/ajustes/programas')

    const section = await screen.findByRole('region', { name: copy.title })
    await userEvent.click(within(section).getByRole('button', { name: copy.add }))
    const create = within(section).getByRole('form', {
      name: copy.programForm.create,
    })
    await userEvent.type(within(create).getByLabelText(copy.programForm.name), 'Competición kids')
    await userEvent.click(within(create).getByRole('button', { name: copy.submit }))

    expect(await within(section).findByRole('status')).toHaveTextContent(copy.programCreated('Competición kids'))
    expect(await programCard('Competición kids')).toBeInTheDocument()
    expect(calls.filter((c) => c.method === 'POST')).toEqual([
      {
        method: 'POST',
        path: '/api/programs',
        body: { name: 'Competición kids' },
      },
    ])
  })

  it('shows a name already taken under the name', async () => {
    stubApi({
      saveProgram: {
        status: 409,
        body: { detail: 'the gym already has a program by this name' },
      },
    })
    renderAt('/admin/ajustes/programas')

    const kids = await programCard('Kids')
    await userEvent.click(rowButton(kids, 'Kids'))
    const rename = within(kids).getByRole('form', {
      name: copy.programForm.rename('Kids'),
    })
    const name = within(rename).getByLabelText(copy.programForm.name)
    await userEvent.clear(name)
    await userEvent.type(name, 'adultos')
    await userEvent.click(within(rename).getByRole('button', { name: copy.submit }))

    expect(await within(rename).findByRole('alert')).toHaveTextContent(copy.invalid)
    expect(name).toHaveAccessibleDescription(copy.programTaken)
  })

  it('renames a program, and closes a rename that changed nothing without asking the API', async () => {
    const calls = stubApi()
    renderAt('/admin/ajustes/programas')

    let kids = await programCard('Kids')
    await userEvent.click(rowButton(kids, 'Kids'))
    await userEvent.click(within(kids).getByRole('button', { name: copy.submit }))
    expect(within(kids).queryByRole('form')).not.toBeInTheDocument()

    await userEvent.click(rowButton(kids, 'Kids'))
    const name = within(kids).getByLabelText(copy.programForm.name)
    await userEvent.clear(name)
    await userEvent.type(name, 'Infantil')
    await userEvent.click(within(kids).getByRole('button', { name: copy.submit }))

    expect(await screen.findByRole('status')).toHaveTextContent(copy.programRenamed('Infantil'))
    kids = await programCard('Infantil')
    expect(calls.filter((c) => c.method === 'PATCH')).toEqual([
      {
        method: 'PATCH',
        path: '/api/programs/kids',
        body: { name: 'Infantil' },
      },
    ])
  })

  it('deactivates a program and reactivates it', async () => {
    const calls = stubApi()
    renderAt('/admin/ajustes/programas')

    const kids = await programCard('Kids')
    // Desactivar is in the program's form, not on its row.
    await userEvent.click(rowButton(kids, 'Kids'))
    await userEvent.click(within(kids).getByRole('button', { name: copy.deactivate }))
    expect(await screen.findByRole('status')).toHaveTextContent(copy.programDeactivated('Kids'))
    expect(await within(kids).findByText(copy.inactive)).toBeInTheDocument()
    await userEvent.click(rowButton(kids, 'Kids'))
    await userEvent.click(within(kids).getByRole('button', { name: copy.reactivate }))
    expect(await screen.findByRole('status')).toHaveTextContent(copy.programReactivated('Kids'))

    expect(calls.filter((c) => c.method === 'PATCH').map((c) => [c.path, c.body])).toEqual([
      ['/api/programs/kids', { active: false }],
      ['/api/programs/kids', { active: true }],
    ])
  })

  it('creates a class type in a program, with its credit cost', async () => {
    const calls = stubApi()
    renderAt('/admin/ajustes/programas')

    const kids = await programCard('Kids')
    await userEvent.click(within(kids).getByRole('button', { name: copy.addClassType }))
    const create = within(kids).getByRole('form', {
      name: form.create('Kids'),
    })
    // Active programs only, this one chosen.
    const program = within(create).getByLabelText(form.program)
    expect(program).toHaveValue('kids')
    expect(
      within(program)
        .getAllByRole('option')
        .map((o) => o.textContent),
    ).toEqual(['Adultos', 'Kids'])
    await userEvent.type(within(create).getByLabelText(form.name), 'Kids 4-6')
    const cost = within(create).getByLabelText(form.creditCost)
    await userEvent.clear(cost)
    await userEvent.type(cost, '2')
    await userEvent.click(within(create).getByRole('button', { name: copy.submit }))

    const status = await screen.findByRole('status')
    expect(status).toHaveTextContent(copy.classTypeCreated('Kids 4-6'))
    // #574: a class type is not on the calendar until it is in the schedule.
    expect(within(status).getByRole('link', { name: copy.toSchedule })).toHaveAttribute('href', '/admin/ajustes/horario')
    expect(calls.filter((c) => c.method === 'POST')).toEqual([
      {
        method: 'POST',
        path: '/api/class-types',
        body: {
          name: 'Kids 4-6',
          program_id: 'kids',
          credit_cost: 2,
          kind: 'class',
          counts_as_class: true,
          activity_id: null,
        },
      },
    ])
  })

  // #346: the open mat goes by the gym's name for it.
  it("names the open mat as the gym's activity does", async () => {
    stubApi({ practice: { block: 'Randori', open_mat: 'Randori' } })
    renderAt('/admin/ajustes/programas')

    const adults = await programCard('Adultos')
    expect(rowButton(adults, 'Open mat')).toHaveTextContent(`Randori · ${copy.credits(0)}`)
    await userEvent.click(within(adults).getByRole('button', { name: copy.addClassType }))
    const create = within(adults).getByRole('form', { name: form.create('Adultos') })
    const kinds = within(within(create).getByLabelText(form.kind)).getAllByRole('option')
    expect(kinds.map((o) => o.textContent)).toEqual(['Clase', 'Randori', 'Acceso libre'])
  })

  it('creates an open mat, which does not count as a class unless told', async () => {
    const calls = stubApi()
    renderAt('/admin/ajustes/programas')

    const adults = await programCard('Adultos')
    await userEvent.click(within(adults).getByRole('button', { name: copy.addClassType }))
    const create = within(adults).getByRole('form', { name: form.create('Adultos') })
    const counts = within(create).getByRole('checkbox', { name: form.countsAsClass })
    expect(counts).toBeChecked()
    await userEvent.type(within(create).getByLabelText(form.name), 'Open mat sábado')
    await userEvent.selectOptions(within(create).getByLabelText(form.kind), form.kinds.open_mat)
    expect(counts).not.toBeChecked()
    await userEvent.click(within(create).getByRole('button', { name: copy.submit }))

    expect(await screen.findByRole('status')).toHaveTextContent(copy.classTypeCreated('Open mat sábado'))
    expect(calls.find((c) => c.method === 'POST')?.body).toEqual({
      name: 'Open mat sábado',
      program_id: 'adultos',
      credit_cost: 1,
      kind: 'open_mat',
      counts_as_class: false,
      activity_id: null,
    })
  })

  it('sends a new open-access type to Entrada, not to the schedule (#574)', async () => {
    stubApi()
    renderAt('/admin/ajustes/programas')

    const adults = await programCard('Adultos')
    await userEvent.click(within(adults).getByRole('button', { name: copy.addClassType }))
    const create = within(adults).getByRole('form', { name: form.create('Adultos') })
    await userEvent.type(within(create).getByLabelText(form.name), 'Muro')
    await userEvent.selectOptions(within(create).getByLabelText(form.kind), form.kinds.open_access)
    await userEvent.click(within(create).getByRole('button', { name: copy.submit }))

    const status = await screen.findByRole('status')
    expect(status).toHaveTextContent(copy.openAccessCreated('Muro'))
    expect(within(status).queryByRole('link')).not.toBeInTheDocument()
  })

  // #574: what a program is, its class types, and where day and time go.
  it('says what a program and a class type are, above the programs', async () => {
    stubApi()
    renderAt('/admin/ajustes/programas')

    const section = await screen.findByRole('region', { name: copy.title })
    const intro = copy.intro
    expect(
      within(section).getByText((_, el) => el?.className === 'settings__intro' && el.textContent === Object.values(intro).join('')),
    ).toBeInTheDocument()
    expect(Object.values(intro).join('')).toBe(
      'Un programa agrupa clases y planes (Adultos, Niños, Competencia). Dentro de cada uno van sus tipos de clase: lo que das, sin día ni hora. El día y la hora van en Horario.',
    )
    expect(copy.addClassType).toBe('Nuevo tipo de clase')
    expect(form.name).toBe('Nombre')
    expect(copy.noClassTypes).toBe('Este programa todavía no tiene tipos de clase.')
  })

  it('says what deactivating does on a program with no plan and no class type (#574)', async () => {
    stubApi({ plans: [{ id: 'p1', program_id: 'adultos' }] })
    renderAt('/admin/ajustes/programas')

    const kids = await programCard('Kids')
    await userEvent.click(rowButton(kids, 'Kids'))
    expect(await within(kids).findByText(copy.unusedHint('Kids'))).toBeInTheDocument()
  })

  it.each([
    ['a class type', 'Adultos', []],
    ['a plan', 'Kids', [{ id: 'p1', program_id: 'kids' }]],
  ])('says nothing over Desactivar on a program with %s', async (_, name, plans) => {
    const calls = stubApi({ plans })
    renderAt('/admin/ajustes/programas')

    const card = await programCard(name)
    await userEvent.click(rowButton(card, name))
    await within(card).findByRole('button', { name: copy.deactivate })
    // The plans answered, so no hint is not merely a hint not yet known.
    await vi.waitFor(() => expect(calls.map((c) => c.path)).toContain('/api/plans'))
    await act(() => new Promise((resolve) => setTimeout(resolve, 20)))
    expect(within(card).queryByText(copy.unusedHint(name))).not.toBeInTheDocument()
  })

  it('offers no activity while the gym has none', async () => {
    stubApi()
    renderAt('/admin/ajustes/programas')
    const adults = await programCard('Adultos')
    await userEvent.click(within(adults).getByRole('button', { name: copy.addClassType }))
    const create = within(adults).getByRole('form', { name: form.create('Adultos') })
    expect(within(create).queryByLabelText(form.activity)).not.toBeInTheDocument()
  })

  it('puts a class type in an activity, or takes it out, and its row says which (#245)', async () => {
    const calls = stubApi({ activities: [BJJ, YOGA] })
    renderAt('/admin/ajustes/programas')

    const adults = await programCard('Adultos')
    await userEvent.click(within(adults).getByRole('button', { name: copy.addClassType }))
    const create = within(adults).getByRole('form', { name: form.create('Adultos') })
    const activity = await within(create).findByLabelText(form.activity)
    expect(within(activity).getAllByRole('option').map((o) => o.textContent)).toEqual([form.noActivity, 'BJJ', 'Yoga'])
    await userEvent.type(within(create).getByLabelText(form.name), 'Avanzado')
    await userEvent.selectOptions(activity, 'BJJ')
    await userEvent.click(within(create).getByRole('button', { name: copy.submit }))
    await screen.findByRole('status')
    expect(calls.find((c) => c.method === 'POST')?.body).toMatchObject({ name: 'Avanzado', activity_id: 'bjj' })

    await userEvent.click(rowButton(await programCard('Adultos'), 'Fundamentos'))
    const edit = within(adults).getByRole('form', { name: form.edit('Fundamentos') })
    await userEvent.selectOptions(within(edit).getByLabelText(form.activity), 'Yoga')
    await userEvent.click(within(edit).getByRole('button', { name: copy.submit }))
    expect(await screen.findByRole('status')).toHaveTextContent(copy.classTypeSaved('Fundamentos'))
    expect(calls.filter((c) => c.method === 'PATCH').map((c) => c.body)).toEqual([{ activity_id: 'yoga' }])
    expect(rowButton(await programCard('Adultos'), 'Fundamentos')).toHaveTextContent('Yoga')

    await userEvent.click(rowButton(await programCard('Adultos'), 'Fundamentos'))
    const again = within(adults).getByRole('form', { name: form.edit('Fundamentos') })
    await userEvent.selectOptions(within(again).getByLabelText(form.activity), form.noActivity)
    await userEvent.click(within(again).getByRole('button', { name: copy.submit }))
    await waitFor(() => expect(calls.filter((c) => c.method === 'PATCH').at(-1)?.body).toEqual({ activity_id: null }))
  })

  it('makes an open mat count as a class, sending only that', async () => {
    const calls = stubApi()
    renderAt('/admin/ajustes/programas')

    const adults = await programCard('Adultos')
    await userEvent.click(rowButton(adults, 'Open mat'))
    const edit = within(adults).getByRole('form', { name: form.edit('Open mat') })
    expect(within(edit).getByLabelText(form.kind)).toHaveValue('open_mat')
    await userEvent.click(within(edit).getByRole('checkbox', { name: form.countsAsClass }))
    await userEvent.click(within(edit).getByRole('button', { name: copy.submit }))

    expect(await screen.findByRole('status')).toHaveTextContent(copy.classTypeSaved('Open mat'))
    expect(calls.filter((c) => c.method === 'PATCH').map((c) => [c.path, c.body])).toEqual([
      ['/api/class-types/open', { counts_as_class: true }],
    ])
    const saved = rowButton(await programCard('Adultos'), 'Open mat')
    expect(saved).not.toHaveTextContent(copy.notCounted)
  })

  it("puts a class type's refusals inline: an inactive program, a cost out of range, a name taken", async () => {
    stubApi({
      saveClassType: {
        status: 422,
        body: {
          detail: [
            { loc: ['body', 'program_id'], type: 'inactive_program', msg: '' },
            { loc: ['body', 'credit_cost'], type: 'less_than_equal', msg: '' },
          ],
        },
      },
    })
    renderAt('/admin/ajustes/programas')

    const adults = await programCard('Adultos')
    await userEvent.click(within(adults).getByRole('button', { name: copy.addClassType }))
    const create = within(adults).getByRole('form', {
      name: form.create('Adultos'),
    })
    await userEvent.type(within(create).getByLabelText(form.name), 'Competición')
    await userEvent.type(within(create).getByLabelText(form.creditCost), '00')
    await userEvent.click(within(create).getByRole('button', { name: copy.submit }))

    expect(await within(create).findByRole('alert')).toHaveTextContent(copy.invalid)
    expect(within(create).getByLabelText(form.program)).toHaveAccessibleDescription(copy.value.inactive_program)
    expect(within(create).getByLabelText(form.creditCost)).toHaveAccessibleDescription(
      `${form.creditCostHint} ${copy.range.credit_cost}`,
    )
  })

  it('says a class type name is taken in its program', async () => {
    stubApi({ saveClassType: { status: 409, body: { detail: 'taken' } } })
    renderAt('/admin/ajustes/programas')

    const adults = await programCard('Adultos')
    await userEvent.click(rowButton(adults, 'Fundamentos'))
    const edit = within(adults).getByRole('form', {
      name: form.edit('Fundamentos'),
    })
    const name = within(edit).getByLabelText(form.name)
    await userEvent.clear(name)
    await userEvent.type(name, 'Open mat')
    await userEvent.click(within(edit).getByRole('button', { name: copy.submit }))

    expect(await within(edit).findByRole('alert')).toHaveTextContent(copy.invalid)
    expect(name).toHaveAccessibleDescription(copy.classTypeTaken)
  })

  it('edits a class type, sending only what changed, and moves it to another program', async () => {
    const calls = stubApi()
    renderAt('/admin/ajustes/programas')

    const adults = await programCard('Adultos')
    await userEvent.click(rowButton(adults, 'Open mat'))
    const edit = within(adults).getByRole('form', {
      name: form.edit('Open mat'),
    })
    await userEvent.selectOptions(within(edit).getByLabelText(form.program), 'Kids')
    await userEvent.click(within(edit).getByRole('button', { name: copy.submit }))

    expect(await screen.findByRole('status')).toHaveTextContent(copy.classTypeSaved('Open mat'))
    expect(calls.filter((c) => c.method === 'PATCH')).toEqual([
      {
        method: 'PATCH',
        path: '/api/class-types/open',
        body: { program_id: 'kids' },
      },
    ])
    expect(await within(await programCard('Kids')).findByText('Open mat')).toBeInTheDocument()
  })

  it("keeps a class type's inactive program among its choices", async () => {
    stubApi()
    renderAt('/admin/ajustes/programas')

    const old = await programCard('Competición')
    await userEvent.click(rowButton(old, 'Sparring'))
    const program = within(old).getByLabelText(form.program)
    expect(program).toHaveValue('old')
    expect(
      within(program).getByRole('option', {
        name: form.inactiveProgram('Competición'),
      }),
    ).toBeInTheDocument()
  })

  it('deactivates a class type', async () => {
    const calls = stubApi()
    renderAt('/admin/ajustes/programas')

    const adults = await programCard('Adultos')
    await userEvent.click(rowButton(adults, 'Fundamentos'))
    const edit = within(adults).getByRole('form', { name: form.edit('Fundamentos') })
    await userEvent.click(within(edit).getByRole('button', { name: copy.deactivate }))

    expect(await screen.findByRole('status')).toHaveTextContent(copy.classTypeDeactivated('Fundamentos'))
    expect(await within(adults).findByRole('button', { name: new RegExp(`^Fundamentos${copy.inactive}`) })).toBeInTheDocument()
    expect(calls.filter((c) => c.method === 'PATCH')).toEqual([
      {
        method: 'PATCH',
        path: '/api/class-types/fund',
        body: { active: false },
      },
    ])
  })

  it('is hidden from coaches', async () => {
    const calls = stubApi({ role: 'coach' })
    renderAt('/admin/ajustes/programas')

    expect(await screen.findByText(settings.adminsOnly)).toBeInTheDocument()
    expect(calls.filter((c) => c.path.startsWith('/api/programs') || c.path.startsWith('/api/class-types'))).toEqual([])
  })
})
