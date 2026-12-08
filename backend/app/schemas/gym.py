"""The gym's own settings: profile, timezone, grace days, reminders, channels, bank details
and the data its privacy notice names.

`name` and `timezone` are columns on `gym`; the rest live as keys of `gym.settings`
beside the grading scheme and custom fields, which this API leaves alone. A key not
yet stored reads as its default, so a new gym answers with a complete document.

The bank details are what a student is shown on their page to pay by transfer, so the
RUT is normalised like any other (`76123456-0`).

The privacy details (#168) are who answers for the members' data under Ley 21.719, the
gym as controller: its legal name and RUT, an email for data requests and, if it
wants, an address. The public notice (`app.api.privacy`) is a template filled in with
them, and the join link works only once they are set. They are replaced whole and
cannot be cleared; each save records the gym's today as `updated_on`, the notice's
"last updated".

`summary_email` (#507) is whether the titular gets Resumen del mes by email on the
first days of each month; on until turned off.

The vocabulary (#344, `app.domain.vocabulary`) is what the screens call the gym, its
members and its coach. Saved here it is the owner's pick (`by_hand`), and no activity
added later changes it.
"""

from collections.abc import Mapping
from datetime import date
from typing import Annotated, Any, Literal
from zoneinfo import available_timezones

from pydantic import (
    AfterValidator,
    BaseModel,
    ConfigDict,
    Field,
    StrictBool,
    StrictInt,
    StringConstraints,
    model_validator,
)

from app.domain.membership import DEFAULT_GRACE_DAYS
from app.domain.vocabulary import Vocabulary, vocabulary_of
from app.schemas.people import Email, Name, Rut
from app.schemas.theme import Theme

# Overdue reminders go out on the due date, then every this many days (docs/technical.md).
DEFAULT_REMINDER_EVERY_DAYS = 3

_TIMEZONES = frozenset(available_timezones())
# In order, for a select of them (the platform's panel, #437).
TIMEZONES = tuple(sorted(_TIMEZONES))


def _timezone(value: str) -> str:
    if value not in _TIMEZONES:
        raise ValueError("not an IANA timezone")
    return value


Timezone = Annotated[str, AfterValidator(_timezone)]
GraceDays = Annotated[StrictInt, Field(ge=0, le=60)]
ReminderEveryDays = Annotated[StrictInt, Field(ge=1, le=30)]
Text = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=200)]
# Banks print account numbers with dashes as often as without; keep what the gym typed.
AccountNumber = Annotated[
    str, StringConstraints(strip_whitespace=True, pattern=r"^[0-9][0-9-]{2,28}[0-9]$")
]
AccountType = Literal["Cuenta Corriente", "Cuenta Vista", "Cuenta RUT", "Cuenta de Ahorro"]


class BankAccount(BaseModel):
    """Where students transfer to. `email` is the address a transfer notice goes to."""

    model_config = ConfigDict(extra="forbid")

    bank: Text
    account_type: AccountType
    holder: Text
    rut: Rut
    number: AccountNumber
    email: Email | None = None


class Channels(BaseModel):
    """Which channels the gym reaches students on, beside email.

    Email is always on: it is the system of record and carries the magic links.
    `whatsapp` turns on the `wa.me` reminder links on the admin's lists.
    """

    model_config = ConfigDict(extra="forbid")

    whatsapp: StrictBool = True


class Privacy(BaseModel):
    """What the gym's privacy notice says of it, as the controller of its members' data."""

    model_config = ConfigDict(extra="forbid")

    legal_name: Text
    rut: Rut
    # Where people send requests about their data.
    email: Email
    address: Text | None = None


class StoredPrivacy(Privacy):
    """`Privacy` as stored, with the gym's today when it was last saved."""

    updated_on: date


class PrivacyFromTerms(BaseModel):
    """The razón social and RUT of the terms the titular accepted (#577), which
    Privacidad starts from while the gym has saved none of its own."""

    legal_name: str
    rut: str


class GymSettings(BaseModel):
    name: str
    # The gym's address in URLs; set when the gym is created, not editable here.
    slug: str
    # Where it is served, as the address bar shows it: `academia-sur.rakin.app` (#177).
    web_address: str
    timezone: str
    # The colours the gym's pages wear (#199): a column, not a settings key, since the
    # sign-in pages read it before anyone signs in.
    theme: Theme
    # Where the gym's logo is (`app.logos.logo_path`), `<logo>/<variant>`; None with none.
    # Changed by its own endpoints, `PUT` and `DELETE /api/gym/logo` (#223).
    logo: str | None
    grace_days: int
    reminder_every_days: int
    channels: Channels
    bank_account: BankAccount | None
    privacy: StoredPrivacy | None
    # While `privacy` is unset, what the titular's latest acceptance in the app says
    # (`app.api.terms.accepted_identity`); never saved by being read. None otherwise.
    privacy_from_terms: PrivacyFromTerms | None = None
    vocabulary: Vocabulary
    # Resumen del mes by email to the titular (#507).
    summary_email: bool

    @classmethod
    def from_row(
        cls,
        name: str,
        slug: str,
        web_address: str,
        timezone: str,
        theme: Theme,
        logo: str | None,
        settings: Mapping[str, Any],
    ) -> "GymSettings":
        return cls(
            name=name,
            slug=slug,
            web_address=web_address,
            timezone=timezone,
            theme=theme,
            logo=logo,
            grace_days=settings.get("grace_days", DEFAULT_GRACE_DAYS),
            reminder_every_days=settings.get("reminder_every_days", DEFAULT_REMINDER_EVERY_DAYS),
            channels=settings.get("channels", {}),
            bank_account=settings.get("bank_account"),
            privacy=settings.get("privacy"),
            vocabulary=vocabulary_of(settings),
            summary_email=summary_email_on(settings),
        )


def summary_email_on(settings: Mapping[str, Any] | None) -> bool:
    """Whether a `gym.settings` document has Resumen del mes emailed (#507): yes unless
    turned off."""
    return (settings or {}).get("summary_email") is not False


# The `gym.settings` keys this API owns; any other key there is left as it is.
SETTINGS_KEYS = (
    "grace_days",
    "reminder_every_days",
    "channels",
    "bank_account",
    "privacy",
    "vocabulary",
    "summary_email",
)


class GymSettingsUpdate(BaseModel):
    """Only the fields sent change. `channels`, `bank_account`, `privacy` and
    `vocabulary` are replaced whole; `null` clears the bank details. The rest cannot be null."""

    model_config = ConfigDict(extra="forbid")

    name: Name | None = None
    timezone: Timezone | None = None
    theme: Theme | None = None
    grace_days: GraceDays | None = None
    reminder_every_days: ReminderEveryDays | None = None
    channels: Channels | None = None
    bank_account: BankAccount | None = None
    privacy: Privacy | None = None
    vocabulary: Vocabulary | None = None
    summary_email: StrictBool | None = None

    @model_validator(mode="after")
    def _only_bank_account_is_cleared(self) -> "GymSettingsUpdate":
        cleared = {f for f in self.model_fields_set if getattr(self, f) is None}
        if cleared - {"bank_account"}:
            raise ValueError(f"{', '.join(sorted(cleared - {'bank_account'}))} cannot be null")
        return self
