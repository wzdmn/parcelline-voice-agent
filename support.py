"""Bounded, offline intent model and a synthetic receipt ledger."""
import math
import re
import secrets
import sqlite3
from collections import Counter
from contextlib import closing


# Tiny, reproducible multinomial naive Bayes model. No user training data.
_EXAMPLES = {
    "unit": (
        "the driver missed my apartment number",
        "they could not find my flat",
        "the apartment number is missing",
        "I forgot to include my suite",
        "the courier couldn't find my door",
        "my building has a missing apartment",
        "they left off my apartment number",
    ),
    "status": (
        "how much longer until it arrives",
        "is it still stuck in customs",
        "what is the estimated arrival time",
        "has it shipped or arrived yet",
        "what happened to my package",
        "is my parcel still in transit",
    ),
    "other": (
        "I need to talk to someone",
        "can I pay the fees now",
        "the driver damaged my parcel",
        "how do I change the day",
        "do I owe anything for shipping",
        "can I return my order",
    ),
}
_WORDS = {label: Counter(re.findall(r"[a-z]+", " ".join(rows).lower()))
          for label, rows in _EXAMPLES.items()}
_VOCAB = set().union(*_WORDS.values())


def classify_request(text):
    """Return a proposed intent only. Never authorize a write from a model."""
    tokens = [w for w in re.findall(r"[a-z]+", text.lower()) if w in _VOCAB]
    if len(set(tokens)) < 2:
        return None
    scores = {}
    for label, counts in _WORDS.items():
        total = sum(counts.values()) + len(_VOCAB)
        scores[label] = sum(math.log((counts[w] + 1) / total) for w in tokens)
    first, second, *_ = sorted(scores, key=scores.get, reverse=True)
    if first == "other" or scores[first] - scores[second] < math.log(2):
        return None
    return first


def demo_unit(text):
    """Normalize only the two fictitious units; never retain arbitrary addresses."""
    matches = re.findall(
        r"\b(4|four|5|five)[\s-]*(b|bee|bravo|c|see|charlie)\b", text.lower())
    if len(matches) != 1:
        return None
    digit, letter = matches[0]
    unit = ("4" if digit in ("four", "4") else "5") + (
        "B" if letter in ("b", "bee", "bravo") else "C")
    return unit if unit in ("4B", "5C") else None


class Tickets:
    """Append-only SQLite ledger. No caller IDs, transcripts, or free text."""
    def __init__(self, path):
        self.path = path
        with closing(self._open()) as db, db:
            db.execute("""CREATE TABLE IF NOT EXISTS tickets (
                ref TEXT PRIMARY KEY, parcel TEXT NOT NULL, action TEXT NOT NULL,
                unit TEXT NOT NULL, created_utc TEXT DEFAULT CURRENT_TIMESTAMP)""")

    def _open(self):
        return sqlite3.connect(self.path, timeout=2)

    def save(self, parcel, action, unit=""):
        if parcel not in {"PL1001", "PL2002", "PL3003", "PL4004", "PL5005", "PL0000"}:
            raise ValueError("Only synthetic parcel IDs are supported")
        if unit not in {"", "4B", "5C"}:
            raise ValueError("Not a demo unit")
        code = {"address note": "ADR", "reschedule": "RES", "escalate": "ESC"}[action]
        ref = f"REF-{parcel}-{code}{secrets.token_hex(3).upper()}"
        with closing(self._open()) as db, db:
            db.execute("INSERT INTO tickets(ref, parcel, action, unit) VALUES (?,?,?,?)",
                       (ref, parcel, action, unit))
        return ref

    def lookup(self, ref):
        with closing(self._open()) as db:
            db.row_factory = sqlite3.Row
            row = db.execute("SELECT * FROM tickets WHERE ref = ?", (ref,)).fetchone()
            return dict(row) if row else None
