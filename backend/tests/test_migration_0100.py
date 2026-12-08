"""Migration 0100: `set_public_contact`, an officer's own choice of contact (#312).

What it does is `test_board`'s; here, that the API's role may run it and nobody else,
and that a downgrade takes it away.
"""

from collections.abc import Iterator

import pytest

from alembic import command
from tests.conftest import require_test_database_url
from tests.pg import Database, migrate, run, throwaway_database

pytestmark = pytest.mark.postgres

EXECUTE = "SELECT has_function_privilege($1, 'set_public_contact(uuid, text)', 'EXECUTE')"
EXISTS = "SELECT EXISTS (SELECT FROM pg_proc WHERE proname = 'set_public_contact')"


@pytest.fixture
def db() -> Iterator[Database]:
    with throwaway_database(require_test_database_url()) as database:
        migrate(database, "0100")
        yield database


def test_the_app_runs_it_nobody_else_and_a_downgrade_drops_it(db: Database) -> None:
    assert run(db.admin_url, lambda c: c.fetchval(EXECUTE, "rakin_app")) is True
    assert run(db.admin_url, lambda c: c.fetchval(EXECUTE, "rakin_auth")) is False

    command.downgrade(db.alembic(), "0099")

    assert run(db.admin_url, lambda c: c.fetchval(EXISTS)) is False
