import { afterEach, describe, expect, it } from 'vitest'
import { es } from './es'
import copySource from './es.ts?raw'
import { currentVocabulary, DEFAULT_VOCABULARY, wearPractice, wearVocabulary, w } from './vocabulary'

afterEach(() => {
  wearVocabulary(null)
  wearPractice(null)
})

// Every string under `node`, functions called with stand-in arguments: what a screen
// built from that part of the copy can say.
function resolved(node: unknown): unknown {
  if (typeof node === 'function') {
    try {
      return (node as (...args: unknown[]) => unknown)(2, 3, 4)
    } catch {
      return '<fn>'
    }
  }
  if (Array.isArray(node)) return node.map(resolved)
  if (node !== null && typeof node === 'object') {
    const out: Record<string, unknown> = {}
    for (const key of Object.keys(node)) out[key] = resolved((node as Record<string, unknown>)[key])
    return out
  }
  return node
}

describe("a gym's words", () => {
  it('reads exactly as before with none set: nav, Hoy and Alumnos', () => {
    // The snapshot was written from the copy before #344, which had no words at all.
    expect(resolved({ nav: es.nav, today: es.admin.today, students: es.admin.students })).toMatchSnapshot()
  })

  it('reads a club of socios in every place that names them', () => {
    wearVocabulary({ place: 'club', members: 'socios', coach: 'entrenador' })

    expect(es.nav.students).toBe('Socios')
    expect(es.admin.students.title).toBe('Socios')
    expect(es.admin.students.newLink).toBe('Nuevo socio')
    expect(es.admin.newMember.title).toBe('Nuevo socio')
    expect(es.admin.today.setup.title).toBe('Configura tu club')
    expect(es.admin.today.setup.steps.staff.hint).toBe(
      'Tus entrenadores y admins. Puedes ponerlos en el horario antes de que entren. Si enseñas solo, sáltate este paso.',
    )
    expect(es.admin.students.count(3)).toBe('3 socios')
    expect(es.admin.member.since('mar 2024')).toBe('Socio desde mar 2024')
    // The join form's words.
    expect(es.join.intro).toBe('Llena tus datos y el club confirmará tu inscripción.')
    expect(es.join.consentBefore).toBe('Acepto que el club trate estos datos para gestionar mi inscripción, según su ')
    expect(es.join.invalid).toBe('Este link ya no es válido. Pídele uno nuevo al club.')
    expect(es.join.phoneHint).toContain('El club te avisa por WhatsApp')
  })

  it('agrees with a feminine place, and says the coach the gym says', () => {
    wearVocabulary({ place: 'escuela', members: 'deportistas', coach: 'sensei' })

    expect(es.admin.today.setup.title).toBe('Configura tu escuela')
    expect(es.admin.today.setup.steps.activities.doneLine).toBe('Listo. Revisa las palabras en Ajustes › Escuela si no te calzan.')
    expect(es.join.invalid).toBe('Este link ya no es válido. Pídele uno nuevo a la escuela.')
    expect(es.privacy.missing).toBe('Esta escuela todavía no publica su política de privacidad.')
    expect(es.matTime.emptyMine).toContain('cuando tu sensei use el cronómetro')
    expect(es.admin.newMember.former.submit).toBe('Guardar exdeportista')
  })

  // #574: the setup screens' empty states and head lines, in the gym's words.
  it('reads the setup screens in the default words', () => {
    const settings = es.admin.settings
    expect(
      resolved({
        classes: { noSchedule: es.admin.classes.noSchedule, emptyWeek: es.admin.classes.week.emptyWeek },
        plans: { emptyTitle: settings.plans.emptyTitle, empty: settings.plans.empty },
        programs: settings.programs,
        descriptions: { programs: settings.descriptions.programs },
        schedule: { intro: settings.schedule.intro, form: settings.schedule.form },
        staff: { intro: settings.staff.intro, invited: settings.staff.invited },
      }),
    ).toMatchSnapshot()
  })

  it('says the setup screens in an instructor’s gym of socios', () => {
    wearVocabulary({ place: 'gimnasio', members: 'socios', coach: 'instructor' })
    const settings = es.admin.settings

    expect(settings.schedule.form.coach).toBe('Instructor')
    expect(settings.schedule.form.topicHint).toBe('El tema con que parte cada clase; el instructor lo puede cambiar.')
    expect(settings.schedule.intro).toContain('con día, hora e instructor.')
    expect(settings.plans.empty).toBe(
      'La mayoría de los gimnasios parte con un plan Mensual y una Prueba. Crea el primero para inscribir socios.',
    )
  })

  it('leaves a word it does not know at today’s', () => {
    wearVocabulary({ place: 'estadio' as never, members: 'socios', coach: undefined })
    expect(currentVocabulary()).toEqual({ ...DEFAULT_VOCABULARY, members: 'socios' })
    expect(w.thePlace).toBe('la academia')
  })

  it('names no academia and no alumno in the copy itself', () => {
    // Every one comes from the gym's words (`vocabulary.ts`); comments and object keys
    // (`tabs.alumnos`, the API's own name for the tab) are not copy.
    // Nor are the names of Rakin's role presets, "Academia" among them (#311).
    const source = copySource
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .replace(/\/\/.*$/gm, '')
      .replace(/\bpresets: \{[^}]*\}/g, '')
    const words = [...source.matchAll(/\b(ex)?(academias?|alumn[oa]s?)\b(?!\s*(\(\)|:))/gi)].map((m) => m[0])
    expect(words).toEqual([])
  })
})

// #346: the free practice goes by the gym's names for it.
describe("a gym's free practice", () => {
  it('reads as today with none: sparring in open mats', () => {
    expect([w.Practice, w.practice, w.OpenMat, w.openMat, w.openMatNamed]).toEqual([
      'Sparring',
      'sparring',
      'Open mat',
      'open mat',
      true,
    ])
    expect(es.matTime.sparring).toBe('Sparring en total')
  })

  it('names a climbing gym’s free climbing, and its open mat the same', () => {
    wearPractice({ block: 'Escalada libre', open_mat: 'Escalada libre' })
    expect(es.matTime.sparring).toBe('Escalada libre en total')
    expect(es.matTime.openMat(2, '3 h')).toBe('Escalada libre: 2 · 3 h')
    expect(es.admin.settings.programs.classTypeForm.kinds.open_mat).toBe('Escalada libre')
    expect(es.admin.settings.blocks.form.sparring).toBe('Cuenta como escalada libre')
    expect(w.openMatNamed).toBe(false)
  })

  it('keeps a name in capitals as written inside a sentence', () => {
    wearPractice({ block: 'MMA libre' })
    expect([w.practice, w.OpenMat]).toEqual(['MMA libre', 'MMA libre'])
  })
})
