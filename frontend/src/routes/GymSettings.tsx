import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import { useEffect, useRef, useState, type FormEvent } from 'react'
import {
  ACCOUNT_TYPES,
  gymSettingsQuery,
  updateGymSettings,
  type GymSettings as Settings,
  type GymSettingsUpdate,
} from '../api/gym'
import { myselfQuery, type MyRole } from '../api/me'
import { validationErrors } from '../api/validation'
import { Button } from '../components/Button'
import { Input, Select } from '../components/Field'
import { useFocusFirstInvalid } from '../components/focusInvalid'
import { t } from '../i18n/es'
import { DEFAULT_THEME, THEMES, wearTheme, type Theme } from '../theme'
import {
  COACHES,
  coachLabel,
  MEMBERS,
  membersLabel,
  PLACES,
  placeLabel,
  sameWords,
  wearVocabulary,
  type Vocabulary,
} from '../i18n/vocabulary'
import { activitiesQuery } from '../api/activities'
import { ActivitySettings } from './ActivitySettings'
import { LogoSettings } from './LogoSettings'
import { Field, integerOf, LoadFailed, refusal, SectionHead } from './settingsForm'
import { TermsRecords } from './TermsRecords'
import { useSubmit } from '../api/submit'
import { Loading } from '../components/Loading'
import { Banner, cardClass, CheckRow, SectionTitle } from '../components/Card'

const copy = t.admin.settings.gym

const BANK_FIELDS = ['bank', 'account_type', 'holder', 'rut', 'number', 'email'] as const
type BankField = (typeof BANK_FIELDS)[number]

const PRIVACY_FIELDS = ['legal_name', 'rut', 'email', 'address'] as const
type PrivacyField = (typeof PRIVACY_FIELDS)[number]

type Drafts = {
  name: string
  timezone: string
  theme: Theme
  grace_days: string
  reminder_every_days: string
  whatsapp: boolean
  summary_email: boolean
  bank: Record<BankField, string>
  privacy: Record<PrivacyField, string>
  vocabulary: Vocabulary
}

function draftsOf(settings: Settings): Drafts {
  const account = settings.bank_account
  // With none saved, Privacidad starts from the terms accepted (#577): the form's
  // starting point, so it is sent only once the owner saves Privacidad.
  const privacy = settings.privacy ?? settings.privacy_from_terms
  return {
    name: settings.name,
    timezone: settings.timezone,
    theme: settings.theme,
    grace_days: String(settings.grace_days),
    reminder_every_days: String(settings.reminder_every_days),
    whatsapp: settings.channels.whatsapp,
    summary_email: settings.summary_email,
    bank: {
      bank: account?.bank ?? '',
      account_type: account?.account_type ?? '',
      holder: account?.holder ?? '',
      rut: account ? t.common.rut(account.rut) : '',
      number: account?.number ?? '',
      email: account?.email ?? '',
    },
    privacy: {
      legal_name: privacy?.legal_name ?? '',
      rut: privacy ? t.common.rut(privacy.rut) : '',
      email: settings.privacy?.email ?? '',
      address: settings.privacy?.address ?? '',
    },
    vocabulary: settings.vocabulary,
  }
}

/** Only what changed, so a setting someone else edited meanwhile is left as they left it. */
function changesOf(before: Drafts, after: Drafts): GymSettingsUpdate {
  const changes: GymSettingsUpdate = {}
  if (after.name !== before.name) changes.name = after.name
  if (after.timezone !== before.timezone) changes.timezone = after.timezone
  if (after.theme !== before.theme) changes.theme = after.theme
  if (after.grace_days !== before.grace_days) changes.grace_days = integerOf(after.grace_days)
  if (after.reminder_every_days !== before.reminder_every_days) {
    changes.reminder_every_days = integerOf(after.reminder_every_days)
  }
  if (after.whatsapp !== before.whatsapp) changes.channels = { whatsapp: after.whatsapp }
  if (after.summary_email !== before.summary_email) changes.summary_email = after.summary_email
  if (BANK_FIELDS.some((f) => after.bank[f] !== before.bank[f])) {
    // The account is replaced whole; every field emptied takes it away.
    const bank = after.bank
    changes.bank_account = BANK_FIELDS.every((f) => bank[f].trim() === '')
      ? null
      : { ...bank, email: bank.email.trim() || null }
  }
  if (PRIVACY_FIELDS.some((f) => after.privacy[f] !== before.privacy[f])) {
    // Replaced whole; a field left empty is the API's to refuse, the address aside.
    const privacy = after.privacy
    changes.privacy = { ...privacy, address: privacy.address.trim() || null }
  }
  // Sent whole once any word changed: then it is the owner's pick, and stays (#344).
  if (!sameWords(after.vocabulary, before.vocabulary)) changes.vocabulary = after.vocabulary
  return changes
}

/** The zones the browser knows, and the gym's own even if it does not. */
function timezones(current: string): string[] {
  const known = typeof Intl.supportedValuesOf === 'function' ? Intl.supportedValuesOf('timeZone') : []
  return known.includes(current) ? known : [current, ...known]
}

/** "Gimnasio": the gym's profile, how it bills and reminds, and where students transfer to. */
export function GymSettings() {
  const settings = useQuery(gymSettingsQuery())

  return (
    <section className="settings__section" aria-label={t.admin.settings.sections.gym}>
      <SectionHead intro={t.admin.settings.descriptions.gym} />
      {settings.isPending ? (
        <Loading className="settings__note">{t.admin.settings.loading}</Loading>
      ) : settings.isError ? (
        <LoadFailed error={settings.error} message={copy.error} retry={() => void settings.refetch()} />
      ) : (
        <GymForm settings={settings.data} />
      )}
      <TermsRecords />
    </section>
  )
}

function GymForm({ settings }: { settings: Settings }) {
  const queryClient = useQueryClient()
  const [initial, setInitial] = useState(() => draftsOf(settings))
  const [drafts, setDrafts] = useState(initial)
  const [saved, setSaved] = useState(false)

  // The gym's first activity, added above, brings its words (#344): shown here at once,
  // unless the owner already changed the selects.
  const [seenWords, setSeenWords] = useState(settings.vocabulary)
  if (!sameWords(seenWords, settings.vocabulary)) {
    setSeenWords(settings.vocabulary)
    setInitial({ ...initial, vocabulary: settings.vocabulary })
    if (sameWords(drafts.vocabulary, initial.vocabulary)) setDrafts({ ...drafts, vocabulary: settings.vocabulary })
  }
  const setWords = (words: Partial<Vocabulary>) => setDrafts({ ...drafts, vocabulary: { ...drafts.vocabulary, ...words } })

  // A theme picked is worn at once, on every screen, as a preview (#241); until it is
  // saved, leaving Gimnasio puts the saved one back.
  const savedTheme = useRef(initial.theme)
  useEffect(() => () => wearTheme(savedTheme.current), [])
  const pickTheme = (theme: Theme) => {
    setDrafts({ ...drafts, theme })
    wearTheme(theme)
  }

  const save = useSubmit({
    offline: 'refuse',
    mutationFn: updateGymSettings,
    onSuccess: (answer) => {
      queryClient.setQueryData(gymSettingsQuery().queryKey, answer)
      // Every screen wears the new theme and words at once (App's `GymTheme` and
      // `GymVocabulary` read them there).
      wearVocabulary(answer.vocabulary)
      queryClient.setQueryData<MyRole>(
        myselfQuery().queryKey,
        (me) => me && { ...me, theme: answer.theme, vocabulary: answer.vocabulary },
      )
      setSeenWords(answer.vocabulary)
      const next = draftsOf(answer)
      savedTheme.current = next.theme
      setInitial(next)
      setDrafts(next)
      setSaved(true)
    },
  })
  const errors = validationErrors(save.error)
  const formRef = useRef<HTMLFormElement>(null)
  useFocusFirstInvalid(formRef, save.error)
  const blank = (value: string) => value.trim() === ''
  const errorOf = (field: string, draft: string) =>
    field in errors ? refusal(errors[field]!, field, copy, blank(draft)) : undefined
  const bankError = (field: BankField) => errorOf(`bank_account.${field}`, drafts.bank[field])
  const setBank = (field: BankField, value: string) => setDrafts({ ...drafts, bank: { ...drafts.bank, [field]: value } })
  const privacyError = (field: PrivacyField) => errorOf(`privacy.${field}`, drafts.privacy[field])
  const setPrivacy = (field: PrivacyField, value: string) =>
    setDrafts({ ...drafts, privacy: { ...drafts.privacy, [field]: value } })

  const submit = (event: FormEvent) => {
    event.preventDefault()
    setSaved(false)
    const changes = changesOf(initial, drafts)
    if (Object.keys(changes).length === 0) {
      save.reset()
      setSaved(true)
      return
    }
    save.mutate(changes)
  }

  return (
    <form ref={formRef} className="settings__form settings__form--panels" aria-label={copy.formLabel} onSubmit={submit} noValidate>
      {/* What the gym teaches comes first: its first activity sets the words below (#577). */}
      <ActivitySettings />

      <fieldset className={cardClass({}, 'settings__card')}>
        <SectionTitle as="legend" className="settings__legend">{copy.profile}</SectionTitle>
        <Field label={copy.name} error={errorOf('name', drafts.name)}>
          {(props) => (
            <Input
              {...props}
              type="text"
              maxLength={200}
              value={drafts.name}
              onChange={(e) => setDrafts({ ...drafts, name: e.target.value })}
            />
          )}
        </Field>
        <Field label={copy.slug}>
          {(props) => <Input {...props} type="text" value={settings.web_address} readOnly />}
        </Field>
        <Field label={copy.timezone} error={errorOf('timezone', drafts.timezone)}>
          {(props) => (
            <Select
              {...props}
              value={drafts.timezone}
              onChange={(e) => setDrafts({ ...drafts, timezone: e.target.value })}
            >
              {timezones(initial.timezone).map((zone) => (
                <option key={zone} value={zone}>
                  {zone}
                </option>
              ))}
            </Select>
          )}
        </Field>
      </fieldset>

      <fieldset className={cardClass({}, 'settings__card')}>
        <SectionTitle as="legend" className="settings__legend">{copy.vocabulary.title}</SectionTitle>
        <VocabularyFields words={drafts.vocabulary} onChange={setWords} />
      </fieldset>

      <LogoSettings settings={settings} />

      <fieldset className={cardClass({}, 'settings__card')}>
        <SectionTitle as="legend" className="settings__legend">{copy.theme}</SectionTitle>
        <p className="settings__hint">{copy.themeHint}</p>
        <div className="theme-picker">
          {THEMES.map((theme) => (
            <label key={theme} className="theme-picker__option">
              <input
                type="radio"
                name="theme"
                value={theme}
                className="theme-picker__input"
                checked={drafts.theme === theme}
                onChange={() => pickTheme(theme)}
              />
              <ThemePreview theme={theme} />
            </label>
          ))}
        </div>
        {drafts.theme !== initial.theme && (
          <div className="settings__preview">
            <p className="settings__hint" role="status">{copy.themePreview(copy.themes[drafts.theme], copy.themes[initial.theme])}</p>
            <Button onClick={() => pickTheme(initial.theme)}>{copy.themeCancel}</Button>
          </div>
        )}
      </fieldset>

      <fieldset className={cardClass({}, 'settings__card')}>
        <SectionTitle as="legend" className="settings__legend">{copy.billing}</SectionTitle>
        <Field label={copy.graceDays} hint={copy.graceDaysHint} error={errorOf('grace_days', drafts.grace_days)}>
          {(props) => (
            <Input
              {...props}
              type="text"
              inputMode="numeric"
              value={drafts.grace_days}
              onChange={(e) => setDrafts({ ...drafts, grace_days: e.target.value })}
            />
          )}
        </Field>
        <Field
          label={copy.reminderEveryDays}
          hint={copy.reminderEveryDaysHint}
          error={errorOf('reminder_every_days', drafts.reminder_every_days)}
        >
          {(props) => (
            <Input
              {...props}
              type="text"
              inputMode="numeric"
              value={drafts.reminder_every_days}
              onChange={(e) => setDrafts({ ...drafts, reminder_every_days: e.target.value })}
            />
          )}
        </Field>
      </fieldset>

      <fieldset className={cardClass({}, 'settings__card')}>
        <SectionTitle as="legend" className="settings__legend">{copy.channels}</SectionTitle>
        <p className="settings__hint">{copy.email}</p>
        <CheckRow>
          <input
            type="checkbox"
            checked={drafts.whatsapp}
            onChange={(e) => setDrafts({ ...drafts, whatsapp: e.target.checked })}
          />
          <span>{copy.whatsapp}</span>
        </CheckRow>
        <CheckRow>
          <input
            type="checkbox"
            checked={drafts.summary_email}
            onChange={(e) => setDrafts({ ...drafts, summary_email: e.target.checked })}
          />
          <span>{copy.summaryEmail}</span>
        </CheckRow>
        <p className="settings__hint">{copy.summaryEmailHint}</p>
      </fieldset>

      <fieldset className={cardClass({}, 'settings__card')}>
        <SectionTitle as="legend" className="settings__legend">{copy.bank}</SectionTitle>
        <p className="settings__hint">{copy.bankHint}</p>
        <Field label={copy.bankName} error={bankError('bank')}>
          {(props) => (
            <Input
              {...props}
              type="text"
              maxLength={200}
              value={drafts.bank.bank}
              onChange={(e) => setBank('bank', e.target.value)}
            />
          )}
        </Field>
        <Field label={copy.accountType} error={bankError('account_type')}>
          {(props) => (
            <Select
              {...props}
              value={drafts.bank.account_type}
              onChange={(e) => setBank('account_type', e.target.value)}
            >
              <option value="">{copy.choose}</option>
              {ACCOUNT_TYPES.map((type) => (
                <option key={type} value={type}>
                  {type}
                </option>
              ))}
            </Select>
          )}
        </Field>
        <Field label={copy.holder} error={bankError('holder')}>
          {(props) => (
            <Input
              {...props}
              type="text"
              maxLength={200}
              value={drafts.bank.holder}
              onChange={(e) => setBank('holder', e.target.value)}
            />
          )}
        </Field>
        <Field label={copy.rut} error={bankError('rut')}>
          {(props) => (
            <Input
              {...props}
              type="text"
              autoComplete="off"
              value={drafts.bank.rut}
              onChange={(e) => setBank('rut', e.target.value)}
            />
          )}
        </Field>
        <Field label={copy.number} error={bankError('number')}>
          {(props) => (
            <Input
              {...props}
              type="text"
              inputMode="numeric"
              autoComplete="off"
              value={drafts.bank.number}
              onChange={(e) => setBank('number', e.target.value)}
            />
          )}
        </Field>
        <Field label={copy.bankEmail} error={bankError('email')}>
          {(props) => (
            <Input
              {...props}
              type="email"
              value={drafts.bank.email}
              onChange={(e) => setBank('email', e.target.value)}
            />
          )}
        </Field>
      </fieldset>

      <fieldset className={cardClass({}, 'settings__card')} id="privacidad">
        <SectionTitle as="legend" className="settings__legend">{copy.privacy}</SectionTitle>
        <p className="settings__hint">{copy.privacyHint}</p>
        {!settings.privacy && settings.privacy_from_terms && <p className="settings__hint">{copy.privacyFromTerms}</p>}
        <Field label={copy.privacyLegalName} error={privacyError('legal_name')}>
          {(props) => (
            <Input
              {...props}
              type="text"
              maxLength={200}
              autoComplete="organization"
              value={drafts.privacy.legal_name}
              onChange={(e) => setPrivacy('legal_name', e.target.value)}
            />
          )}
        </Field>
        <Field label={copy.privacyRut} error={privacyError('rut')}>
          {(props) => (
            <Input
              {...props}
              type="text"
              autoComplete="off"
              value={drafts.privacy.rut}
              onChange={(e) => setPrivacy('rut', e.target.value)}
            />
          )}
        </Field>
        <Field label={copy.privacyEmail} error={privacyError('email')}>
          {(props) => (
            <Input
              {...props}
              type="email"
              value={drafts.privacy.email}
              onChange={(e) => setPrivacy('email', e.target.value)}
            />
          )}
        </Field>
        <Field label={copy.privacyAddress} error={privacyError('address')}>
          {(props) => (
            <Input
              {...props}
              type="text"
              maxLength={200}
              autoComplete="street-address"
              value={drafts.privacy.address}
              onChange={(e) => setPrivacy('address', e.target.value)}
            />
          )}
        </Field>
        {settings.privacy && (
          <Link to="/privacidad" target="_blank" className="tap-link settings__link">
            {copy.privacyView}
          </Link>
        )}
      </fieldset>

      {save.error && (
        <Banner tone="error">
          {Object.keys(errors).length > 0 ? copy.invalid : copy.failed}
        </Banner>
      )}
      {saved && (
        <Banner tone="done">
          {copy.saved}
        </Banner>
      )}
      <div className="settings__actions settings__actions--sticky">
        <Button type="submit" variant="primary" disabled={save.isPending} busy={save.isPending}>
          {save.isPending ? copy.working : copy.submit}
        </Button>
      </div>
    </form>
  )
}

/** A theme as it looks: its name, the hero card, a button and the paid and overdue
 * pills, in the theme's own colours whatever the page wears. */
function ThemePreview({ theme }: { theme: Theme }) {
  const sample = copy.themeSample
  return (
    <span className="theme-preview" data-theme={theme}>
      <span className="theme-preview__head">
        <span className="theme-preview__name">{copy.themes[theme]}</span>
        {theme === DEFAULT_THEME && <span className="theme-preview__default">{copy.themeDefault}</span>}
      </span>
      <span className="theme-preview__hero" aria-hidden="true">
        <span className="theme-preview__hero-label">{sample.collected}</span>
        <span className="theme-preview__hero-figure">{sample.figure}</span>
      </span>
      <span className="theme-preview__row" aria-hidden="true">
        <span className="theme-preview__pill theme-preview__pill--paid">{sample.paid}</span>
        <span className="theme-preview__pill theme-preview__pill--overdue">{sample.overdue}</span>
        <span className="theme-preview__button">{sample.action}</span>
      </span>
    </span>
  )
}

/**
 * "Cómo se llama tu lugar" and the other two (#344): each a select of the words Rakin
 * knows how to agree with. Under them, one button per activity whose preset brings other
 * words, which fills the selects with them; "Guardar" saves them with the page.
 */
function VocabularyFields({ words, onChange }: { words: Vocabulary; onChange: (words: Partial<Vocabulary>) => void }) {
  const vocabulary = copy.vocabulary
  const activities = useQuery(activitiesQuery)
  const [suggested, setSuggested] = useState(false)
  const suggestions: { name: string; words: Vocabulary }[] = []
  for (const activity of activities.data ?? []) {
    const theirs = activity.words
    if (!theirs || sameWords(theirs, words) || suggestions.some((s) => sameWords(s.words, theirs))) continue
    suggestions.push({ name: activity.name, words: theirs })
  }
  const pick = (next: Partial<Vocabulary>) => {
    setSuggested(false)
    onChange(next)
  }

  return (
    <>
      <p className="settings__hint">{vocabulary.hint}</p>
      <Field label={vocabulary.place}>
        {(props) => (
          <Select {...props} value={words.place} onChange={(e) => pick({ place: e.target.value as Vocabulary['place'] })}>
            {PLACES.map((key) => (
              <option key={key} value={key}>
                {placeLabel(key)}
              </option>
            ))}
          </Select>
        )}
      </Field>
      <Field label={vocabulary.members}>
        {(props) => (
          <Select
            {...props}
            value={words.members}
            onChange={(e) => pick({ members: e.target.value as Vocabulary['members'] })}
          >
            {MEMBERS.map((key) => (
              <option key={key} value={key}>
                {membersLabel(key)}
              </option>
            ))}
          </Select>
        )}
      </Field>
      <Field label={vocabulary.coach}>
        {(props) => (
          <Select {...props} value={words.coach} onChange={(e) => pick({ coach: e.target.value as Vocabulary['coach'] })}>
            {COACHES.map((key) => (
              <option key={key} value={key}>
                {coachLabel(key)}
              </option>
            ))}
          </Select>
        )}
      </Field>
      {suggestions.length > 0 && (
        <div className="settings__preview" role="group" aria-label={vocabulary.suggestionsLabel}>
          {suggestions.map((suggestion) => (
            <Button
              key={suggestion.name}
              onClick={() => {
                onChange(suggestion.words)
                setSuggested(true)
              }}
            >
              {vocabulary.suggest(suggestion.name)}
            </Button>
          ))}
        </div>
      )}
      {suggested && (
        <p className="settings__hint" role="status">
          {vocabulary.suggested}
        </p>
      )}
    </>
  )
}
