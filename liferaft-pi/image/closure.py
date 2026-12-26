"""Finds out which packages of Raspberry Pi OS the hub needs.

Takes the package list of the original system and a list of wanted packages,
follows their dependencies, and prints what stays and what goes.
"""
import re
import sys


def read_status(path):
    packages = {}
    for block in open(path, encoding="utf8").read().split("\n\n"):
        fields, name = {}, None
        for line in block.splitlines():
            if line[:1] in (" ", "\t"):
                if name:
                    fields[name] += "\n" + line
            elif ":" in line:
                name, value = line.split(":", 1)
                fields[name] = value.strip()
        if "Package" in fields and "installed" in fields.get("Status", ""):
            packages[fields["Package"]] = fields
    return packages


def closure(packages, wanted, without=()):
    """Everything that `wanted` can't run without."""
    provided = {}
    for name, fields in packages.items():
        for p in fields.get("Provides", "").split(","):
            if p.strip():
                provided.setdefault(re.split(r"[ (:]", p.strip())[0], []).append(name)
    keep, todo, missing = set(), list(wanted), []
    while todo:
        name = todo.pop()
        if name in keep or name in without:
            continue
        if name not in packages:
            missing.append(name)
            continue
        keep.add(name)
        needs = packages[name].get("Depends", "") + "," + packages[name].get("Pre-Depends", "")
        for group in filter(None, (g.strip() for g in needs.replace("\n", " ").split(","))):
            choices = [re.split(r"[ (:\[]", c.strip())[0] for c in group.split("|")]
            found = [c for c in choices if c in packages]
            if not found:
                found = [p for c in choices for p in provided.get(c, [])]
            if not found:
                missing.append(f"{name} needs {group}")
            elif not any(f in keep for f in found):
                todo.append(found[0])
    return keep, missing


def wanted_list(path):
    lines = (line.split("#")[0].strip() for line in open(path, encoding="utf8"))
    return [w for line in lines for w in line.split()]


if __name__ == "__main__":
    packages = read_status(sys.argv[1])
    words = wanted_list(sys.argv[2])
    without = [w[1:] for w in words if w.startswith("-")]
    keep, missing = closure(packages, [w for w in words if not w.startswith("-")], without)
    size = lambda names: sum(int(packages[n].get("Installed-Size", 0)) for n in names) // 1024
    print(f"{len(keep)} of {len(packages)} packages stay, {size(keep)} of {size(packages)} MB")
    for m in missing:
        print("missing:", m)
    for n in sorted(keep, key=lambda n: -int(packages[n].get("Installed-Size", 0))):
        print(int(packages[n].get("Installed-Size", 0)) // 1024, n)
