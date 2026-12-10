"""Directiva y equipo (#312): the gym's officers as its members see them.

docs/design/expenses-and-officers.md, sections 8 and 9: the student page lists the
current holders of the gym's public roles, by name and roles, with a phone or an email
only where that officer chose to share it, in their own Mi cuenta. Its answer is its own
schema; nobody publishes someone else's contact.
"""

import uuid
from collections.abc import Iterator
from datetime import timedelta
from typing import Any

import pytest
from fastapi.testclient import TestClient

from app.main import create_app
from tests.auth import FakeAuth, as_gym
from tests.conftest import make_settings, require_test_database_url
from tests.ids import random_rut, unique_slug
from tests.pg import Database, migrate, seed_gym, seeded_today, throwaway_database
from tests.test_equipo import academia, add_club, admin, appoint, person_in

pytestmark = pytest.mark.postgres


@pytest.fixture(scope="module")
def db() -> Iterator[Database]:
    with throwaway_database(require_test_database_url()) as database:
        migrate(database)
        yield database


@pytest.fixture(scope="module")
def client(db: Database) -> Iterator[TestClient]:
    app = create_app(make_settings(database_url=db.api_url))
    app.add_middleware(FakeAuth)
    with TestClient(app) as c:
        yield c


@pytest.fixture
def gym(db: Database) -> uuid.UUID:
    return seed_gym(db, unique_slug("directiva"))


def officer(db: Database, gym: uuid.UUID) -> tuple[uuid.UUID, dict[str, str]]:
    """Someone in `gym` with an email, a phone and a RUT on record, on no role yet."""
    person = person_in(db, gym)
    record = {
        "email": f"o{person.hex[:10]}@example.cl",
        "phone": f"+5699{person.int % 10**7:07d}",
        "rut": random_rut(),
    }
    admin(
        db,
        "UPDATE gym_person SET email = $2, phone = $3, rut = $4 WHERE person_id = $1",
        person,
        record["email"],
        record["phone"],
        record["rut"],
    )
    name = admin(db, "SELECT name FROM gym_person WHERE person_id = $1", person)[0]["name"]
    return person, {**record, "name": name}


def board(client: TestClient, gym: uuid.UUID, by: uuid.UUID) -> Any:
    response = client.get("/api/me/board", headers=as_gym(gym, by))
    assert response.status_code == 200, response.text
    return response.json()


def held(client: TestClient, gym: uuid.UUID, person: uuid.UUID) -> list[Any]:
    response = client.get("/api/me/appointments", headers=as_gym(gym, person))
    assert response.status_code == 200, response.text
    return response.json()["appointments"]  # type: ignore[no-any-return]


def choose(
    client: TestClient, gym: uuid.UUID, person: uuid.UUID, appointment: str, contact: str | None
) -> Any:
    return client.put(
        f"/api/me/appointments/{appointment}/contact",
        json={"public_contact": contact},
        headers=as_gym(gym, person),
    )


def test_a_member_sees_a_public_roles_holder_and_not_a_private_roles(
    client: TestClient, db: Database, gym: uuid.UUID
) -> None:
    coach, coach_record = officer(db, gym)
    boss, boss_record = officer(db, gym)
    assert appoint(client, gym, coach, academia(gym, "coach")).status_code == 201
    assert appoint(client, gym, boss, academia(gym, "administrador")).status_code == 201
    member = person_in(db, gym)

    response = client.get("/api/me/board", headers=as_gym(gym, member))

    assert response.json() == {
        "officers": [
            {"name": coach_record["name"], "titles": ["Coach"], "email": None, "phone": None}
        ],
        "vacant": [],
    }
    # Its own answer: nobody's id, RUT, email or phone, and nothing of the private role.
    for person, record in ((coach, coach_record), (boss, boss_record)):
        for value in (str(person), person.hex, record["rut"], record["email"], record["phone"]):
            assert value not in response.text
    assert boss_record["name"] not in response.text
    assert "Administrador" not in response.text


def test_a_phone_shows_only_after_its_officer_turns_it_on(
    client: TestClient, db: Database, gym: uuid.UUID
) -> None:
    coach, record = officer(db, gym)
    assert appoint(client, gym, coach, academia(gym, "coach")).status_code == 201
    member = person_in(db, gym)
    (appointment,) = held(client, gym, coach)
    assert appointment["public"] is True
    assert appointment["public_contact"] is None
    assert board(client, gym, member)["officers"][0]["phone"] is None

    assert choose(client, gym, coach, appointment["id"], "phone").status_code == 204

    (shown,) = board(client, gym, member)["officers"]
    assert shown == {
        "name": record["name"],
        "titles": ["Coach"],
        "email": None,
        "phone": record["phone"],
    }
    assert record["email"] not in str(shown)
    assert held(client, gym, coach)[0]["public_contact"] == "phone"
    log = admin(
        db,
        "SELECT actor_id, person_id, detail FROM audit_event"
        " WHERE gym_id = $1 AND action = 'appointment_corrected'",
        gym,
    )
    assert [(r["actor_id"], r["person_id"]) for r in log] == [(coach, coach)]

    assert choose(client, gym, coach, appointment["id"], None).status_code == 204
    assert board(client, gym, member)["officers"][0]["phone"] is None


def test_nobody_publishes_someone_elses_contact(
    client: TestClient, db: Database, gym: uuid.UUID
) -> None:
    coach, _ = officer(db, gym)
    assert appoint(client, gym, coach, academia(gym, "coach")).status_code == 201
    (appointment,) = held(client, gym, coach)
    member = person_in(db, gym)

    # Not the titular through Equipo, which only clears it…
    response = client.patch(
        f"/api/staff/{coach}/appointments/{appointment['id']}",
        json={"public_contact": "phone"},
        headers=as_gym(gym),
    )
    assert response.status_code == 422, response.text
    # …nor anyone through the officer's own endpoint.
    for someone in (member, None):
        response = client.put(
            f"/api/me/appointments/{appointment['id']}/contact",
            json={"public_contact": "phone"},
            headers=as_gym(gym, someone),
        )
        assert response.status_code == 404, response.text
    assert held(client, gym, coach)[0]["public_contact"] is None

    # The team may still clear one the officer shared.
    assert choose(client, gym, coach, appointment["id"], "email").status_code == 204
    response = client.patch(
        f"/api/staff/{coach}/appointments/{appointment['id']}",
        json={"public_contact": None},
        headers=as_gym(gym),
    )
    assert response.status_code == 204, response.text
    assert held(client, gym, coach)[0]["public_contact"] is None


def test_a_contact_the_gym_does_not_have_is_refused(
    client: TestClient, db: Database, gym: uuid.UUID
) -> None:
    coach = person_in(db, gym)
    assert appoint(client, gym, coach, academia(gym, "coach")).status_code == 201
    answer = client.get("/api/me/appointments", headers=as_gym(gym, coach)).json()
    assert (answer["has_email"], answer["has_phone"]) == (False, False)

    response = choose(client, gym, coach, answer["appointments"][0]["id"], "phone")

    assert response.status_code == 409
    assert response.json()["detail"] == "no_phone"


def test_a_term_that_ends_the_day_it_starts_takes_no_contact(
    client: TestClient, db: Database, gym: uuid.UUID
) -> None:
    # Such a term grants nothing (0071; one ended on the day it started): it is not in
    # its holder's list, and the function that sets a contact agrees and refuses it.
    coach, _ = officer(db, gym)
    day = seeded_today() + timedelta(days=7)
    response = appoint(client, gym, coach, academia(gym, "coach"), starts_on=day)
    assert response.status_code == 201, response.text
    (appointment,) = held(client, gym, coach)
    admin(db, "UPDATE staff_title SET ends_on = starts_on WHERE id = $1", appointment["id"])
    assert held(client, gym, coach) == []

    response = choose(client, gym, coach, appointment["id"], "phone")

    assert response.status_code == 404, response.text
    stored = admin(db, "SELECT public_contact FROM staff_title WHERE id = $1", appointment["id"])
    assert stored[0]["public_contact"] is None


def test_only_current_appointments_show_and_a_vacant_public_role_says_so(
    client: TestClient, db: Database, gym: uuid.UUID
) -> None:
    roles = add_club(client, gym)
    today = seeded_today()
    president, president_record = officer(db, gym)
    later, later_record = officer(db, gym)
    gone, gone_record = officer(db, gym)
    for role in ("Presidente", "Tesorero", "Director"):
        response = client.patch(
            f"/api/titles/{roles[role]}", json={"public": True}, headers=as_gym(gym)
        )
        assert response.status_code == 200, response.text
    assert appoint(client, gym, president, roles["Presidente"]).status_code == 201
    assert appoint(client, gym, president, academia(gym, "coach")).status_code == 201
    # One from next week, one that ended yesterday: neither holds today.
    response = appoint(client, gym, later, roles["Tesorero"], starts_on=today + timedelta(days=7))
    assert response.status_code == 201, response.text
    response = appoint(
        client,
        gym,
        gone,
        roles["Director"],
        starts_on=today - timedelta(days=30),
        ends_on=today,
    )
    assert response.status_code == 201, response.text
    member = person_in(db, gym)

    answer = board(client, gym, member)

    (shown,) = answer["officers"]
    assert shown["name"] == president_record["name"]
    assert sorted(shown["titles"]) == ["Coach", "Presidente"]
    assert {"Tesorero", "Director"} <= set(answer["vacant"])
    for record in (later_record, gone_record):
        assert record["name"] not in str(answer)
    # A future appointment is theirs to set up before it starts; an ended one is not.
    assert [a["title_name"] for a in held(client, gym, later)] == ["Tesorero"]
    assert held(client, gym, gone) == []


def test_a_gym_with_no_public_holder_has_an_empty_board(
    client: TestClient, db: Database, gym: uuid.UUID
) -> None:
    member = person_in(db, gym)
    answer = board(client, gym, member)
    assert answer["officers"] == []
