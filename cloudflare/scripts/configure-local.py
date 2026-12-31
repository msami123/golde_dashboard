"""Copy only the two server secrets the Worker needs. Never overwrite an existing local configuration."""
import json, os, secrets
from pathlib import Path
from urllib.parse import urlsplit
from dotenv import dotenv_values
folder = Path(__file__).resolve().parents[1]
settings = dotenv_values(folder.parent / ".env")
url = settings.get("DATABASE_URL", "")
if not (urlsplit(url).hostname or "").endswith(".neon.tech"):
    raise SystemExit("Expected the project's existing Neon DATABASE_URL")
values = {"DATABASE_URL":url, "GOLD_API_KEY":settings.get("GOLD_API_KEY") or "", "SESSION_SECRET":secrets.token_urlsafe(48)}
fd = os.open(folder / ".dev.vars", os.O_CREAT | os.O_EXCL | os.O_WRONLY, 0o600)
with os.fdopen(fd,"w") as out:
    for key,value in values.items():
        out.write(f"{key}={json.dumps(value)}\n")
