import { useQuery } from '@tanstack/react-query'
import { useId } from 'react'
import { boardQuery, type Officer } from '../api/board'
import { Card, Section } from '../components/Card'
import { formatPhone } from '../format'
import { t } from '../i18n/es'

const copy = t.me.board

/**
 * "Directiva y equipo" on the student page (#312): who holds the gym's public roles
 * today, each by name and roles, with the phone or email they chose to share; a public
 * role nobody holds says "Sin designar". The API answers only those fields, never
 * permissions or terms. With nobody to show there is no section, as a gym that marks no
 * role public has none.
 */
export function MyBoard() {
  const board = useQuery(boardQuery())
  const titleId = useId()
  // Said politely, as the page's other side sections do: the payment is what it is for.
  if (board.isError) return <p className="me-home__note">{copy.error}</p>
  if (!board.data || board.data.officers.length === 0) return null
  return (
    <Section id={titleId} title={copy.title}>
      <Card as="ul" flush className="my-board">
        {board.data.officers.map((officer, index) => (
          <OfficerRow key={`${officer.name}-${index}`} officer={officer} />
        ))}
        {board.data.vacant.map((title) => (
          <li key={title} className="history__row my-board__row">
            <span className="history__what">
              <span className="history__month">{title}</span>
              <span className="history__detail">{copy.vacant}</span>
            </span>
          </li>
        ))}
      </Card>
    </Section>
  )
}

function OfficerRow({ officer }: { officer: Officer }) {
  return (
    <li className="history__row my-board__row">
      <span className="history__what">
        <span className="history__month">{officer.name}</span>
        <span className="history__detail">{officer.titles.join(' · ')}</span>
        {officer.phone && (
          <a className="my-board__contact" href={`tel:${officer.phone}`} aria-label={copy.phone(officer.name)}>
            {formatPhone(officer.phone)}
          </a>
        )}
        {officer.email && (
          <a className="my-board__contact" href={`mailto:${officer.email}`} aria-label={copy.email(officer.name)}>
            {officer.email}
          </a>
        )}
      </span>
    </li>
  )
}
