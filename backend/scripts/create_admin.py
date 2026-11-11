"""Create (or reset) a platform admin. The password is typed at a prompt, never stored in git.

    python -m scripts.create_admin admin@anylo.in "Anylo Admin"
"""

import getpass
import sys

from sqlalchemy import text

from app.database import privileged_session
from app.security import hash_password


def main() -> None:
    if len(sys.argv) < 2:
        sys.exit("usage: python -m scripts.create_admin <email> [full name]")
    email, name = sys.argv[1].strip().lower(), (sys.argv[2] if len(sys.argv) > 2 else "Anylo Admin")
    pw = getpass.getpass("Password: ")
    if len(pw) < 8 or pw != getpass.getpass("Again: "):
        sys.exit("Passwords must match and be at least 8 characters.")
    # privileged: platform bootstrap from the server shell; no request or tenant exists yet.
    with privileged_session() as db:
        db.execute(
            text(
                "INSERT INTO users (email, full_name, password_hash, role) VALUES (:e, :n, :h, 'admin')"
                " ON CONFLICT (email) DO UPDATE SET password_hash = EXCLUDED.password_hash, role = 'admin',"
                " is_active = true, token_version = users.token_version + 1"
            ),
            {"e": email, "n": name, "h": hash_password(pw)},
        )
        db.commit()
    print(f"Admin ready: {email}")


if __name__ == "__main__":
    main()
