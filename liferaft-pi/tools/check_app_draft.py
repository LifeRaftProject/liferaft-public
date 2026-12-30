"""Validate a private app description only. No file access or approval.

Python 3.11+ from liferaft-pi: python3 -I tools/check_app_draft.py < draft.toml
The test fixture shows the fields. Use plain text, never credentials or private links.
"""
import re
import sys
import tomllib
import unicodedata

MAX_TEXT = 8192  # Bytes of draft TOML, independent of package size.
LIMITS = {"name": 80, "platform": 24, "version": 40, "description": 500,
          "publisher": 80, "source": 300, "rights": 300, "expected_sha256": 64}


def check(raw: bytes) -> None:
    """Check field syntax only. Expected hashes and rights remain assertions."""
    if len(raw) > MAX_TEXT:
        raise ValueError("Draft exceeds 8192 bytes.")
    try:
        draft = tomllib.loads(raw.decode("utf-8"))
    except (ValueError, RecursionError, OverflowError):
        raise ValueError("Use a UTF-8 TOML draft with each field listed once.") from None
    if draft.keys() - LIMITS.keys():
        raise ValueError("Unexpected field. Supply only app metadata.")
    for key, limit in LIMITS.items():
        value = draft.get(key)
        if not isinstance(value, str) or not value.strip():
            raise ValueError(f"Enter {key} as text.")
        if len(value.encode("utf-8")) > limit:
            raise ValueError(f"Keep {key} within {limit} UTF-8 bytes.")
        if value != value.strip() or any(
            unicodedata.category(c) in {"Cc", "Cf", "Zl", "Zp"} for c in value
        ):
            raise ValueError(f"Use one line of plain text without outer spaces for {key}.")
    if draft["platform"] != "Android":
        raise ValueError("Only Android drafts are supported in this check.")
    if not re.fullmatch(r"[A-Fa-f0-9]{64}", draft["expected_sha256"]):
        raise ValueError("Enter the full 64-digit hexadecimal expected SHA-256.")


if __name__ == "__main__":
    try:
        check(sys.stdin.buffer.read(MAX_TEXT + 1))
    except ValueError as error:
        sys.exit(str(error))
    print("Draft syntax only. No package, publisher or rights verified. Nothing shared.")
