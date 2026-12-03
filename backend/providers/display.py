"""Shared display-safe renderers for provider data: the endpoint and filesystem paths.

One implementation for `GET /providers/diagnostics` and the `oharness providers` CLI, so
the two cannot drift on what they let through.
"""

from __future__ import annotations

import math
import re
from pathlib import Path
from urllib.parse import urlsplit

# Other OS profiles (not the current home). ``root`` as a mid-path segment is left alone;
# the real root home is handled separately as a path that starts with ``/root``.
_OTHER_PROFILE = re.compile(
    r"(?i)(?:^|(?<=/))(?P<dir>Users|home|Documents and Settings)/(?P<name>[^/]+)"
)
_ROOT_HOME = re.compile(r"(?i)^/root(?=/|$)")
_EMAIL = re.compile(r"[A-Za-z0-9._%+\-]+@[A-Za-z0-9.\-]+\.[A-Za-z]{2,}")
# Path segments that look like pasted tokens (#483 / #505): known prefixes or long high-entropy blobs.
_TOKEN_PREFIX = re.compile(
    r"(?i)^(?:sk-|pk-|rk-|ghp_|gho_|ghu_|ghs_|ghr_|github_pat_|xox[baprs]-|AIza|eyJ)[A-Za-z0-9._\-+=/]{8,}$"
)
_LONG_TOKEN = re.compile(r"^[A-Za-z0-9_\-]{32,}$")
_MAX_PATH = 200
_MAX_HOST = 253


def _normalize_path(path: str) -> str:
    """Forward slashes and no repeated separators, so mask rules cannot be escaped with ``//`` or ``\\``."""
    return re.sub(r"/+", "/", path.replace("\\", "/"))


def _segment_entropy(text: str) -> float:
    if not text:
        return 0.0
    counts: dict[str, int] = {}
    for ch in text:
        counts[ch] = counts.get(ch, 0) + 1
    length = len(text)
    return -sum((n / length) * math.log2(n / length) for n in counts.values())


def _looks_like_secret_segment(segment: str) -> bool:
    if not segment or segment in {".", ".."}:
        return False
    if _TOKEN_PREFIX.fullmatch(segment):
        return True
    if _LONG_TOKEN.fullmatch(segment) and _segment_entropy(segment) >= 3.0:
        return True
    return False


def _mask_secret_segments(path: str) -> str:
    if not path:
        return path
    leading = path.startswith("/")
    parts = [p for p in path.split("/") if p != ""]
    masked = ["<redacted>" if _looks_like_secret_segment(p) else p for p in parts]
    body = "/".join(masked)
    if path.endswith("/") and body:
        body += "/"
    return ("/" + body if leading and body else body) if body or leading else path


def safe_endpoint(raw: str) -> str:
    """scheme://host[:port]/path for a plain http(s) URL, else "".

    No userinfo, query, fragment or `;params`; a path over 200 characters or with unprintable
    ones gives ""; the host must be printable and at most 253 characters; secret-shaped path
    segments are replaced with ``<redacted>``; an IPv6 literal keeps its brackets.
    """
    if not raw:
        return ""
    try:
        parts = urlsplit(raw.strip())
        host, port = parts.hostname, parts.port
    except ValueError:
        return ""
    if parts.scheme not in ("http", "https") or not host:
        return ""
    if len(host) > _MAX_HOST or not host.isprintable():
        return ""
    path = parts.path.split(";", 1)[0]  # `;params` are not part of the path a person recognises, and they can carry a token
    if len(path) > _MAX_PATH or not path.isprintable():
        return ""
    path = _mask_secret_segments(path)
    shown = f"[{host}]" if ":" in host else host
    return f"{parts.scheme}://{shown}{f':{port}' if port is not None else ''}{path}"


def mask_home(path: str, *, other_profiles: bool = True) -> str:
    """Spell the user's home as ``~``.

    Separators and repeated slashes are normalised first (``\\`` → ``/``, ``//`` → ``/``).
    With ``other_profiles``, a path under ``Users/<name>``, ``home/<name>``,
    ``Documents and Settings/<name>``, or the real root home ``/root`` (only at the
    start of the path) gets the name masked as ``<user>``.
    """
    norm = _normalize_path(path)
    home_norm = _normalize_path(str(Path.home())).rstrip("/")
    if home_norm:
        if norm.lower() == home_norm.lower():
            return "~"
        if norm.lower().startswith(home_norm.lower() + "/"):
            return "~" + norm[len(home_norm):]
    if other_profiles:
        if _ROOT_HOME.match(norm):
            norm = "/<user>" + norm[5:]
        return _OTHER_PROFILE.sub(lambda m: f"{m.group('dir')}/<user>", norm)
    return path


def mask_user_text(value: str) -> str:
    """Mask e-mails and home-style paths in free text a person typed (labels, ids, models)."""
    text = _EMAIL.sub("<email>", str(value))
    return mask_home(text, other_profiles=True)
