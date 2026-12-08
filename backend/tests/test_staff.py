"""Staff management (#62, #311): invite someone to the gym's roles, revoke them.

The owner manages everyone but themselves; an admin manages coaches only. The
appointments, roles and history of Equipo are `tests/test_equipo.py`'s.
"""

import dataclasses
import uuid
from collections.abc import Iterator
from typing import Any

import pytest
from fastapi.testclient import TestClient

from app.integrations.mailer import Email, MailDeliveryError
from app.main import create_app
from app.permissions import ACADEMIA, preset_title_id
from tests.auth import FakeAuth, as_gym
from tests.conftest import make_settings, require_test_database_url
from tests.ids import random_rut, unique_slug
from tests.pg import Database, migrate, run, seed_gym, seeded_owner, throwaway_database
from tests.test_guardians import add_person
from tests.test_people import new_phone
from tests.test_proofs import RecordingMailer, sent_notices

pytestmark = pytest.mark.postgres


@pytest.fixture(scope="module")
def db() -> Iterator[Database]:
    with throwaway_database(require_test_database_url()) as database:
        migrate(database)
        yield database


@pytest.fixture(scope="module")
def mailer() -> RecordingMailer:
    return RecordingMailer()


@pytest.fixture(scope="module")
def client(db: Database, mailer: RecordingMailer) -> Iterator[TestClient]:
    app = create_app(make_settings(database_url=db.api_url))
    app.state.integrations = dataclasses.replace(app.state.integrations, mailer=mailer)
    app.add_middleware(FakeAuth)
    with TestClient(app) as c:
        yield c


@pytest.fixture
def gym(db: Database) -> uuid.UUID:
    """A fresh gym per test, so each one's staff list is its own."""
    return seed_gym(db, unique_slug("academia"))


# Today's admin and coach: the Academia preset's roles every gym is created with (0065).
ACADEMIA_KEYS = {"admin": "administrador", "coach": "coach"}


def academia(gym: uuid.UUID, role: str) -> str:
    """The id of the gym's Academia role that `role` ("admin" or "coach") stands for."""
    return str(preset_title_id(gym, ACADEMIA, ACADEMIA_KEYS[role]))


def invite(
    client: TestClient,
    gym: uuid.UUID,
    role: str = "coach",
    by: uuid.UUID | None = None,
    **body: Any,
) -> Any:
    # One email per name: a gym holds each email once.
    name = body.get("name", "Pedro")
    sent = {
        "rut": random_rut(),
        "name": name,
        "email": f"{name.lower()}@example.cl",
        "title_ids": [academia(gym, role)],
    }
    return client.post("/api/staff", json={**sent, **body}, headers=as_gym(gym, by))


def invited(client: TestClient, gym: uuid.UUID, role: str = "coach", **body: Any) -> uuid.UUID:
    response = invite(client, gym, role, **body)
    assert response.status_code == 201, response.text
    return uuid.UUID(response.json()["person_id"])


def staff_of(client: TestClient, gym: uuid.UUID) -> list[tuple[str, str]]:
    response = client.get("/api/staff", headers=as_gym(gym))
    assert response.status_code == 200, response.text
    return [(s["name"], s["role"]) for s in response.json()]


# --- invite ---------------------------------------------------------------------------


def test_an_invite_adds_the_person_with_their_role(client: TestClient, gym: uuid.UUID) -> None:
    phone = new_phone()
    response = invite(client, gym, "admin", phone=phone, name="Carla", email="carla@example.cl")

    assert response.status_code == 201, response.text
    body = response.json()
    assert (body["name"], body["phone"], body["email"], body["role"]) == (
        "Carla",
        phone,
        "carla@example.cl",
        "admin",
    )
    assert [a["title_name"] for a in body["appointments"]] == ["Administrador"]
    invited(client, gym, "coach", name="Beto")
    # The titular first, then everyone by name.
    [owner, *rest] = staff_of(client, gym)
    assert owner[1] == "owner"
    assert rest == [("Beto", "coach"), ("Carla", "admin")]


def test_the_invite_emails_a_sign_in_link_to_the_admin_screens(
    client: TestClient, db: Database, gym: uuid.UUID, mailer: RecordingMailer
) -> None:
    mailer.sent.clear()

    pedro = invited(client, gym, "coach")

    [email] = mailer.sent
    assert email.to == "pedro@example.cl"
    # The owner `seed_gym` made, "owner of <slug>", invited them to the gym of that slug.
    assert email.subject.startswith("owner of academia-")
    assert " te invitó al equipo de academia-" in email.subject
    assert "Hola, Pedro:" in email.text
    # The roles it names, and what they let one do.
    assert "como Coach. Desde ahí podrás agregar alumnos y tomar asistencia." in email.text
    assert "Tu página" not in email.text
    [url] = [line for line in email.text.splitlines() if line.startswith("Entrar: ")]
    assert "/api/auth/callback?token=" in url
    # No `next`: signing in lands on the app's start, the admin screens.
    assert "next=" not in url
    assert email.html is not None and "Entrar a Rakin" in email.html
    assert "Ir a mi página" not in email.html
    assert sent_notices(db, gym)[-1] == ("staff_invite", str(pedro), "sent")


def test_the_invited_person_can_ask_for_a_sign_in_link(
    client: TestClient, db: Database, gym: uuid.UUID
) -> None:
    address = f"{uuid.uuid4().hex[:8]}@example.cl"
    pedro = invited(client, gym, email=address)

    assert signs_in_with(db, address.upper()) == [pedro]


def test_inviting_a_member_keeps_their_record_and_gives_them_the_role(
    client: TestClient, gym: uuid.UUID
) -> None:
    rut = random_rut()
    ana = add_person(client, gym, "Ana", rut=rut)

    response = invite(client, gym, rut=rut, name="Otra", email="ana.coach@example.cl")

    assert response.status_code == 201, response.text
    assert response.json()["person_id"] == ana
    person = client.get(f"/api/people/{ana}", headers=as_gym(gym)).json()
    # Their name as the gym has it; the invite's email, which is the one they sign in with.
    assert (person["name"], person["email"]) == ("Ana", "ana.coach@example.cl")
    assert ("Ana", "coach") in staff_of(client, gym)


def gyms_reached(db: Database, person: uuid.UUID, address: str) -> set[uuid.UUID]:
    """The gyms a sign-in with `address` reaches for `person` (migration 0029)."""
    rows = run(
        db.admin_url,
        lambda c: c.fetch("SELECT gym FROM auth_gyms_of($1, $2) AS gym", person, address),
    )
    return {r["gym"] for r in rows}


def signs_in_with(db: Database, address: str) -> list[uuid.UUID]:
    """Whom a sign-in link asked for at `address` goes to (migration 0005)."""
    rows = run(
        db.admin_url,
        lambda c: c.fetch("SELECT person_id FROM auth_people_by_email($1)", address),
    )
    return [r["person_id"] for r in rows]


def test_someone_known_to_another_gym_gets_the_role_and_the_invites_email(
    client: TestClient, db: Database, gym: uuid.UUID, mailer: RecordingMailer
) -> None:
    other = seed_gym(db, unique_slug("dojo"))
    rut = random_rut()
    elsewhere = add_person(client, other, "Ana", rut=rut)
    address = f"{uuid.uuid4().hex[:8]}@example.cl"
    mailer.sent.clear()

    response = invite(client, gym, rut=rut, name="Ana Pérez", email=address)

    assert response.status_code == 201, response.text
    body = response.json()
    assert (body["person_id"], body["name"], body["email"]) == (elsewhere, "Ana Pérez", address)
    # Nothing in the answer says another gym has them (#146).
    assert "emailed" not in body
    [email] = mailer.sent
    assert email.to == address
    # The address signs in to this gym alone: the other's record does not hold it.
    assert signs_in_with(db, address) == [uuid.UUID(elsewhere)]
    assert gyms_reached(db, uuid.UUID(elsewhere), address) == {gym}
    assert ("Ana Pérez", "coach") in staff_of(client, gym)
    # The other gym still has no staff row for her, nor this gym's email.
    assert ("Ana", "coach") not in staff_of(client, other)
    assert client.get(f"/api/people/{elsewhere}", headers=as_gym(other)).json()["email"] != address


def test_a_member_known_elsewhere_takes_the_invites_email_and_is_invited_there(
    client: TestClient, db: Database, gym: uuid.UUID, mailer: RecordingMailer
) -> None:
    other = seed_gym(db, unique_slug("dojo"))
    rut = random_rut()
    add_person(client, other, "Ana", rut=rut)
    ana = add_person(client, gym, "Ana", rut=rut)
    mailer.sent.clear()

    response = invite(client, gym, rut=rut, email="otra@example.cl")

    assert response.status_code == 201, response.text
    assert (response.json()["person_id"], response.json()["email"]) == (ana, "otra@example.cl")
    [email] = mailer.sent
    assert email.to == "otra@example.cl"


def test_the_invite_stands_when_the_mail_fails(
    client: TestClient,
    db: Database,
    gym: uuid.UUID,
    mailer: RecordingMailer,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    async def refuse(email: Email) -> None:
        raise MailDeliveryError("smtp relay: 421 try later")

    monkeypatch.setattr(mailer, "send", refuse)

    pedro = invited(client, gym)

    assert ("Pedro", "coach") in staff_of(client, gym)
    assert sent_notices(db, gym)[-1] == ("staff_invite", str(pedro), "failed")


def test_an_invite_refuses_someone_already_on_the_staff(client: TestClient, gym: uuid.UUID) -> None:
    rut = random_rut()
    pedro = invited(client, gym, rut=rut)

    response = invite(client, gym, "admin", rut=rut)

    assert response.status_code == 409
    assert response.json()["detail"] == {"code": "already_staff", "person_id": str(pedro)}
    assert ("Pedro", "coach") in staff_of(client, gym)


@pytest.mark.parametrize(
    ("field", "value"),
    [
        ("title_ids", []),
        ("title_ids", ["owner"]),
        ("email", None),
        ("email", "nope"),
        ("phone", "12"),
        ("rut", "1-1"),
    ],
)
def test_an_invite_refuses_what_it_cannot_send(
    client: TestClient, gym: uuid.UUID, field: str, value: Any
) -> None:
    response = invite(client, gym, **{field: value})

    assert response.status_code == 422, response.text
    assert response.json()["detail"][0]["loc"][:2] == ["body", field]


def test_an_invite_without_an_email_is_refused(client: TestClient, gym: uuid.UUID) -> None:
    body = {"rut": random_rut(), "name": "Pedro", "title_ids": [academia(gym, "coach")]}
    response = client.post("/api/staff", json=body, headers=as_gym(gym))
    assert response.status_code == 422


# --- revoke ---------------------------------------------------------------------------


def test_a_revoked_person_loses_the_role_and_keeps_their_record(
    client: TestClient, gym: uuid.UUID
) -> None:
    pedro = invited(client, gym)
    assert client.get("/api/people", headers=as_gym(gym, pedro)).status_code == 200

    response = client.delete(f"/api/staff/{pedro}", headers=as_gym(gym))

    assert response.status_code == 204
    assert ("Pedro", "coach") not in staff_of(client, gym)
    assert client.get("/api/people", headers=as_gym(gym, pedro)).status_code == 403
    assert client.get(f"/api/people/{pedro}", headers=as_gym(gym)).status_code == 200
    # And can be invited again.
    assert invite(client, gym, rut=person_rut(client, gym, pedro)).status_code == 201


def person_rut(client: TestClient, gym: uuid.UUID, person: uuid.UUID) -> str:
    rut: str = client.get(f"/api/people/{person}", headers=as_gym(gym)).json()["rut"]
    return rut


def test_an_invite_needs_no_rut_and_no_phone(client: TestClient, gym: uuid.UUID) -> None:
    address = f"{uuid.uuid4().hex[:8]}@example.cl"
    response = invite(client, gym, rut=None, email=address, name="Sin RUT")
    assert response.status_code == 201, response.text
    assert response.json()["phone"] is None
    # Keyed by the email in this gym: the same email again is the same person.
    again = invite(client, gym, "admin", rut=None, email=address.upper(), name="Otra")
    assert again.status_code == 409
    assert again.json()["detail"]["person_id"] == response.json()["person_id"]


def test_someone_not_on_the_staff_is_not_found(client: TestClient, gym: uuid.UUID) -> None:
    ana = add_person(client, gym, "Ana")
    for response in (
        client.delete(f"/api/staff/{ana}", headers=as_gym(gym)),
        client.delete(f"/api/staff/{uuid.uuid4()}", headers=as_gym(gym)),
    ):
        assert response.status_code == 404


def test_another_gyms_staff_is_not_found(client: TestClient, db: Database, gym: uuid.UUID) -> None:
    other = seed_gym(db, unique_slug("dojo"))
    theirs = invited(client, other)

    assert client.delete(f"/api/staff/{theirs}", headers=as_gym(gym)).status_code == 404
    assert ("Pedro", "coach") in staff_of(client, other)


def test_the_owner_is_never_changed_or_revoked(client: TestClient, gym: uuid.UUID) -> None:
    owner = seeded_owner(gym)
    admin = invited(client, gym, "admin")
    for by in (None, admin):
        headers = as_gym(gym, by)
        appointed = client.post(
            f"/api/staff/{owner}/appointments",
            json={"title_id": academia(gym, "coach")},
            headers=headers,
        )
        revoked = client.delete(f"/api/staff/{owner}", headers=headers)
        assert (appointed.status_code, revoked.status_code) == (403, 403)
    assert staff_of(client, gym)[0][1] == "owner"


# --- who may ----------------------------------------------------------------------------


def test_an_admin_manages_coaches_and_not_admins(client: TestClient, gym: uuid.UUID) -> None:
    admin = invited(client, gym, "admin", name="Carla")
    other_admin = invited(client, gym, "admin", name="Daniel")

    coach = invite(client, gym, "coach", by=admin)
    assert coach.status_code == 201, coach.text
    coach_id = coach.json()["person_id"]
    headers = as_gym(gym, admin)

    assert invite(client, gym, "admin", by=admin).status_code == 403
    promote = client.post(
        f"/api/staff/{coach_id}/appointments",
        json={"title_id": academia(gym, "admin")},
        headers=headers,
    )
    assert promote.status_code == 403
    assert client.delete(f"/api/staff/{other_admin}", headers=headers).status_code == 403
    # Not even themselves: stepping down is the owner's call too.
    assert client.delete(f"/api/staff/{admin}", headers=headers).status_code == 403

    assert client.get("/api/staff", headers=headers).status_code == 200
    assert client.delete(f"/api/staff/{coach_id}", headers=headers).status_code == 204


def test_coaches_and_members_cannot_see_or_manage_the_staff(
    client: TestClient, gym: uuid.UUID
) -> None:
    coach = invited(client, gym)
    member = uuid.UUID(add_person(client, gym, "Ana"))
    for person in (coach, member):
        headers = as_gym(gym, person)
        assert client.get("/api/staff", headers=headers).status_code == 403
        assert invite(client, gym, by=person).status_code == 403
        assert client.delete(f"/api/staff/{coach}", headers=headers).status_code == 403


def test_an_invite_with_a_rut_is_whoever_the_gym_has_under_its_email(
    client: TestClient, db: Database, gym: uuid.UUID
) -> None:
    address = f"{uuid.uuid4().hex[:8]}@example.cl"
    member = client.post(
        "/api/people", json={"name": "Ana", "email": address}, headers=as_gym(gym)
    ).json()["id"]
    rut = random_rut()

    response = invite(client, gym, rut=rut, email=address, name="Ana Coach")

    assert response.status_code == 201, response.text
    assert response.json()["person_id"] == member
    rows = run(
        db.admin_url, lambda c: c.fetch("SELECT rut FROM person WHERE id = $1", uuid.UUID(member))
    )
    assert rows[0]["rut"] == rut


def test_an_invite_refuses_an_email_someone_with_another_rut_has(
    client: TestClient, gym: uuid.UUID
) -> None:
    address = f"{uuid.uuid4().hex[:8]}@example.cl"
    member = client.post(
        "/api/people",
        json={"name": "Ana", "rut": random_rut(), "email": address},
        headers=as_gym(gym),
    ).json()["id"]

    response = invite(client, gym, rut=random_rut(), email=address, name="Otro")

    assert response.status_code == 409
    assert response.json()["detail"] == {"code": "email_in_gym", "person_id": member}
    assert ("Otro", "coach") not in staff_of(client, gym)


# --- not yet signed in, and "Reenviar invitación" (#576) ---------------------------------


def signs_in(db: Database, gym: uuid.UUID, person: uuid.UUID) -> None:
    """A session of `person` in `gym`, as a redeemed sign-in link writes it."""
    run(
        db.admin_url,
        lambda c: c.execute(
            "INSERT INTO auth_session (token_hash, person_id, gym_id, expires_at)"
            " VALUES ($1, $2, $3, now() + interval '1 day')",
            uuid.uuid4().bytes * 2,
            person,
            gym,
        ),
    )


def signed_in(client: TestClient, gym: uuid.UUID, person: uuid.UUID) -> bool:
    response = client.get("/api/staff", headers=as_gym(gym))
    assert response.status_code == 200, response.text
    [found] = [s for s in response.json() if s["person_id"] == str(person)]
    return bool(found["signed_in"])


def test_an_invite_reads_as_pending_until_their_first_sign_in_there(
    client: TestClient, db: Database, gym: uuid.UUID
) -> None:
    rut = random_rut()
    pedro = invited(client, gym, rut=rut, email=f"{uuid.uuid4().hex[:8]}@example.cl")
    other = seed_gym(db, unique_slug("dojo"))
    # The same person, by their RUT, on another gym's team.
    assert invited(client, other, rut=rut, email=f"{uuid.uuid4().hex[:8]}@example.cl") == pedro
    assert not signed_in(client, gym, pedro)

    signs_in(db, other, pedro)
    # A session elsewhere is not one here.
    assert (signed_in(client, gym, pedro), signed_in(client, other, pedro)) == (False, True)
    signs_in(db, gym, pedro)
    assert signed_in(client, gym, pedro)


def test_resending_emails_the_invite_again_with_a_new_link(
    client: TestClient, db: Database, gym: uuid.UUID, mailer: RecordingMailer
) -> None:
    pedro = invited(client, gym, "coach")
    mailer.sent.clear()

    response = client.post(f"/api/staff/{pedro}/resend", headers=as_gym(gym))

    assert response.status_code == 204, response.text
    [email] = mailer.sent
    assert email.to == "pedro@example.cl"
    assert " te invitó al equipo de academia-" in email.subject
    assert "como Coach. Desde ahí podrás agregar alumnos y tomar asistencia." in email.text
    assert any(line.startswith("Entrar: ") for line in email.text.splitlines())
    assert [n for n in sent_notices(db, gym) if n[1] == str(pedro)] == [
        ("staff_invite", str(pedro), "sent"),
        ("staff_invite", str(pedro), "sent"),
    ]


def test_resending_is_refused_once_they_have_signed_in(
    client: TestClient, db: Database, gym: uuid.UUID, mailer: RecordingMailer
) -> None:
    pedro = invited(client, gym)
    signs_in(db, gym, pedro)
    mailer.sent.clear()

    assert client.post(f"/api/staff/{pedro}/resend", headers=as_gym(gym)).status_code == 409
    assert mailer.sent == []


def test_resending_follows_who_may_manage_whom(
    client: TestClient, gym: uuid.UUID, mailer: RecordingMailer
) -> None:
    admin = invited(client, gym, "admin", name="Carla")
    other_admin = invited(client, gym, "admin", name="Daniel")
    coach = invited(client, gym, "coach", name="Beto")
    owner = seeded_owner(gym)
    mailer.sent.clear()

    def resend(person: uuid.UUID, by: uuid.UUID | None) -> int:
        status: int = client.post(
            f"/api/staff/{person}/resend", headers=as_gym(gym, by)
        ).status_code
        return status

    assert resend(other_admin, admin) == 403
    assert resend(owner, admin) == 403
    assert resend(owner, None) == 403
    # Without `team_manage`, nothing at all.
    assert resend(coach, coach) == 403
    assert resend(uuid.uuid4(), None) == 404
    assert mailer.sent == []
    assert resend(coach, admin) == 204
    assert resend(other_admin, None) == 204
    assert [e.to for e in mailer.sent] == ["beto@example.cl", "daniel@example.cl"]


def test_resending_is_refused_with_no_email_to_send_it_to(
    client: TestClient, db: Database, gym: uuid.UUID, mailer: RecordingMailer
) -> None:
    pedro = invited(client, gym)
    run(
        db.admin_url,
        lambda c: c.execute(
            "UPDATE gym_person SET email = NULL WHERE gym_id = $1 AND person_id = $2", gym, pedro
        ),
    )
    mailer.sent.clear()

    response = client.post(f"/api/staff/{pedro}/resend", headers=as_gym(gym))

    assert response.status_code == 409
    assert response.json()["detail"] == "they have no email to send it to"
    assert mailer.sent == []
