#!/usr/bin/env python3
"""Local text demo or signed Twilio Conversation Relay server; see README."""
from __future__ import annotations

import argparse
import base64
import hashlib
import hmac
import time
from urllib.parse import parse_qs
import json
import os
import re
import struct
import sys
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from xml.sax.saxutils import escape as xml_escape

sys.path.insert(0, str(Path(__file__).resolve().parent))
from dialogue import DialogueEngine, Session, WELCOME, PARCELS  # noqa: E402
from support import Tickets  # noqa: E402

HERE = Path(__file__).resolve().parent
ENGINE = DialogueEngine()
WEB_SESSIONS: dict[str, tuple[float, Session]] = {}
LOCK = threading.Lock()


def log_event(**fields):
    """Structured call log: one JSON object per line on stdout."""
    print(json.dumps(fields, ensure_ascii=False), flush=True)


def phone_config():
    """One trusted DNS hostname for the public HTTPS and WSS endpoints."""
    host = os.environ.get("PARCELLINE_PUBLIC_HOST", "").lower()
    token = os.environ.get("TWILIO_AUTH_TOKEN", "")
    label = r"[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?"
    if (len(host) > 253 or not re.fullmatch(rf"{label}(?:\.{label})+", host)
            or not token.strip()):
        return None
    return host, token


def verify_twilio(path, signature, params=None):
    """Only fixed paths, form-encoded callbacks and a query-free WS handshake.

    See https://www.twilio.com/docs/usage/security#validating-requests .
    Use sorted unique values like Twilio's RequestValidator for form fields.
    """
    config = phone_config()
    if not config or not signature or path not in ("/twiml", "/handoff", "/ws"):
        return False
    host, token = config
    urls = [f"https://{host}{path}"]
    if path == "/ws":
        # The TLS terminator sees HTTPS and Conversation Relay dials WSS.
        # Twilio documents a possible trailing slash for WS signature checks.
        urls = [f"{scheme}://{host}/ws{suffix}"
                for scheme in ("wss", "https") for suffix in ("", "/")]
    fields = "".join(name + value for name in sorted(params or {})
                     for value in sorted(set(params[name])))
    for url in urls:
        digest = hmac.new(token.encode(), (url + fields).encode(), hashlib.sha1).digest()
        if hmac.compare_digest(base64.b64encode(digest), signature.encode()):
            return True
    return False


def build_twiml(host: str | None = None, ws_url: str | None = None) -> str:
    """Build TwiML using only explicit configuration; never trust proxy headers."""
    if not ws_url and not host:
        raise ValueError("A public hostname or WS URL is required")
    url = ws_url or f"wss://{host}/ws"
    hints = ("ParcelLine, tracking, customs, reschedule, escalate, "
             "P L one zero zero one, P L two zero zero two, "
             "P L three zero zero three, P L four zero zero four, "
             "P L five zero zero five")
    attrs = {
        "url": url,
        "welcomeGreeting": WELCOME,
        "language": "en-US",
        "interruptible": "any",
        "dtmfDetection": "true",
        "hints": hints,
    }
    attr_text = " ".join(f'{k}="{xml_escape(str(v), {chr(34): "&quot;"})}"'
                         for k, v in attrs.items())
    return ('<?xml version="1.0" encoding="UTF-8"?>'
            f'<Response><Connect action="/handoff" method="POST"><ConversationRelay {attr_text}>'
            '<Parameter name="app" value="ParcelLine"/>'
            '</ConversationRelay></Connect></Response>')


def build_handoff_twiml(handoff_data: str = "") -> str:
    """Repeat the reference from a signed callback. Never claim a transfer."""
    try:
        data = json.loads(handoff_data or "{}")
    except ValueError:
        data = {}
    if not isinstance(data, dict):
        data = {}
    ref = data.get("reference", "")
    if isinstance(ref, str) and re.fullmatch(r"REF-PL[0-9]{4}-ESC[A-F0-9]+", ref):
        say = ("Demo ticket " + DialogueEngine._spell(ref)
               + ". No live transfer was made. Goodbye.")
    elif data.get("reason") == "unknown_demo_id":
        say = "No demo parcel was identified. Please call back with a sample ID. Goodbye."
    else:
        say = "Thank you for trying the ParcelLine demo. Goodbye."
    return ('<?xml version="1.0" encoding="UTF-8"?>'
            f'<Response><Say>{xml_escape(say)}</Say><Hangup/></Response>')


# ---------------------------------------------------------------------------
# Conversation Relay session (transport-agnostic, unit-testable)
# ---------------------------------------------------------------------------
class RelaySession:
    """Feed it decoded JSON messages; it returns outbound JSON messages.

    `send` is optional: when given (real socket), each outbound message is
    also passed to send(dict). Tests use a fake send / the return value.
    """

    def __init__(self, engine: DialogueEngine | None = None, send=None):
        self.engine = engine or ENGINE
        self.send = send
        self.session = Session(session_id="pending-setup")
        self.generation = 0  # bumped on interrupt to cancel stale replies

    def _emit(self, out: list, msg: dict):
        out.append(msg)
        if self.send:
            self.send(msg)

    def _speak(self, out: list, reply):
        # Final speech belongs to the signed Connect callback. Sending text
        # immediately before end can clip the receipt or say goodbye twice.
        if reply.end:
            message = {"type": "end"}
            if reply.handoff:
                message["handoffData"] = reply.handoff
            self._emit(out, message)
            return
        sentences = [s for s in re.findall(r"[^.!?]+[.!?]?\s*", reply.text) if s.strip()]
        for i, sentence in enumerate(sentences):
            self._emit(out, {"type": "text", "token": sentence,
                             "last": i == len(sentences) - 1})

    def handle_message(self, msg: dict) -> list:
        out: list = []
        if not isinstance(msg, dict):
            log_event(event="relay_bad_message")
            return out
        mtype = msg.get("type")

        if mtype == "setup":
            self.session.session_id = "relay"
            self.session.record("setup")
            log_event(event="call_setup")
            # No text reply: welcomeGreeting in the TwiML already spoke.

        elif mtype == "prompt":
            if msg.get("last") is not True:
                return out  # partial transcript; wait for the final one
            text = msg.get("voicePrompt", "")
            gen = self.generation
            reply = self.engine.handle(self.session, text)
            if gen != self.generation:
                return out  # interrupted mid-generation; drop stale reply
            log_event(event="turn", state=self.session.state, end=reply.end)
            self._speak(out, reply)

        elif mtype == "interrupt":
            self.generation += 1  # cancel anything still being generated
            self.engine.note_interrupt(
                self.session, msg.get("utteranceUntilInterrupt", ""))
            log_event(event="interrupt")
            # Stay silent; the caller's next prompt drives the next reply.

        elif mtype == "dtmf":
            reply = self.engine.handle_dtmf(self.session, msg.get("digit", ""))
            if reply is not None:
                self._speak(out, reply)

        elif mtype == "error":
            log_event(event="relay_error")

        else:
            # Unknown message: log and ignore. Replying with garbage risks
            # Twilio error 64107 / connection close after repeated junk.
            log_event(event="relay_unknown")
        return out


# ---------------------------------------------------------------------------
# Minimal RFC 6455 WebSocket framing
# ---------------------------------------------------------------------------
WS_GUID = "258EAFA5-E914-47DA-95CA-C5AB0DC85B11"


def ws_accept_key(key: str) -> str:
    digest = hashlib.sha1((key + WS_GUID).encode()).digest()
    return base64.b64encode(digest).decode()


def encode_frame(payload: bytes, opcode: int = 0x1) -> bytes:
    header = bytearray([0x80 | opcode])
    n = len(payload)
    if n < 126:
        header.append(n)
    elif n < 65536:
        header.append(126)
        header += struct.pack(">H", n)
    else:
        header.append(127)
        header += struct.pack(">Q", n)
    return bytes(header) + payload


def read_frame(rfile):
    """Return (opcode, payload_bytes) or (None, b'') on EOF.
    Handles masking and 16/64-bit lengths. Fragmentation is reassembled
    by the caller via continuation frames (opcode 0)."""
    head = rfile.read(2)
    if len(head) < 2:
        return None, b""
    b0, b1 = head
    fin = bool(b0 & 0x80)
    opcode = b0 & 0x0F
    masked = bool(b1 & 0x80)
    length = b1 & 0x7F
    if length == 126:
        length = struct.unpack(">H", rfile.read(2))[0]
    elif length == 127:
        length = struct.unpack(">Q", rfile.read(8))[0]
    if length > 65536:
        return None, b""
    mask = rfile.read(4) if masked else b""
    payload = b""
    while len(payload) < length:
        chunk = rfile.read(length - len(payload))
        if not chunk:
            return None, b""
        payload += chunk
    if masked:
        payload = bytes(c ^ mask[i % 4] for i, c in enumerate(payload))
    return (opcode, payload, fin)


# ---------------------------------------------------------------------------
# HTTP + WebSocket server
# ---------------------------------------------------------------------------
class Handler(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"

    def log_message(self, fmt, *args):  # keep stdout for structured logs
        log_event(event="http")  # no request target, query string, caller or body

    def _send(self, code, body: bytes, content_type: str):
        self.send_response(code)
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(body)

    def _authorized(self, params=None):
        return verify_twilio(self.path, self.headers.get("X-Twilio-Signature"), params)

    def _denied(self):
        self._send(403, b"forbidden", "text/plain")

    def do_GET(self):
        path = self.path.split("?")[0]
        if path in ("/", "/demo", "/demo.html"):
            page = HERE / "demo.html"
            body = page.read_bytes() if page.exists() else b"ParcelLine"
            self._send(200, body, "text/html; charset=utf-8")
        elif path == "/health":
            self._send(200, b'{"ok": true, "app": "ParcelLine"}',
                       "application/json")
        elif path == "/api/parcels":
            demo = {k: {"status": v["status"], "exception": v["exception"]}
                    for k, v in PARCELS.items()}
            self._send(200, json.dumps({"synthetic_demo_data": demo}).encode(),
                       "application/json")
        elif path == "/ws":
            if not self._authorized():
                return self._denied()
            self._websocket()
        else:
            self._send(404, b"not found", "text/plain")

    def do_POST(self):
        path = self.path.split("?")[0]
        try:
            size = int(self.headers.get("Content-Length") or 0)
            if not 0 <= size <= 65536:
                raise ValueError
        except ValueError:
            self.close_connection = True
            return self._send(413, b"invalid request size", "text/plain")
        body = self.rfile.read(size)
        if path in ("/twiml", "/handoff"):
            if self.headers.get_content_type() != "application/x-www-form-urlencoded":
                return self._denied()
            try:
                form = parse_qs(body.decode(), keep_blank_values=True, max_num_fields=256)
            except ValueError:
                return self._denied()
            if not self._authorized(form):
                return self._denied()
            if path == "/twiml":
                return self._send(200, build_twiml(phone_config()[0]).encode(),
                                  "text/xml; charset=utf-8")
            handoff = (form.get("HandoffData") or [""])[0]
            log_event(event="connect_end", has_handoff=bool(handoff))
            self._send(200, build_handoff_twiml(handoff).encode(),
                       "text/xml; charset=utf-8")
        elif path == "/api/chat":
            try:
                data = json.loads(body or b"{}")
            except ValueError:
                data = {}
            if not isinstance(data, dict):
                return self._send(400, b"expected object", "text/plain")
            sid = data.get("session_id")
            if not isinstance(sid, str) or not re.fullmatch(r"[A-Za-z0-9-]{8,80}", sid):
                return self._send(400, b"invalid demo session", "text/plain")
            with LOCK:
                now = time.monotonic()
                for old in [k for k, v in WEB_SESSIONS.items() if now - v[0] > 900]:
                    WEB_SESSIONS.pop(old)
                if len(WEB_SESSIONS) >= 100 and sid not in WEB_SESSIONS:
                    WEB_SESSIONS.pop(min(WEB_SESSIONS, key=lambda k: WEB_SESSIONS[k][0]))
                session = WEB_SESSIONS.get(sid, (now, None))[1] or Session(session_id=sid)
                receipt = None
                if data.get("reset"):
                    session = Session(session_id=sid)
                    reply_text, end = WELCOME, False
                else:
                    before = len(session.actions_taken)
                    reply = ENGINE.handle(session, data.get("text", ""))
                    if len(session.actions_taken) > before:
                        receipt = session.actions_taken[-1]["ref"]
                    reply_text, end = reply.text, reply.end
                WEB_SESSIONS[sid] = (now, session)
                state = session.state
            self._send(200, json.dumps(
                {"reply": reply_text, "state": state, "end": end, "receipt": receipt}).encode(),
                "application/json")
        else:
            self._send(404, b"not found", "text/plain")

    def _websocket(self):
        key = self.headers.get("Sec-WebSocket-Key")
        if (not key or self.headers.get("Upgrade", "").lower() != "websocket"
                or self.headers.get("Sec-WebSocket-Version") != "13"):
            self._send(400, b"websocket upgrade required", "text/plain")
            return
        self.send_response(101, "Switching Protocols")
        self.send_header("Upgrade", "websocket")
        self.send_header("Connection", "Upgrade")
        self.send_header("Sec-WebSocket-Accept", ws_accept_key(key))
        self.end_headers()
        self.close_connection = True

        def send(msg: dict):
            self.wfile.write(encode_frame(json.dumps(msg).encode()))
            self.wfile.flush()

        relay = RelaySession(send=send)
        fragments = b""
        try:
            while True:
                frame = read_frame(self.rfile)
                if frame[0] is None:
                    break
                opcode, payload, fin = frame
                if opcode == 0x8:      # close
                    self.wfile.write(encode_frame(b"", opcode=0x8))
                    break
                if opcode == 0x9:      # ping -> pong
                    self.wfile.write(encode_frame(payload, opcode=0xA))
                    self.wfile.flush()
                    continue
                if opcode in (0x1, 0x2, 0x0):
                    if len(fragments) + len(payload) > 65536:
                        break
                    fragments += payload
                    if not fin:
                        continue
                    raw, fragments = fragments, b""
                    try:
                        relay.handle_message(json.loads(raw.decode()))
                    except (ValueError, UnicodeDecodeError):
                        log_event(event="relay_bad_json")
        except (OSError, struct.error, IndexError) as exc:
            log_event(event="ws_closed",
                      error=type(exc).__name__)
        finally:
            log_event(event="call_ended", turns=len(relay.session.log),
                      actions=len(relay.session.actions_taken))


def serve(port: int):
    bind = "0.0.0.0" if phone_config() else "127.0.0.1"
    server = ThreadingHTTPServer((bind, port), Handler)
    log_event(event="listening", port=port)
    print(f"ParcelLine on http://localhost:{port}  "
          f"(demo /, TwiML /twiml, relay ws /ws)", flush=True)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass


def simulate(turns: list[str]):
    """Text-mode call simulator: same engine, no Twilio needed."""
    session = Session(session_id="simulator")
    print(f"AGENT: {WELCOME}")
    if turns:
        script = iter(turns)
        get = lambda: next(script, None)  # noqa: E731
    else:
        get = lambda: input("YOU:   ")  # noqa: E731
    while True:
        try:
            text = get()
        except (EOFError, KeyboardInterrupt):
            print()
            break
        if text is None:
            break
        if turns:
            print(f"YOU:   {text}")
        if text.strip().lower() in ("interrupt", "[interrupt]"):
            ENGINE.note_interrupt(session, session.last_agent_text[:40])
            print("(barge-in: agent stops, waits for your next line)")
            continue
        reply = ENGINE.handle(session, text)
        print(f"AGENT: {reply.text}")
        if reply.end:
            if reply.handoff:
                print(f"HANDOFF: {reply.handoff}")
            break
    print("CALL LOG:")
    for entry in session.log:
        print(" ", json.dumps(entry, ensure_ascii=False))


def main():
    ap = argparse.ArgumentParser(description="ParcelLine voice agent")
    ap.add_argument("--port", type=int,
                    default=int(os.environ.get("PORT", "8000")))
    ap.add_argument("--simulate", nargs="*", metavar="TURN",
                    help="text-mode call; give turns or none for interactive")
    ap.add_argument("--ticket", metavar="REF", help="inspect a synthetic receipt locally")
    args = ap.parse_args()
    if (os.environ.get("PARCELLINE_PUBLIC_HOST") or os.environ.get("TWILIO_AUTH_TOKEN")) and not phone_config():
        ap.error("Set both PARCELLINE_PUBLIC_HOST (DNS name only) and TWILIO_AUTH_TOKEN")
    ENGINE.tickets = Tickets(os.environ.get("PARCELLINE_DB", "parcelline.sqlite3"))
    if args.ticket:
        row = ENGINE.tickets.lookup(args.ticket.upper())
        print(json.dumps(row or {"status": "not found"}))
        return
    if args.simulate is not None:
        simulate(args.simulate)
    else:
        serve(args.port)


if __name__ == "__main__":
    main()
