"""Compare the two calendar check profiles offline. Never connect or run SQL."""

from hashlib import sha256
from pathlib import Path


HERE = Path(__file__).resolve().parent
ORIGINAL = HERE.parent / "20261215-award-calendar"
SOURCE_HASHES = {
    "prechecks/10-award-calendar.sql": "17ef8098c55ef2856f700d85c292a9765695813d66d1fee9161645dbe9f77dd1",
    "postchecks.sql": "014fc6c4a026995cfa9710bdec47fecc70dae606ae4cc32b0f4fdbd0430b23f4",
}
FUNCTIONS = (
    "guard_handoff_award",
    "guard_handoff_invoice",
    "handoff_statement_lock",
    "workspaces_require_iana_time_zone",
)


def expected_hosted(source):
    """Change only service_execute in each named, owner-only function row."""
    rows = source.splitlines(keepends=True)
    for name in FUNCTIONS:
        start = f"    ('public.{name}()',".encode("ascii")
        indices = [i for i, row in enumerate(rows) if row.startswith(start)]
        if len(indices) != 1:
            raise ValueError(f"Unexpected function census for {name}")
        i = indices[0]
        if not rows[i].rstrip(b",\n").endswith(b"',false,false)"):
            raise ValueError(f"Unexpected access flags for {name}")
        rows[i] = rows[i].replace(b"',false,false)", b"',true,false)", 1)
    return b"".join(rows)


def verify(name, original, hosted):
    if sha256(original).hexdigest() != SOURCE_HASHES[name]:
        raise ValueError(f"Original packet differs in {name}")
    if hosted != expected_hosted(original):
        raise ValueError(f"Hosted profile differs in {name}")


if __name__ == "__main__":
    for path in SOURCE_HASHES:
        before = (ORIGINAL / path).read_bytes()
        after = (HERE / path).read_bytes()
        verify(path, before, after)
        print(path, sha256(after).hexdigest())
