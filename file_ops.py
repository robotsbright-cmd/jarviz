"""File creation and opening helpers for Jarvis-made files and email drafts.

Your real Jarvis code would call create_text_file / create_email_draft whenever
it produces something, then hand the returned path to WindowManager.add().
"""
import os
import platform
import subprocess
from email.message import EmailMessage
from pathlib import Path

OUTPUT_DIR = Path("jarvis_output")


def _unique_path(name: str) -> Path:
    OUTPUT_DIR.mkdir(exist_ok=True)
    path = OUTPUT_DIR / name
    stem, suffix, n = path.stem, path.suffix, 1
    while path.exists():
        path = OUTPUT_DIR / f"{stem}_{n}{suffix}"
        n += 1
    return path


def create_text_file(name: str, content: str) -> Path:
    """Save a text file into jarvis_output/ and return its path."""
    path = _unique_path(name)
    path.write_text(content, encoding="utf-8")
    return path


def create_email_draft(to: str, subject: str, body: str) -> Path:
    """Save an email draft as an .eml file and return its path.

    The X-Unsent header makes Outlook open it as an editable draft; most other
    mail clients open it as a normal message you can reply to or forward.
    """
    msg = EmailMessage()
    msg["To"] = to
    msg["Subject"] = subject
    msg["X-Unsent"] = "1"
    msg.set_content(body)
    safe = "".join(c if c.isalnum() else "_" for c in subject)[:40] or "draft"
    path = _unique_path(f"{safe}.eml")
    path.write_bytes(bytes(msg))
    return path


def open_file(path) -> bool:
    """Open a file with the operating system's default app. Returns success."""
    path = Path(path).resolve()
    if not path.exists():
        return False
    system = platform.system()
    try:
        if system == "Windows":
            os.startfile(str(path))  # type: ignore[attr-defined]
        elif system == "Darwin":
            subprocess.Popen(["open", str(path)])
        else:
            subprocess.Popen(["xdg-open", str(path)])
        return True
    except OSError:
        return False
