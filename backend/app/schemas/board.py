"""Directiva y equipo (#312): the gym's officers, as its members see them, and the
contact each officer chooses to show with their appointments.

docs/design/expenses-and-officers.md, sections 8 and 9. What members see is its own
answer with a fixed set of fields, never the staff list with fields removed: a name,
the public roles held today, and a phone or an email only where that officer shared it.
No ids, no RUT, no permissions, no terms.
"""

import uuid
from datetime import date

from pydantic import BaseModel, ConfigDict

from app.schemas.staff import PublicContact


class Officer(BaseModel):
    """Someone holding one or more of the gym's public roles today."""

    model_config = ConfigDict(extra="forbid")

    name: str
    # The roles' names today, in the gym's order.
    titles: list[str]
    # Only when they chose to show it, on one of those appointments, and the gym has it.
    email: str | None
    phone: str | None


class Board(BaseModel):
    """The student page's "Directiva y equipo". `vacant`: the public roles nobody holds
    today ("sin designar"). Empty `officers`: the page shows no card."""

    model_config = ConfigDict(extra="forbid")

    officers: list[Officer]
    vacant: list[str]


class MyAppointment(BaseModel):
    """One of the signed-in person's own appointments that holds today or from a later
    day, with the contact they show with it. `public`: whether members see the role."""

    id: uuid.UUID
    title_name: str
    public: bool
    starts_on: date
    ends_on: date | None
    public_contact: PublicContact | None


class MyAppointments(BaseModel):
    """What Ajustes > Cuenta offers to share: their appointments, and which of their
    contacts the gym has, since a contact it does not have cannot be shown."""

    appointments: list[MyAppointment]
    has_email: bool
    has_phone: bool


class ContactChoice(BaseModel):
    """What to show with an appointment: their email, their phone, or nothing."""

    model_config = ConfigDict(extra="forbid")

    public_contact: PublicContact | None
