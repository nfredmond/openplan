"""Write the offline planner records upgrade for independent 0.73.x installations."""

import argparse
import pathlib

from build_install import planner_postcheck
from prepare_local_073 import MIGRATIONS, TARGET as BASE, digest, transaction


TARGET = "230c62f7e1d74d903e9cf9bb8fb8a32b71ac95672a5f1b267e74975999d3b825"
POSTCHECK = (pathlib.Path(__file__).resolve().parents[3]
             / "docs/ops/hosted-install-windows/20261231-planner-records/postchecks.sql")


def groups(system_id, directory=MIGRATIONS):
    files = {file.stem: file.read_bytes() for file in sorted(directory.glob("*.sql"))
             if file.name[:14] <= "20261230000900"}
    base = {name: data for name, data in files.items() if name[:14] <= "20261229050000"}
    if digest(base) != BASE or digest(files) != TARGET:
        raise ValueError("Expected the exact migration files from 0.73.0 and 0.74.0")
    pending = {name: data for name, data in files.items() if name not in base}
    return {"478-to-487.sql": transaction(system_id, list(base), pending, postcheck=planner_postcheck(POSTCHECK))}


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
