"""For the person who runs the site, when a farmer forgets their password (there is no email service).

    python -m app.reset_password farmer@example.com

Asks for the new password, sets it and signs the account out everywhere. Tell the farmer the new password in person or by phone."""
import getpass
import sys

from .auth import check_strength, hash_password, normal_email
from .db import run, service_conn
from .errors import AppError


def main() -> int:
    if len(sys.argv) != 2:
        print(__doc__)
        return 2
    try:
        email = normal_email(sys.argv[1])
        p = getpass.getpass("New password: ")
        if p != getpass.getpass("Repeat it: "):
            print("The two passwords differ. Nothing was changed.")
            return 1
        check_strength(p)
        with service_conn() as c:
            n = run(c, "update auth.users set password_hash = :h, token_version = token_version + 1, updated_at = now() where email = :e", h=hash_password(p), e=email)
    except AppError as e:
        print(e.message)
        return 1
    print("Password changed." if n else f"There is no account for {email}.")
    return 0 if n else 1


if __name__ == "__main__":
    sys.exit(main())
