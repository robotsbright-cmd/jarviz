"""Email for Jarvis (standard library only).

READ   IMAP, read-only, BODY.PEEK (reading never marks mail as read)
SEND   SMTP over SSL, using a Google app password
SAFETY plain-code rules (NOT the model's opinion) decide whether a message may
       go out by itself or has to wait for your "approve".

Safe things are sent automatically. Anything risky is held as a draft until
you say "approve" (send) or "discard" (drop).

Credentials: copy email.json.example to email.json and fill it in, or set the
environment variables JARVIS_EMAIL and JARVIS_EMAIL_PASSWORD (Codespaces secrets).
"""
import email
import imaplib
import json
import os
import re
import smtplib
import threading
import time
from email.header import decode_header, make_header
from email.message import EmailMessage
from email.utils import getaddresses, make_msgid, parseaddr
from pathlib import Path

ROOT = Path(__file__).resolve().parent
CFG_PATH = ROOT / "email.json"
LOG_PATH = ROOT / "sent_log.jsonl"
WANTS = re.compile(r"\b(e-?mails?|inbox|gmail|mails?)\b", re.I)
ADDR_RE = re.compile(r"[A-Za-z0-9._%+\-']+@[A-Za-z0-9.\-]+\.[A-Za-z]{2,}")
PENDING_TTL = 15 * 60  # a held draft expires after 15 minutes


def wants_email(text):
    return bool(WANTS.search(text))


def _config():
    cfg = {
        "imap_host": "imap.gmail.com",
        "smtp_host": "smtp.gmail.com",
        "smtp_port": 465,
        "address": "",
        "app_password": "",
        "autosend": True,          # false = every email waits for your approval
        "max_auto_per_hour": 10,   # circuit breaker against runaway loops
        "trusted": [],             # addresses, or "@domain.com" for a whole domain
        "contacts": {},            # {"mum": "mum@example.com"}
        "learn_from_sent": True,   # people you already emailed count as trusted
        "extra_risky_words": [],
    }
    if CFG_PATH.exists():
        try:
            cfg.update(json.loads(CFG_PATH.read_text(encoding="utf-8")))
        except Exception:
            pass
    cfg["address"] = os.environ.get("JARVIS_EMAIL", cfg["address"])
    cfg["app_password"] = os.environ.get("JARVIS_EMAIL_PASSWORD", cfg["app_password"])
    cfg["app_password"] = cfg["app_password"].replace(" ", "")  # Google shows it with spaces
    return cfg


def configured():
    c = _config()
    return bool(c["address"] and c["app_password"] and "@" in c["address"]
                and "your" not in c["address"].lower())


# ------------------------------------------------------------------ reading
def _dec(value):
    try:
        return str(make_header(decode_header(value or ""))).strip()
    except Exception:
        return (value or "").strip()


def _text_of(msg):
    """Best-effort plain text of a message."""
    html = None
    parts = msg.walk() if msg.is_multipart() else [msg]
    for part in parts:
        ctype = part.get_content_type()
        if "attachment" in str(part.get("Content-Disposition", "")).lower():
            continue
        payload = part.get_payload(decode=True)
        if payload is None:
            continue
        text = payload.decode(part.get_content_charset() or "utf-8", errors="replace")
        if ctype == "text/plain":
            return text
        if ctype == "text/html" and html is None:
            html = text
    if html:
        html = re.sub(r"(?is)<(script|style).*?</\1>", " ", html)
        return re.sub(r"<[^>]+>", " ", html)
    return ""


def _clean(text, limit):
    text = re.sub(r"https?://\S+", "[link]", text)
    text = re.sub(r"\s+", " ", text).strip()
    return text[:limit]


def _criteria(query):
    """Turn a spoken request into IMAP search criteria."""
    q = query.lower()
    crit = []
    if re.search(r"\b(unread|new|unseen)\b", q):
        crit.append("UNSEEN")
    m = re.search(r"\bfrom\s+(?:my\s+|the\s+)?([a-z0-9@._' -]{2,40}?)(?=\s+(?:about|in|on|since|today|yesterday|last|this)\b|[?.!,]|$)", q)
    if m:
        crit += ["FROM", '"%s"' % m.group(1).strip().replace('"', "")]
    m = re.search(r"\babout\s+([a-z0-9@._' -]{2,40}?)(?=[?.!,]|$)", q)
    if m:
        crit += ["TEXT", '"%s"' % m.group(1).strip().replace('"', "")]
    return crit or ["ALL"]


def _login_imap():
    c = _config()
    box = imaplib.IMAP4_SSL(c["imap_host"], timeout=25)
    box.login(c["address"], c["app_password"])
    return box


def fetch_for(query, limit=6, body_chars=500):
    """Return a text block of matching emails (newest first). Raises on failure."""
    c = _config()
    box = imaplib.IMAP4_SSL(c["imap_host"], timeout=25)
    try:
        box.login(c["address"], c["app_password"])
        box.select("INBOX", readonly=True)  # read-only: cannot modify anything
        typ, data = box.search(None, *_criteria(query))
        ids = data[0].split()[-limit:][::-1] if typ == "OK" and data and data[0] else []
        if not ids:
            return "No matching emails found."
        out = []
        for i, mid in enumerate(ids, 1):
            typ, parts = box.fetch(mid, "(BODY.PEEK[]<0.60000>)")
            if typ != "OK" or not parts or not isinstance(parts[0], tuple):
                continue
            msg = email.message_from_bytes(parts[0][1])
            out.append(
                f"[{i}] From: {_clean(_dec(msg.get('From')), 80)}\n"
                f"    Date: {_clean(msg.get('Date', ''), 40)}\n"
                f"    Subject: {_clean(_dec(msg.get('Subject')), 120)}\n"
                f"    Text: {_clean(_text_of(msg), body_chars)}"
            )
        return "\n".join(out) or "No matching emails found."
    finally:
        try:
            box.logout()
        except Exception:
            pass


# ------------------------------------------------------------------ who is trusted
_SENT_CACHE = {"t": 0.0, "addrs": set()}


def sent_addresses():
    """Addresses you have already written to (from your Sent folder, read-only).
    Fails closed: if it can't be read, nobody counts as 'already written to'."""
    c = _config()
    if not c.get("learn_from_sent", True):
        return set()
    if time.time() - _SENT_CACHE["t"] < 600:
        return _SENT_CACHE["addrs"]
    addrs = set()
    box = None
    try:
        box = _login_imap()
        typ, _ = box.select('"[Gmail]/Sent Mail"', readonly=True)
        if typ == "OK":
            typ, data = box.search(None, "ALL")
            ids = data[0].split()[-300:] if typ == "OK" and data and data[0] else []
            if ids:
                typ, parts = box.fetch(",".join(i.decode() for i in ids), "(BODY.PEEK[HEADER.FIELDS (TO CC)])")
                for p in parts or []:
                    if isinstance(p, tuple):
                        msg = email.message_from_bytes(p[1])
                        vals = [str(v) for v in (msg.get_all("To", []) + msg.get_all("Cc", []))]
                        for _, a in getaddresses(vals):
                            if "@" in a:
                                addrs.add(a.lower())
    except Exception:
        addrs = set()
    finally:
        try:
            if box:
                box.logout()
        except Exception:
            pass
    _SENT_CACHE.update(t=time.time(), addrs=addrs)
    return addrs


def is_trusted(addr):
    addr = addr.lower()
    c = _config()
    for t in c.get("trusted", []):
        t = str(t).lower().strip()
        if t.startswith("@") and addr.endswith(t):
            return True
        if addr == t:
            return True
    if addr in {str(v).lower() for v in c.get("contacts", {}).values() if c.get("contacts_trusted", False)}:
        return True
    return addr in sent_addresses()


def resolve_recipient(who):
    """'bob@x.com' -> address; 'mum' -> from contacts; otherwise None."""
    m = ADDR_RE.search(who)
    if m:
        return m.group(0)
    w = who.strip().lower()
    for name, addr in _config().get("contacts", {}).items():
        if name.lower() == w or name.lower() in w.split():
            return addr
    return None


def find_reply_target(who):
    """Latest email in the INBOX from `who` -> dict with what is needed to reply."""
    q = re.sub(r"[^A-Za-z0-9@._ -]", "", who).strip()
    if not q:
        return None
    box = None
    try:
        box = _login_imap()
        box.select("INBOX", readonly=True)
        typ, data = box.search(None, "FROM", '"%s"' % q)
        ids = data[0].split() if typ == "OK" and data and data[0] else []
        if not ids:
            return None
        typ, parts = box.fetch(ids[-1], "(BODY.PEEK[HEADER.FIELDS (FROM REPLY-TO SUBJECT MESSAGE-ID REFERENCES)])")
        if typ != "OK" or not parts or not isinstance(parts[0], tuple):
            return None
        msg = email.message_from_bytes(parts[0][1])
        addr = parseaddr(msg.get("Reply-To") or msg.get("From") or "")[1]
        if not ADDR_RE.fullmatch(addr or ""):
            return None
        return {
            "to": addr,
            "subject": _clean(_dec(msg.get("Subject")), 150),
            "message_id": (msg.get("Message-ID") or "").strip(),
            "references": (msg.get("References") or "").strip(),
        }
    finally:
        try:
            if box:
                box.logout()
        except Exception:
            pass


# ------------------------------------------------------------------ safety rules
RISKY_WORDS = re.compile(
    r"\b(money|pay|paid|payment|invoice|transfer|bank|wire|password|passcode|pin number|"
    r"verification code|security code|one-time|credit card|card number|account number|refund|"
    r"salary|loan|crypto|bitcoin|gift ?cards?|delete|deleted|terminate|resign|lawyer|legal|"
    r"lawsuit|sue|contract|confidential|urgent|ssn|passport)\b", re.I)
LINK_RE = re.compile(r"(https?://|www\.)", re.I)
_auto_times = []


def _auto_budget_left():
    now = time.time()
    _auto_times[:] = [t for t in _auto_times if now - t < 3600]
    return int(_config().get("max_auto_per_hour", 10)) - len(_auto_times)


def assess(draft, instruction=""):
    """Returns (can_auto_send, [reasons it must wait]). Plain code, no model involved."""
    c = _config()
    reasons = []
    if not c.get("autosend", True):
        reasons.append("automatic sending is switched off")
    to = draft["to"]
    if not is_trusted(to):
        reasons.append(f"{to} is not someone you've emailed before")
    text = f"{draft['subject']}\n{draft['body']}\n{instruction}"
    if LINK_RE.search(text):
        reasons.append("it contains a link")
    words = set(w.lower() for w in RISKY_WORDS.findall(text))
    extra = [w.lower() for w in c.get("extra_risky_words", [])]
    words |= {w for w in extra if w and w in text.lower()}
    if words:
        reasons.append("it mentions " + ", ".join(sorted(words)[:4]))
    if len(draft["body"]) > 1200:
        reasons.append("it is unusually long")
    if not draft["body"].strip():
        reasons.append("the body is empty")
    if _auto_budget_left() <= 0:
        reasons.append("too many automatic emails were sent this hour")
    return (not reasons), reasons


# ------------------------------------------------------------------ drafts and sending
_lock = threading.Lock()
_pending = {"draft": None, "t": 0.0}


def build_draft(to, subject, body, reply=None):
    clean = lambda s: re.sub(r"[\r\n]+", " ", s).strip()
    d = {"to": clean(to), "subject": clean(subject)[:200] or "(no subject)", "body": body.strip()}
    if reply:
        d["in_reply_to"] = reply.get("message_id", "")
        d["references"] = (reply.get("references", "") + " " + reply.get("message_id", "")).strip()
    return d


def send_mail(draft, how="auto"):
    """Actually send. Raises on failure."""
    c = _config()
    if not ADDR_RE.fullmatch(draft["to"]):
        raise ValueError("bad recipient address")
    msg = EmailMessage()
    msg["From"] = c["address"]
    msg["To"] = draft["to"]
    msg["Subject"] = draft["subject"]
    msg["Message-ID"] = make_msgid()
    if draft.get("in_reply_to"):
        msg["In-Reply-To"] = draft["in_reply_to"]
        msg["References"] = draft["references"]
    msg.set_content(draft["body"])
    with smtplib.SMTP_SSL(c["smtp_host"], int(c["smtp_port"]), timeout=30) as s:
        s.login(c["address"], c["app_password"])
        s.send_message(msg)
    if how == "auto":
        _auto_times.append(time.time())
    try:
        with LOG_PATH.open("a", encoding="utf-8") as f:
            f.write(json.dumps({"ts": time.strftime("%Y-%m-%d %H:%M:%S"), "how": how,
                                "to": draft["to"], "subject": draft["subject"]}) + "\n")
    except Exception:
        pass


def hold(draft, reasons):
    with _lock:
        _pending.update(draft=dict(draft, reasons=reasons), t=time.time())


def pending():
    with _lock:
        d = _pending["draft"]
        if d and time.time() - _pending["t"] > PENDING_TTL:
            _pending["draft"] = None
            return None
        return d


def take_pending():
    with _lock:
        d = pending_unlocked()
        _pending["draft"] = None
        return d


def pending_unlocked():
    d = _pending["draft"]
    if d and time.time() - _pending["t"] > PENDING_TTL:
        return None
    return d


# ------------------------------------------------------------------ understanding the request
_LEAD = r"^\s*(?:please\s+|can you\s+|could you\s+|jarvis[, ]+)*"
_WHO = r"(?P<who>[\w@.+'-]+(?:\s+[\w'-]+)??)"
_SEP = (r"(?:\s+(?:saying|that says|and say|and tell\s+\w+|telling\s+\w+|asking|to say|about|with)\s+|\s*[:,]\s*)"
        r"(?P<rest>.+?)\s*$")
SEND_RE = re.compile(
    _LEAD + r"(?:(?:send|write|draft|compose)\s+(?:an?\s+)?(?:e-?mail|mail|message)\s+to|e-?mail)\s+" + _WHO + _SEP,
    re.I | re.S)
REPLY_RE = re.compile(
    _LEAD + r"(?:reply|respond|answer)\s+to\s+(?:the\s+|my\s+|that\s+)?(?:(?:last|latest|new)\s+)?"
    r"(?:(?:e-?mail|mail|message)\s+)?(?:from\s+)?" + _WHO + _SEP,
    re.I | re.S)

APPROVE = {"yes", "yes send it", "yes send", "send it", "send", "go ahead", "yes go ahead", "approve",
           "approved", "i approve", "confirm", "do it", "yes do it", "yes please", "yep send it",
           "ok send it", "okay send it", "yes approve"}
CANCEL = {"cancel", "cancel it", "no", "no dont send", "dont send", "dont send it", "no dont send it",
          "discard", "discard it", "never mind", "nevermind", "scrap it", "no cancel", "stop"}


def parse_request(text):
    """('send'|'reply', who, instruction) or None."""
    m = REPLY_RE.match(text)
    if m:
        return ("reply", m.group("who").strip(), m.group("rest").strip())
    m = SEND_RE.match(text)
    if m:
        return ("send", m.group("who").strip(), m.group("rest").strip())
    return None


def approval(text):
    """'approve' / 'cancel' / None. Only the WHOLE utterance counts, and only while a draft waits."""
    if not pending():
        return None
    t = re.sub(r"[^a-z ]", "", text.lower().replace("'", "")).strip()
    t = re.sub(r"\s+", " ", t)
    if t in APPROVE:
        return "approve"
    if t in CANCEL:
        return "cancel"
    return None


def friendly_error(e):
    s = str(e)
    if "AUTHENTICATIONFAILED" in s or "Invalid credentials" in s or "LOGIN" in s.upper() or "535" in s:
        return ("Gmail refused the login. Use a Google APP PASSWORD (not your normal password), "
                "with 2-step verification turned on, and check the address in email.json.")
    if "timed out" in s or "getaddrinfo" in s or "Network" in s:
        return "I couldn't reach the mail server. Check the internet connection."
    return "Email error: " + s[:160]
