"""Compare the December 23 hosted checks with the December 16 pair offline. Never connect or run SQL."""

from hashlib import sha256
from pathlib import Path


HERE = Path(__file__).resolve().parent
PREVIOUS = HERE.parent / "20261216-award-calendar-hosted"
SOURCE_HASHES = {
    "prechecks/10-award-calendar.sql": "e0bc835207bd9d95792289404c82c964caddf6831d88de76b3c37d38a52b8028",
    "postchecks.sql": "411a66142b5e17b1ab3490a90ac2ce2386751e1af0e559f62e71322071905c08",
}
RESTORED = (
    b"((time_zone IS NULL) OR ((char_length(time_zone) >= 1) AND (char_length(time_zone) <= 64)"
    b" AND (time_zone ~ ''^[A-Za-z][A-Za-z0-9_+/-]*$''::text)))"
)
# The migration says BETWEEN 1 AND 64. PostgreSQL keeps that pair grouped in the
# database that ran the migration and flattens it when a dump is restored.
INSTALLED = (
    b"((time_zone IS NULL) OR (((char_length(time_zone) >= 1) AND (char_length(time_zone) <= 64))"
    b" AND (time_zone ~ ''^[A-Za-z][A-Za-z0-9_+/-]*$''::text)))"
)
READ = b"regexp_replace(pg_catalog.pg_get_expr(c.conbin,c.conrelid,false),'[[:space:]]+',' ','g')"
BEFORE = b"    OR " + READ + b"\n       IS DISTINCT FROM e.expression\n"
AFTER = (
    b"    OR (" + READ + b"\n       IS DISTINCT FROM e.expression\n"
    b"      AND (e.name<>'workspaces_time_zone_shape' OR " + READ + b"\n"
    b"       IS DISTINCT FROM '" + INSTALLED + b"'))\n"
)


def expected_revision(source):
    """Accept the installed text for one named rule and change nothing else."""
    if source.count(BEFORE) != 1 or source.count(b"'" + RESTORED + b"'") != 1:
        raise ValueError("Unexpected rule comparison")
    return source.replace(BEFORE, AFTER)


def verify(name, previous, revised):
    if sha256(previous).hexdigest() != SOURCE_HASHES[name]:
        raise ValueError(f"December 16 packet differs in {name}")
    if revised != expected_revision(previous):
        raise ValueError(f"December 23 checks differ in {name}")


if __name__ == "__main__":
    for path in SOURCE_HASHES:
        before = (PREVIOUS / path).read_bytes()
        after = (HERE / path).read_bytes()
        verify(path, before, after)
        print(path, sha256(after).hexdigest())
