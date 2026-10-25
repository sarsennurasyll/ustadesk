"""Local quality helpers. No development queue or publication."""
from __future__ import annotations
import datetime as dt
import json
import os
from pathlib import Path
import subprocess
import uuid

def stamp():
    return dt.datetime.now(dt.timezone(dt.timedelta(hours=5))).isoformat(timespec='seconds')

def atomic(path, value):
    path = Path(path)
    path.parent.mkdir(parents=True, exist_ok=True)
    temporary = path.with_name(path.name + '.tmp-' + uuid.uuid4().hex)
    with temporary.open('x', encoding='utf-8') as stream:
        json.dump(value, stream, ensure_ascii=False, indent=2)
        stream.write('\n')
        stream.flush()
        os.fsync(stream.fileno())
    temporary.replace(path)

def inside(root, path):
    try:
        Path(path).resolve().relative_to(root.resolve())
        return True
    except ValueError:
        return False

def read_json(path):
    with Path(path).open(encoding='utf-8') as stream:
        return json.load(stream)

def capture(args, cwd, timeout=20, env=None):
    result = subprocess.run(args, cwd=cwd, env=env, capture_output=True, text=True, timeout=timeout)
    if result.returncode:
        raise RuntimeError(f'{args[0]} failed (exit {result.returncode}): {result.stderr.strip()[:700]}')
    return result.stdout.strip()

class GateFailure(RuntimeError):
    pass

def require(condition, message):
    if not condition:
        raise GateFailure(message)
