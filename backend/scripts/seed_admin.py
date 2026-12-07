"""Create one administrator account in the administrators collection.

Run from the backend directory:

    .\\.venv\\Scripts\\python.exe -m scripts.seed_admin
"""

import getpass
import sys
from datetime import datetime, timezone

from pydantic import EmailStr, TypeAdapter, ValidationError
from pymongo import ASCENDING
from pymongo.errors import DuplicateKeyError, PyMongoError

from app.db.mongodb import check_database_connection, database
from app.services.auth_service import password_hash

administrators = database["administrators"]
_email_adapter = TypeAdapter(EmailStr)


def _read_email() -> str:
    """Read and validate an administrator email address."""
    entered = input("Administrator email: ").strip().lower()

    if not entered:
        raise ValueError("A valid email address is required.")

    try:
        validated = _email_adapter.validate_python(entered)
    except ValidationError as exc:
        raise ValueError("A valid email address is required.") from exc

    return str(validated).strip().lower()

def _read_password() -> str:
    password = getpass.getpass("Administrator password: ")

    if not password.strip():
        raise ValueError("Password cannot be empty or whitespace only.")

    if len(password) > 128:
        raise ValueError("Password cannot exceed 128 characters.")

    return password




def main() -> int:
    try:
        check_database_connection()
    except PyMongoError:
        print("Unable to connect to the database.", file=sys.stderr)
        return 1

    try:
        email = _read_email()
        password = _read_password()
    except ValueError as exc:
        print(str(exc), file=sys.stderr)
        return 1
    except (EOFError, KeyboardInterrupt):
        print("\nAdministrator setup was cancelled.", file=sys.stderr)
        return 1

    try:
        administrators.create_index(
            [("email", ASCENDING)],
            unique=True,
            name="administrators_email_unique",
        )
    except DuplicateKeyError:
        print(
            "Cannot enforce unique administrator emails "
            "because duplicate email values already exist.",
            file=sys.stderr,
        )
        return 1
    except PyMongoError:
        print("Unable to prepare the administrators collection.", file=sys.stderr)
        return 1

    try:
        existing = administrators.find_one({"email": email}, {"_id": 1})
    except PyMongoError:
        print("Unable to check for an existing administrator.", file=sys.stderr)
        return 1

    if existing:
        print("An administrator with this email already exists.", file=sys.stderr)
        return 1

    try:
        password_hash_value = password_hash.hash(password)
    except Exception:
        print("Unable to secure the administrator password.", file=sys.stderr)
        return 1

    administrator = {
        "email": email,
        "password_hash": password_hash_value,
        "role": "admin",
        "created_at": datetime.now(timezone.utc),
    }

    try:
        administrators.insert_one(administrator)
    except DuplicateKeyError:
        print("An administrator with this email already exists.", file=sys.stderr)
        return 1
    except PyMongoError:
        print("Unable to create the administrator account.", file=sys.stderr)
        return 1

    print("Administrator account created.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
