import { queryOptions } from '@tanstack/react-query'
import { apiFetch } from './client'

/** What an officer shows with an appointment: their email, their phone, or nothing. */
export type PublicContact = 'email' | 'phone'

/** Someone holding one or more of the gym's public roles today (backend `Officer`). A
 * contact only where they chose to share it. */
export type Officer = {
  name: string
  titles: string[]
  email: string | null
  phone: string | null
}

/** "Directiva y equipo" on the student page (#312, backend `Board`). `vacant`: public
 * roles nobody holds today. */
export type Board = { officers: Officer[]; vacant: string[] }

/** One of the signed-in person's appointments from today on (backend `MyAppointment`). */
export type MyAppointment = {
  id: string
  title_name: string
  public: boolean
  starts_on: string
  ends_on: string | null
  public_contact: PublicContact | null
}

export type MyAppointments = { appointments: MyAppointment[]; has_email: boolean; has_phone: boolean }

export function boardQuery() {
  return queryOptions({
    queryKey: ['me', 'board'],
    queryFn: () => apiFetch<Board>('/api/me/board'),
  })
}

export function myAppointmentsQuery() {
  return queryOptions({
    queryKey: ['me', 'appointments'],
    queryFn: () => apiFetch<MyAppointments>('/api/me/appointments'),
  })
}

/** Show `contact` with one of the signed-in person's own appointments, or nothing. */
export function chooseContact(appointmentId: string, contact: PublicContact | null): Promise<void> {
  return apiFetch<void>(`/api/me/appointments/${appointmentId}/contact`, {
    method: 'PUT',
    body: JSON.stringify({ public_contact: contact }),
  })
}
