import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useId } from 'react'
import {
  boardQuery,
  chooseContact,
  myAppointmentsQuery,
  type MyAppointment,
  type MyAppointments as Appointments,
  type PublicContact,
} from '../api/board'
import { useSubmit } from '../api/submit'
import { Banner, Card, ListRow, Section } from '../components/Card'
import { SegmentedControl } from '../components/Chip'
import { shortDate } from '../format'
import { t } from '../i18n/es'

const copy = t.admin.settings.account.appointments

type Choice = PublicContact | 'none'

/**
 * "Tus cargos" in Ajustes > Cuenta (#312): the signed-in person's appointments from today
 * on, and for each role the gym's members see, what they show with their name: nothing
 * (the default), their email or their phone. Only they choose it; Equipo can only clear
 * it. A contact the gym has no record of is not offered. Nothing shows for someone with
 * no appointment, the titular among them.
 */
export function MyAppointments() {
  const mine = useQuery(myAppointmentsQuery())
  const titleId = useId()
  if (mine.isError) return <Banner tone="error">{copy.error}</Banner>
  if (!mine.data || mine.data.appointments.length === 0) return null
  return (
    <Section id={titleId} title={copy.title}>
      <p className="settings__intro">{copy.intro}</p>
      <Card as="div" flush className="settings__card settings__card--rows">
        {mine.data.appointments.map((appointment) => (
          <AppointmentRow key={appointment.id} appointment={appointment} mine={mine.data} />
        ))}
      </Card>
    </Section>
  )
}

function AppointmentRow({ appointment, mine }: { appointment: MyAppointment; mine: Appointments }) {
  const queryClient = useQueryClient()
  const save = useSubmit({
    offline: 'refuse',
    mutationFn: (choice: Choice) => chooseContact(appointment.id, choice === 'none' ? null : choice),
    onSuccess: () =>
      Promise.all([
        queryClient.invalidateQueries({ queryKey: myAppointmentsQuery().queryKey }),
        queryClient.invalidateQueries({ queryKey: boardQuery().queryKey }),
      ]),
  })
  const term = copy.term(shortDate(appointment.starts_on), appointment.ends_on && shortDate(appointment.ends_on))
  if (!appointment.public) {
    return <ListRow title={appointment.title_name} detail={`${term} · ${copy.hidden}`} />
  }
  const options: { value: Choice; label: string }[] = [{ value: 'none', label: copy.none }]
  if (mine.has_email) options.push({ value: 'email', label: copy.email })
  if (mine.has_phone) options.push({ value: 'phone', label: copy.phone })
  // What it shows while a choice is saved, then what the API answers.
  const shown: Choice = save.isPending && save.variables ? save.variables : (appointment.public_contact ?? 'none')
  const missing = [!mine.has_email && copy.noEmail, !mine.has_phone && copy.noPhone].filter(Boolean)
  return (
    <div className="list-row my-appointment">
      <span className="list-row__text">
        <span className="list-row__title">{appointment.title_name}</span>
        <span className="list-row__detail">{term}</span>
        <SegmentedControl
          label={copy.contact(appointment.title_name)}
          options={options}
          value={shown}
          onChange={(choice) => {
            if (choice !== shown) save.mutate(choice)
          }}
        />
        {missing.length > 0 && <span className="list-row__detail">{missing.join(' ')}</span>}
        {save.isError && (
          <span className="list-row__detail" role="alert">
            {copy.failed}
          </span>
        )}
      </span>
    </div>
  )
}
