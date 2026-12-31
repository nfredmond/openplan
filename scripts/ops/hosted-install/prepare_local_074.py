"""Write the offline planner records upgrade for independent 0.73.x installations."""

import argparse
import pathlib

from prepare_local_073 import MIGRATIONS, TARGET as BASE, digest, transaction


TARGET = "ad4e9d91fd7ecfb426b8c9ed6bbbf1b69190c562c1c54850e7dc8bb779f8a75c"


def groups(system_id, directory=MIGRATIONS):
    files = {file.stem: file.read_bytes() for file in sorted(directory.glob("*.sql"))
             if file.name[:14] <= "20261230000900"}
    base = {name: data for name, data in files.items() if name[:14] <= "20261229050000"}
    if digest(base) != BASE or digest(files) != TARGET:
        raise ValueError("Expected the exact migration files from 0.73.0 and 0.74.0")
    pending = {name: data for name, data in files.items() if name not in base}
    return {"478-to-487.sql": transaction(system_id, list(base), pending)}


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
