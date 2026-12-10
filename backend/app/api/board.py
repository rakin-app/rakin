"""Directiva y equipo (#312): the gym's officers on the student page, and the contact
each officer chooses to show.

docs/design/expenses-and-officers.md, sections 8 and 9:

- `GET /api/me/board`: for anyone signed in to the gym, its members first. The current
  holders of its public roles, each with their name and those roles, and a phone or an
  email only where they shared it; the public roles nobody holds today. Its own schema
  (`app.schemas.board.Board`), never the staff list with fields removed: no ids, RUT,
  permissions or terms. Ended and future appointments are not shown, nor archived roles.
- `GET /api/me/appointments`: the signed-in person's own appointments that hold today or
  from a later day, for Ajustes > Cuenta to offer the choice.
- `PUT /api/me/appointments/{id}/contact`: their choice for one of them, email, phone
  or nothing, through `set_public_contact` (migration 0100), which takes only their own.
  Nobody publishes someone else's contact: Equipo may only clear it (#311). A contact
  the gym does not have for them is refused (409), since showing it would show nothing.
"""

import uuid
from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, Response, status
from sqlalchemy import text

from app.permissions import CURRENT_APPOINTMENT
from app.schemas.board import Board, ContactChoice, MyAppointment, MyAppointments, Officer
from app.tenancy import Tenant, TenantSession, current_tenant

router = APIRouter(prefix="/api/me", tags=["me"])

Acting = Annotated[Tenant, Depends(current_tenant)]

NOT_FOUND = HTTPException(status.HTTP_404_NOT_FOUND, "no such appointment of yours")
NO_EMAIL = HTTPException(status.HTTP_409_CONFLICT, "no_email")
NO_PHONE = HTTPException(status.HTTP_409_CONFLICT, "no_phone")

# Each live public role of the gym, with each of its holders today if any: in the gym's
# order of roles, then by name. Rakin's own roles (`system`) are never public. A holder
# is joined to their `gym_person` row inside the outer join, so one without it could
# only leave the role vacant, never an officer with no name.
BOARD = f"""
    SELECT t.name AS title_name, st.person_id, gp.name, st.public_contact, gp.email, gp.phone
    FROM gym_title t
    JOIN gym g ON g.id = t.gym_id
    LEFT JOIN (
        staff_title st JOIN gym_person gp ON gp.gym_id = st.gym_id AND gp.person_id = st.person_id
    ) ON st.title_id = t.id AND st.gym_id = t.gym_id AND {CURRENT_APPOINTMENT}
    WHERE t.public AND t.archived_at IS NULL AND t.system IS NULL
    ORDER BY t.sort, lower(t.name), t.id, lower(gp.name), st.person_id
"""

MINE = """
    SELECT st.id, t.name AS title_name, t.public, st.starts_on, st.ends_on, st.public_contact
    FROM staff_title st
    JOIN gym_title t ON t.id = st.title_id
    JOIN gym g ON g.id = st.gym_id
    WHERE st.person_id = :me
      AND (st.ends_on IS NULL OR st.ends_on > (now() AT TIME ZONE g.timezone)::date)
      AND st.ends_on IS DISTINCT FROM st.starts_on
    ORDER BY st.starts_on, t.sort, lower(t.name), st.id
"""

CONTACTS = "SELECT email, phone FROM gym_person WHERE person_id = :me"


@router.get("/board")
async def my_board(tenant: Acting, session: TenantSession) -> Board:
    """The gym's officers as its members see them: who holds each public role today."""
    officers: dict[uuid.UUID, Officer] = {}
    vacant: list[str] = []
    for row in await session.execute(text(BOARD)):
        if row.person_id is None:
            vacant.append(row.title_name)
            continue
        officer = officers.setdefault(
            row.person_id, Officer(name=row.name, titles=[], email=None, phone=None)
        )
        if row.title_name not in officer.titles:
            officer.titles.append(row.title_name)
        if row.public_contact == "email" and row.email:
            officer.email = row.email
        if row.public_contact == "phone" and row.phone:
            officer.phone = row.phone
    return Board(officers=list(officers.values()), vacant=vacant)


@router.get("/appointments")
async def my_appointments(tenant: Acting, session: TenantSession) -> MyAppointments:
    """The signed-in person's appointments from today on, and which contacts they have."""
    rows = await session.execute(text(MINE), {"me": tenant.person_id})
    contacts = (await session.execute(text(CONTACTS), {"me": tenant.person_id})).one_or_none()
    return MyAppointments(
        appointments=[MyAppointment.model_validate(row, from_attributes=True) for row in rows],
        has_email=bool(contacts and contacts.email),
        has_phone=bool(contacts and contacts.phone),
    )


@router.put("/appointments/{appointment_id}/contact", status_code=status.HTTP_204_NO_CONTENT)
async def choose_contact(
    appointment_id: uuid.UUID, body: ContactChoice, tenant: Acting, session: TenantSession
) -> Response:
    """Show their email, their phone or nothing with one of their own appointments."""
    mine = await session.scalar(
        text("SELECT EXISTS (SELECT FROM staff_title WHERE id = :id AND person_id = :me)"),
        {"id": appointment_id, "me": tenant.person_id},
    )
    if not mine:
        raise NOT_FOUND
    if body.public_contact is not None:
        contacts = (await session.execute(text(CONTACTS), {"me": tenant.person_id})).one_or_none()
        if body.public_contact == "email" and not (contacts and contacts.email):
            raise NO_EMAIL
        if body.public_contact == "phone" and not (contacts and contacts.phone):
            raise NO_PHONE
    found = await session.scalar(
        text("SELECT set_public_contact(:id, :contact)"),
        {"id": appointment_id, "contact": body.public_contact},
    )
    if not found:
        raise NOT_FOUND
    return Response(status_code=status.HTTP_204_NO_CONTENT)
