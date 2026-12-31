"""Write eight offline psql files for an independent 0.72.0 installation.

This generator never connects to a database. Use the pinned release files
and the existing SQL lexer. The hosted installer still requires every new
version to be higher than the last installed version.
"""

import argparse
import hashlib
import pathlib
import re

from build_install import history_array
from kitcommon import INSTALL_TIMEOUTS, sql_literal
from sqllex import prepare_migration


# Pin the release contents, including filenames, even in a shallow checkout.
MIGRATIONS = pathlib.Path(__file__).resolve().parents[3] / "openplan/supabase/migrations"
BASE = "1d98db01367d1f87bd293b269ae47b28c92116a5a462b09878424cfd6ebcc963"
TARGET = "e3d3017fa8bec9480e972c47775e6a6ed972c159bd123e47a4883b26060b3ba6"
AWARD = "20261018000003_award_condition_handoff"
STOPS = (430, 448, 455, 458, 459, 461, 462, 478, 487)
WRAPPED = {
    "20261022010001", "20261022050000", "20261022070000", "20261023190200",
    "20261102100000", "20261102100100", "20261229040000",
}


def digest(files):
    result = hashlib.sha256()
    for stem, data in files.items():
        result.update((stem + ".sql").encode() + b"\0" + hashlib.sha256(data).digest())
    return result.hexdigest()


def release_files(directory):
    files = {file.stem: file.read_bytes() for file in sorted(directory.glob("*.sql"))
             if file.name[:14] <= "20261230000900"}
    base = {name: data for name, data in files.items()
            if name[:14] <= "20261021215752" and name != AWARD}
    if digest(base) != BASE or digest(files) != TARGET:
        raise ValueError("Expected the exact migration files from 0.72.0 and 0.73.0")
    return list(base), {name: data for name, data in files.items() if name not in base}


def check_history(names):
    expected = ",\n".join(sql_literal(name) for name in sorted(names))
    return f"""DO $history$
BEGIN
  IF (SELECT array_agg(version || '_' || name ORDER BY version)
      FROM supabase_migrations.schema_migrations) IS DISTINCT FROM ARRAY[{expected}] THEN
    RAISE EXCEPTION 'Expected the exact {len(names)}-migration OpenPlan history';
  END IF;
END $history$;"""


def transaction(system_id, before, additions):
    if not re.fullmatch(r"[1-9][0-9]{0,19}", system_id):
        raise ValueError("Provide the PostgreSQL system identifier as decimal digits")
    parts = [
        r"\set ON_ERROR_STOP on",
        "BEGIN ISOLATION LEVEL READ COMMITTED;",
        INSTALL_TIMEOUTS,
        "SET LOCAL standard_conforming_strings = on;",
        f"""DO $target$
BEGIN
  IF current_database() <> 'postgres' OR current_user <> 'postgres'
     OR (SELECT system_identifier::text FROM pg_catalog.pg_control_system()) IS DISTINCT FROM '{system_id}' THEN
    RAISE EXCEPTION 'Wrong database, role or PostgreSQL cluster';
  END IF;
END $target$;""",
        "LOCK TABLE supabase_migrations.schema_migrations IN SHARE ROW EXCLUSIVE MODE;",
        check_history(before),
    ]
    for stem, data in additions.items():
        version, name = stem.split("_", 1)
        sql = data.decode("utf-8")
        body = prepare_migration(sql, self_wrapped=version in WRAPPED, label=version)
        parts.extend(statement.text for statement in body.statements)
        statements = history_array({"historyStatements": "statements", "body": body})
        parts.append("INSERT INTO supabase_migrations.schema_migrations (version, name, statements) "
                     f"VALUES ({sql_literal(version)}, {sql_literal(name)}, {statements});")
    parts.extend([check_history(before + list(additions)), "NOTIFY pgrst, 'reload schema';", "COMMIT;"])
    return "\n".join(parts) + "\n"


def groups(system_id, directory=MIGRATIONS):
    base, pending = release_files(directory)
    ordered = base + list(pending)
    return {f"{start}-to-{end}.sql": transaction(
        system_id, ordered[:start], {name: pending[name] for name in ordered[start:end]}
    ) for start, end in zip(STOPS, STOPS[1:])}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--system-id", required=True)
    parser.add_argument("--output", type=pathlib.Path, required=True)
    args = parser.parse_args()
    files = groups(args.system_id)
    args.output.mkdir(mode=0o700)
    for name, sql in files.items():
        with (args.output / name).open("x", encoding="utf-8", newline="\n") as stream:
            stream.write(sql)


if __name__ == "__main__":
    main()
