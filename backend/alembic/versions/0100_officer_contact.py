"""An officer shares a contact with the gym's members, for their own appointment (#312).

The student page lists the current holders of the gym's public roles (Directiva y
equipo, docs/design/expenses-and-officers.md, sections 8 and 9), and with each a phone
or an email only if that officer chose to share it: `staff_title.public_contact`
(0065), nothing by default.

Choosing it is the officer's own act, and only theirs: nobody publishes someone else's
phone. `rakin_app` writes `staff_title` only holding `team_manage` (0071), and a policy
cannot hold a write to one column, so the choice goes through
`set_public_contact(appointment, contact)`, run as the owner: it changes that column
alone, on an appointment of the person acting that holds today or from a later day, and
writes `appointment_corrected` with the contact before and after, as a correction of the
contact by the team does. It answers whether it found the appointment.

The team still clears a contact through Equipo's correction (#311); the API refuses it
setting one.

Revision ID: 0100
Revises: 0099
Create Date: 2026-12-08

"""

from collections.abc import Sequence

from alembic import op

revision: str = "0100"
down_revision: str | Sequence[str] | None = "0099"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

APP_ROLE = "rakin_app"

CURRENT_GYM = "NULLIF(current_setting('app.gym_id', true), '')::uuid"
CURRENT_PERSON = "NULLIF(current_setting('app.person_id', true), '')::uuid"

SIGNATURE = "set_public_contact(uuid, text)"

# Today is the gym's, as everywhere an appointment's dates are read (0067's `app_can`).
SET_PUBLIC_CONTACT = f"""
CREATE FUNCTION {SIGNATURE}
RETURNS boolean
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE
    gym uuid := {CURRENT_GYM};
    me uuid := {CURRENT_PERSON};
    held staff_title;
BEGIN
    IF gym IS NULL OR me IS NULL THEN
        RAISE EXCEPTION 'no gym or person acting' USING ERRCODE = 'insufficient_privilege';
    END IF;
    SELECT st.* INTO held FROM staff_title st JOIN gym g ON g.id = st.gym_id
    WHERE st.id = $1 AND st.gym_id = gym AND st.person_id = me
      AND (st.ends_on IS NULL OR st.ends_on > (now() AT TIME ZONE g.timezone)::date)
      AND st.ends_on IS DISTINCT FROM st.starts_on
    FOR UPDATE OF st;
    IF NOT FOUND THEN
        RETURN false;
    END IF;
    IF held.public_contact IS NOT DISTINCT FROM $2 THEN
        RETURN true;
    END IF;
    UPDATE staff_title SET public_contact = $2 WHERE id = held.id;
    INSERT INTO audit_event (gym_id, at, actor_id, person_id, action, detail)
    VALUES (gym, now(), me, me, 'appointment_corrected', jsonb_build_object(
        'appointment_id', held.id,
        'title_id', held.title_id,
        'title_name', held.title_name,
        'before', jsonb_build_object('public_contact', held.public_contact),
        'after', jsonb_build_object('public_contact', $2)));
    RETURN true;
END
$$
"""


def upgrade() -> None:
    op.execute(SET_PUBLIC_CONTACT)
    op.execute(f"REVOKE ALL ON FUNCTION {SIGNATURE} FROM PUBLIC")
    op.execute(f"GRANT EXECUTE ON FUNCTION {SIGNATURE} TO {APP_ROLE}")


def downgrade() -> None:
    op.execute(f"DROP FUNCTION {SIGNATURE}")
