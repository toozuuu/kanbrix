#!/usr/bin/env python3
"""Recompute sqlx migration checksums with LF line endings and emit UPDATE SQL."""

from __future__ import annotations

import hashlib
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
MIGRATIONS = ROOT / "apps" / "api" / "migrations"


def main() -> None:
    statements = ["BEGIN;"]
    for path in sorted(MIGRATIONS.glob("*.sql")):
        version = int(path.name.split("_", 1)[0])
        # Only repair already-applied historical migrations; leave new ones alone.
        if version > 20261201140000:
            continue
        body = path.read_bytes().replace(b"\r\n", b"\n").replace(b"\r", b"\n")
        checksum = hashlib.sha384(body).hexdigest()
        statements.append(
            "UPDATE _sqlx_migrations "
            f"SET checksum = decode('{checksum}', 'hex') "
            f"WHERE version = {version};"
        )
    statements.append("COMMIT;")
    print("\n".join(statements))


if __name__ == "__main__":
    main()
