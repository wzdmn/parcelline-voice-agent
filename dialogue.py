"""Synthetic demo. A local intent model proposes; explicit rules commit."""
from __future__ import annotations

import json
import sqlite3
import re
from support import classify_request, demo_unit
from dataclasses import dataclass, field

# --------------------------------------------------------------------------
# Synthetic demo parcels (labelled as such in every surface)
# --------------------------------------------------------------------------
PARCELS = {
    "PL1001": {
        "status": "on track",
        "eta": "tomorrow by 6 PM",
        "route": "Shenzhen to Chicago",
        "exception": None,
        "detail": "It cleared customs yesterday and is at the regional sorting hub.",
        "actions": ["reschedule", "address note", "escalate"],
    },
    "PL2002": {
        "status": "held in customs",
        "eta": "delayed, currently estimated in four days",
        "route": "Guangzhou to Los Angeles",
        "exception": "customs hold",
        "detail": ("Customs is asking for a clearer description of the contents "
                   "before release. No duty payment is due from you right now."),
        "actions": ["escalate", "address note", "reschedule"],
    },
    "PL3003": {
        "status": "delivery attempted, address issue",
        "eta": "can be redelivered tomorrow once the address note is fixed",
        "route": "Shanghai to Seattle",
        "exception": "address issue",
        "detail": ("The courier could not find the unit number at the building "
                   "entrance, so the parcel is back at the local depot."),
        "actions": ["address note", "reschedule", "escalate"],
    },
    "PL4004": {
        "status": "delayed in transit",
        "eta": "in three days, one day later than first promised",
        "route": "Yiwu to Dallas",
        "exception": "weather delay",
        "detail": "A storm closed the transit hub for a day. The parcel is moving again.",
        "actions": ["reschedule", "escalate", "address note"],
    },
    "PL5005": {
        "status": "out for delivery",
        "eta": "today by 8 PM",
        "route": "Dongguan to New York",
        "exception": None,
        "detail": "It is on the courier's van in your neighbourhood now.",
        "actions": ["address note", "reschedule", "escalate"],
    },
}

WELCOME = ("Hi, this is the ParcelLine demo. Use sample data only. "
           "Say P L three zero zero three, or enter three zero zero three on your keypad.")

_DIGIT_WORDS = {
    "zero": "0", "oh": "0", "o": "0", "one": "1", "two": "2", "three": "3",
    "four": "4", "five": "5", "six": "6", "seven": "7", "eight": "8",
    "nine": "9",
}


def extract_tracking_id(text: str):
    """Find a tracking ID in spoken/typed text.

    Accepts PL2002, pl-2002, 'P L two zero zero two', or a bare 4-digit
    number (interpreted as PL + digits, matching the keypad flow).
    Returns the normalised ID or None.
    """
    if not text:
        return None
    lowered = text.lower()
    # Spoken digit words -> digits, but keep letters for the PL prefix.
    words = re.findall(r"[a-z]+|\d+", lowered)
    converted = "".join(_DIGIT_WORDS.get(w, w) for w in words)
    m = re.search(r"pl(\d{4})(?!\d)", converted)
    if m:
        return "PL" + m.group(1)
    m = re.search(r"(?<!\d)(\d{4})(?!\d)", converted)
    if m:
        return "PL" + m.group(1)
    return None


def _contains(text: str, *phrases: str) -> bool:
    return any(p in text for p in phrases)


@dataclass
class Reply:
    text: str
    end: bool = False          # end the relay session after speaking
    handoff: str | None = None  # JSON string for end message handoffData


@dataclass
class Session:
    session_id: str = "local"
    state: str = "await_tracking"   # await_tracking|await_action|await_confirm|await_address_note|done
    tracking_id: str | None = None
    pending_action: str | None = None
    pending_detail: str = ""
    attempts: int = 0               # bad tracking IDs
    fallbacks: int = 0              # unrecognised turns in a row
    interrupts: int = 0
    just_interrupted: bool = False
    dtmf_buffer: str = ""
    actions_taken: list = field(default_factory=list)
    log: list = field(default_factory=list)   # structured call log entries
    last_agent_text: str = ""

    def record(self, kind: str, **fields):
        entry = {"session": self.session_id, "kind": kind, **fields}
        self.log.append(entry)
        return entry


class DialogueEngine:
    def __init__(self, tickets=None):
        # A store is provided by the server; isolated unit tests can run in memory.
        self.tickets = tickets

    # -- interrupt / barge-in ------------------------------------------------
    def note_interrupt(self, session: Session, utterance_until_interrupt: str = ""):
        """Caller talked over the agent. Drop the truncated turn from the
        log's notion of 'what was heard', keep dialogue state, and flag the
        next reply to acknowledge briefly. Returns None: on a real call we
        stay silent and wait for the caller's next prompt."""
        session.interrupts += 1
        session.just_interrupted = True
        session.record("interrupt", state=session.state)
        # Preserve the last full reply for "repeat". Do not retain raw interrupt data.
        return None

    # -- DTMF -----------------------------------------------------------------
    def handle_dtmf(self, session: Session, digit: str):
        """Keypad entry: 4 digits = tracking number, # submits early,
        * clears. Returns a Reply when a lookup/action completes, else None
        (stay silent while they are still typing)."""
        digit = str(digit).strip()
        session.record("dtmf")
        if digit == "*":
            session.dtmf_buffer = ""
            return Reply("Cleared. Please type the four digits of your tracking number.")
        if digit == "#":
            buf, session.dtmf_buffer = session.dtmf_buffer, ""
            if len(buf) == 4:
                return self.handle(session, "PL" + buf)
            return Reply("I need four digits. For example, two zero zero two.")
        if digit.isdigit():
            session.dtmf_buffer += digit
            if len(session.dtmf_buffer) >= 4:
                buf, session.dtmf_buffer = session.dtmf_buffer[:4], ""
                return self.handle(session, "PL" + buf)
            return None
        return None

    # -- main entry -------------------------------------------------------------
    def handle(self, session: Session, text: str) -> Reply:
        raw = text.strip()[:500] if isinstance(text, str) else ""
        t = raw.lower()
        session.record("caller", state=session.state)
        if t:
            session.dtmf_buffer = ""
        prefix = ""
        if session.just_interrupted:
            session.just_interrupted = False
            prefix = "Sorry about that. "

        try:
            reply = self._dispatch(session, raw, t)
        except sqlite3.Error:
            self._clear_pending(session)
            session.state = "await_action" if session.tracking_id else "await_tracking"
            reply = Reply("I couldn't verify a saved demo ticket. Please try again.")
        if prefix and not reply.end:
            reply = Reply(prefix + reply.text, end=reply.end, handoff=reply.handoff)
        session.last_agent_text = reply.text
        session.record("agent", state=session.state, end=reply.end)
        return reply

    def _dispatch(self, session: Session, raw: str, t: str) -> Reply:
        if session.state == "done":
            return Reply("This demo call is over. Start a new call.", end=True)
        if not t:
            return Reply("Sorry, I didn't catch that. " + self._prompt_for(session))

        if _contains(t, "goodbye", "bye", "that's all", "thats all", "hang up"):
            self._clear_pending(session)
            session.state = "done"
            return Reply("Thanks for calling ParcelLine. Goodbye.", end=True)

        if _contains(t, "repeat", "say that again", "what did you say"):
            if session.last_agent_text:
                return Reply(session.last_agent_text)
            return Reply(WELCOME)

        # Never infer approval from a substring or a new/different parcel ID.
        words = " ".join(re.findall(r"[a-z0-9]+", t.replace("’", "'").replace("'", "")))
        negative = re.search(
            r"\b(no|not|nope|nah|dont|do not|cancel|stop|never mind|nevermind|"
            r"wait|hold on|incorrect|wrong|unsure|scratch that|negative)\b", words)
        if session.state in ("await_confirm", "await_address_note") and negative:
            action = session.pending_action
            self._clear_pending(session)
            session.state = "await_action"
            return Reply(f"Okay, I cancelled the {action}. Nothing was saved. "
                         + self._action_menu(session))
        if session.state == "await_confirm":
            if session.pending_action == "address note" and demo_unit(raw):
                return self._collect_unit(session, raw)  # read back any correction first
            if words in {"yes", "yes please", "yes confirm", "yes thats correct",
                         "confirm", "i confirm", "go ahead", "correct", "thats correct"}:
                return self._apply_action(session)
            return self._confirm_action(session, session.pending_action, session.pending_detail)

        tid = extract_tracking_id(raw)
        if tid and session.state != "await_address_note":
            return self._lookup(session, tid)

        if session.state == "await_tracking":
            if _contains(t, "human", "agent", "person", "escalat"):
                return Reply("This is a simulated hotline, not a live support queue. "
                             "Please say a demo parcel ID first.")
            session.attempts += 1
            if session.attempts >= 3:
                return self._unrecognized_id(session)
            return Reply(
                "I couldn't find a tracking I D in that. It looks like P L "
                "followed by four digits, for example P L two zero zero two. "
                "Please try again, or type the four digits on your keypad.")

        if session.state == "await_address_note":
            return self._collect_unit(session, raw)

        if session.state == "await_action":
            if negative:
                return Reply("Nothing changed. " + self._action_menu(session))
            action = self._detect_action(t)
            if action:
                if action == "address note":
                    return self._collect_unit(session, raw)
                return self._confirm_action(session, action)
            if _contains(t, "status", "where", "eta", "when", "arrive", "update"):
                return Reply(self._status_text(session) + " " + self._action_menu(session))
            if _contains(t, "another", "different parcel", "new tracking"):
                session.state, session.tracking_id = "await_tracking", None
                return Reply("Sure. Please say the next tracking I D.")
            return self._fallback(session, raw)

        return self._fallback(session, raw)

    # -- pieces -----------------------------------------------------------------
    @staticmethod
    def _clear_pending(session):
        session.pending_action = None
        session.pending_detail = ""

    def _collect_unit(self, session, raw):
        unit = demo_unit(raw)
        if not unit:
            session.state = "await_address_note"
            session.pending_action = "address note"
            return Reply("What should the demo note say? Use only unit 4 B or unit 5 C.")
        return self._confirm_action(session, "address note", detail="unit " + unit)

    def _detect_action(self, t: str):
        if _contains(t, "escalat", "human", "real person", "agent", "complaint", "supervisor", "support ticket"):
            return "escalate"
        if _contains(t, "reschedul", "change the day", "another day", "deliver later",
                     "deliver tomorrow", "redeliver"):
            return "reschedule"
        if _contains(t, "address", "unit", "note for", "add a note", "add note") or demo_unit(t):
            return "address note"
        return None

    def _unrecognized_id(self, session):
        session.state = "done"
        return Reply("Sorry, I couldn't identify a demo parcel. No human specialist "
                     "is connected. Please call back with a sample ID.", end=True,
                     handoff=json.dumps({"reason": "unknown_demo_id"}))

    def _lookup(self, session: Session, tid: str) -> Reply:
        parcel = PARCELS.get(tid)
        if parcel is None:
            self._clear_pending(session)
            session.tracking_id = None
            session.state = "await_tracking"
            session.attempts += 1
            if session.attempts >= 3:
                return self._unrecognized_id(session)
            return Reply(
                f"I don't have a parcel {self._spell(tid)} in this demo system. "
                "Demo parcels run from P L one zero zero one to P L five zero "
                "zero five. Please check the number and try again.")
        self._clear_pending(session)
        session.tracking_id = tid
        session.attempts = 0
        session.fallbacks = 0
        session.state = "await_action"
        session.record("lookup", tracking_id=tid, exception=parcel["exception"])
        if tid == "PL3003":
            return Reply("There’s an address issue: the courier couldn’t find your unit. "
                         "Say add a note, or ask for the delivery status.")
        return Reply(self._status_text(session) + " " + self._action_menu(session))

    def _status_text(self, session: Session) -> str:
        p = PARCELS[session.tracking_id]
        text = (f"Parcel {self._spell(session.tracking_id)}, {p['route']}, "
                f"is {p['status']}. Estimated arrival: {p['eta']}. {p['detail']}")
        if p["exception"]:
            text = f"There is an exception on this parcel: {p['exception']}. " + text
        return text

    def _action_menu(self, session: Session) -> str:
        p = PARCELS[session.tracking_id]
        labels = {"reschedule": "reschedule delivery",
                  "address note": "add an address note",
                  "escalate": "open a demo support ticket"}
        choices = [labels[a] for a in p["actions"]]
        options = ", ".join(choices[:-1]) + ", or " + choices[-1]
        return f"I can {options}. What would you like to do?"

    def _prompt_for(self, session: Session) -> str:
        if session.state == "await_tracking":
            return "Please say your tracking I D, for example P L two zero zero two."
        if session.state == "await_action" and session.tracking_id:
            return self._action_menu(session)
        if session.state == "await_confirm":
            return "Please say yes to confirm, or no to cancel."
        if session.state == "await_address_note":
            return "Use demo unit 4 B or 5 C."
        return WELCOME

    def _confirm_action(self, session: Session, action: str, detail: str = "") -> Reply:
        session.pending_action = action
        session.fallbacks = 0
        session.state = "await_confirm"
        session.pending_detail = detail
        what = {
            "reschedule": "request a simulated redelivery on the next available day",
            "address note": f"save a demo address note for {detail}",
            "escalate": "open a simulated support ticket for this parcel",
        }[action]
        return Reply(f"For parcel {self._spell(session.tracking_id)}, should I {what}? "
                     "Say yes to confirm, or no to cancel.")

    def _apply_action(self, session: Session) -> Reply:
        action = session.pending_action
        detail = session.pending_detail
        if action == "escalate":
            return self._escalate(session, reason="caller confirmed escalation")
        ref = self._reference(session, action)
        self._clear_pending(session)
        session.actions_taken.append({"action": action, "ref": ref})
        session.state = "await_action"
        session.record("action", action=action, ref=ref)
        done = ("Your demo redelivery request is saved." if action == "reschedule"
                else f"Demo note saved for {detail}.")
        return Reply(f"Done. {done} Your reference code is {self._spell(ref)}. "
                     "Anything else for this parcel, or say goodbye to finish.")

    def _escalate(self, session: Session, reason: str) -> Reply:
        ref = self._reference(session, "escalate")
        self._clear_pending(session)
        session.actions_taken.append({"action": "escalate", "ref": ref})
        session.state = "done"
        session.record("escalate", ref=ref)
        handoff = json.dumps({"reason": reason, "tracking_id": session.tracking_id,
                              "reference": ref, "simulation": True})
        return Reply(
            "Demo support ticket saved. No human specialist is connected. "
            f"Your reference code is {self._spell(ref)}. Goodbye.",
            end=True, handoff=handoff)

    def _reference(self, session: Session, action: str) -> str:
        base = session.tracking_id or "PL0000"
        if self.tickets is not None:
            unit = session.pending_detail.removeprefix("unit ") if action == "address note" else ""
            return self.tickets.save(base, action, unit)
        n = len(session.actions_taken) + 1
        code = {"reschedule": "RES", "address note": "ADR", "escalate": "ESC"}[action]
        return f"REF-{base}-{code}{n}"

    @staticmethod
    def _spell(code: str) -> str:
        """'PL2002' -> 'P L two zero zero two' so TTS reads it clearly."""
        digits = {"0": "zero", "1": "one", "2": "two", "3": "three", "4": "four",
                  "5": "five", "6": "six", "7": "seven", "8": "eight", "9": "nine"}
        return " ".join(digits.get(ch, ch) for ch in code.replace("-", " "))

    def _fallback(self, session: Session, raw: str) -> Reply:
        intent = classify_request(raw)
        if intent == "unit" and session.tracking_id == "PL3003":
            session.fallbacks = 0
            session.record("intent", label="unit")
            return self._collect_unit(session, raw)
        if intent == "status":
            session.fallbacks = 0
            session.record("intent", label="status")
            return Reply(self._status_text(session) + " " + self._action_menu(session))
        session.fallbacks += 1
        if session.fallbacks >= 3:
            # Offer a ticket rather than saving one without consent.
            return self._confirm_action(session, "escalate")
        return Reply("Sorry, I didn't understand that. " + self._prompt_for(session))
