"""Conservative file approval rules and deterministic output redaction."""
from fnmatch import fnmatchcase
import os
from pathlib import Path
import re

_NAMES = (".env", ".env.*", "*.pem", "*.key", "*.p12", "*.pfx", "*.kdbx",
          "id_*", "*secret*", "*credential*",
          # SEC gate 2026-09-24 (gates/sec-2026-09-24.md, P2-1): id_* already
          # covers id_ecdsa/id_dsa (threat-model.md §2's original intent,
          # narrower in contract.md by mistake); these are the credential
          # files that pattern can't reach by name alone.
          ".npmrc", ".netrc", ".pypirc", "terraform.tfstate", "terraform.tfstate.*")
# Directory components that always gate their contents, regardless of the
# file's own name — kubectl/docker config files don't match a *name* glob.
_DIRS = {".ssh", ".aws", "secrets", ".kube", ".docker"}
_PATTERNS = {
    "private_key": r"-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END(?: [A-Z ]*PRIVATE KEY-----)?",
    "openrouter": r"sk-or-[A-Za-z0-9-]{20,}",
    "openai": r"sk-[A-Za-z0-9]{20,}",
    "aws": r"AKIA[0-9A-Z]{16}",
    "github": r"ghp_[A-Za-z0-9]{36}",
    "slack": r"xox[abprs]-[A-Za-z0-9-]{10,}",
    # SEC gate 2026-09-24 (P2-2): an optional quote (`"`/`'`) is now allowed
    # between the key name, the separator, and the value on either side —
    # `docker inspect`, `npm config list --json` and `kubectl get secret -o
    # json` all print secrets exactly in that quoted shape, which the old
    # pattern (value glued straight to the separator) never matched.
    "assignment": r"(?i:api[_-]?key|token|secret|password)[\"']?\s*[=:]\s*[\"']?\S{8,}?[\"']?(?=[\s,}]|$)",
}
_SECRET = re.compile("|".join(f"(?P<{kind}>{pattern})" for kind, pattern in _PATTERNS.items()))


def requires_approval(path: Path) -> bool:
    parts = path.as_posix().lower().split("/")
    if any(part in _DIRS for part in parts):
        return True
    if any(fnmatchcase(parts[-1], pattern) for pattern in _NAMES):
        return True
    if "/".join(parts[-2:]) == ".git/config":
        return True
    if os.environ.get("OH_SECRETS", "").strip().lower() == "file":
        store = os.environ.get("OH_SECRETS_DIR")
        if store and path.resolve().is_relative_to(Path(store).resolve()):
            return True
    return False


def redact(text: str) -> tuple[str, int]:
    return _SECRET.subn(lambda match: f"[redacted:{match.lastgroup}]", text)


# --- Streaming redaction -----------------------------------------------------
# `redact()` is stateless: fed one delta at a time, a secret sliced across
# several tokens never matches in any single piece and reassembles in clear on
# the other side. `StreamRedactor` keeps a per-block buffer and holds back only
# the tail that could still grow into a secret, so what it emits, joined, never
# contains a secret that `redact()` would catch on the whole text.

_KEYWORDS = ("api_key", "api-key", "apikey", "token", "secret", "password")
_KEYWORD_PREFIXES = sorted(
    {word[:size] for word in _KEYWORDS for size in range(1, len(word))}, key=len, reverse=True
)
_PARTIAL_TAIL = re.compile(
    "(?:"
    r"s(?:k(?:-[A-Za-z0-9-]*)?)?"  # sk-… / sk-or-… (open ended)
    r"|A(?:K(?:I(?:A[0-9A-Z]{0,15})?)?)?"
    r"|g(?:h(?:p(?:_[A-Za-z0-9]{0,35})?)?)?"
    r"|x(?:o(?:x(?:[abprs](?:-[A-Za-z0-9-]*)?)?)?)?"
    # key name, optional quote, separator and the first characters of a value
    r"|(?i:api[_-]?key|token|secret|password)[\"']?\s*(?:[=:]\s*[\"']?\S{0,7})?"
    "|(?i:" + "|".join(re.escape(prefix) for prefix in _KEYWORD_PREFIXES) + ")"
    ")$"
)
_KEY_HEAD = "-----BEGIN "
_KEY_OPEN = re.compile(r"-----BEGIN [A-Z ]*(?:-{0,4}\Z|PRIVATE KEY-----)")
_KEY_TRAILER = re.compile(r"(?: [A-Z ]*-{0,4})?\Z")  # what may still follow `-----END`
STREAM_HOLD_LIMIT = 32768  # longest tail held back; past it the rest is dropped


class StreamRedactor:
    """Per-block redactor: ``feed(chunk)`` returns text safe to show now,
    ``flush()`` resolves whatever is still held at the end of the block."""

    def __init__(self) -> None:
        self._held = ""
        self._dropping = False

    def feed(self, chunk: str) -> str:
        if self._dropping or not chunk:
            return ""
        buf = self._held + chunk
        cut = _hold_from(buf)
        if len(buf) - cut > STREAM_HOLD_LIMIT:
            # Fail closed: an unresolved tail this long is not shown, nor is the rest of the block.
            self._held, self._dropping = "", True
            return redact(buf[:cut])[0] + "[redacted:overflow]"
        self._held = buf[cut:]
        return redact(buf[:cut])[0]

    def flush(self) -> str:
        held, self._held, self._dropping = self._held, "", False
        return redact(held)[0]


def _hold_from(buf: str) -> int:
    """Index where the part of ``buf`` that may still become a secret starts."""
    end = len(buf)
    matches = list(_SECRET.finditer(buf))
    spans = [(m.start(), m.end()) for m in matches]
    cut = end
    for m in matches:
        if m.end() == end:  # reaches the edge: a longer secret may still follow
            cut = min(cut, m.start())
        elif m.lastgroup == "private_key" and m.group().endswith("-----END") and _KEY_TRAILER.match(buf, m.end()):
            cut = min(cut, m.start())  # the `PRIVATE KEY-----` trailer is still arriving
    partial = _PARTIAL_TAIL.search(buf)
    if partial:
        cut = min(cut, partial.start())
    for size in range(min(len(_KEY_HEAD) - 1, end), 0, -1):
        if buf.endswith(_KEY_HEAD[:size]):
            cut = min(cut, end - size)
            break
    for begin in re.finditer(re.escape(_KEY_HEAD), buf):
        if any(start <= begin.start() < stop and stop < end for start, stop in spans):
            continue  # inside a key block that already ended
        if _KEY_OPEN.match(buf, begin.start()):
            cut = min(cut, begin.start())
            break
    for start, stop in spans:  # never cut through a finished match
        if start < cut < stop:
            cut = start
    return cut