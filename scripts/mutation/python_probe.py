"""Loaded as sitecustomize only in instrumented Python subprocesses."""
import builtins
import os
import sys

active = int(os.environ.get("OTIS_MUTANT", 0))
seen = set()


def decide(ident, value):
    if not active and ident not in seen:
        seen.add(ident)
        # Tests often capture CLI diagnostics. Keep coverage on the runner's pipe.
        print(f"OTIS_COVER:{ident}", file=sys.__stderr__)
    return not value if ident == active else value


builtins.__otis_decision__ = decide
