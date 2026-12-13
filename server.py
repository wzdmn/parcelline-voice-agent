#!/usr/bin/env python3
"""ParcelLine server -- Python standard library only, zero pip installs.

Endpoints
  POST/GET /twiml    TwiML for the Twilio number's Voice webhook:
                     <Connect><ConversationRelay url="wss://HOST/ws" .../>
  WS       /ws       Conversation Relay message protocol (see below)
  POST     /handoff  Conversation Relay `action` target after end-session;
                     returns TwiML that would route to a human queue
  GET      /         web demo page (demo.html)
  POST     /api/chat JSON {"session_id": ..., "text": ...} for the web demo
  GET      /health   {"ok": true}

Conversation Relay protocol (per Twilio docs / official tutorial):
  Twilio -> us   {"type":"setup","callSid":...,"from":...,"to":...,
                  "customParameters":{...}}
                 {"type":"prompt","voicePrompt":"...","lang":"en-US","last":true}
                 {"type":"interrupt","utteranceUntilInterrupt":"...",
                  "durationUntilInterruptMs":1234}
                 {"type":"dtmf","digit":"2"}
                 {"type":"error","description":"..."}
  Us -> Twilio   {"type":"text","token":"...","last":false} ... then
                 {"type":"text","token":"","last":true}
                 {"type":"end-session","handoffData":"<json string>"}

The WebSocket layer is a small RFC 6455 implementation (handshake, masked
client frames, fragmentation, ping/pong, close) so the whole entry runs
anywhere Python 3.10+ runs -- no FastAPI/uvicorn/websockets install needed
on the free host or tunnel machine used for judging.

Usage
  python3 server.py                 # serve on $PORT (default 8000)
  python3 server.py --simulate      # interactive text-mode call in terminal
  python3 server.py --simulate "PL2002" "escalate" "yes"   # scripted call
"""
from __future__ import annotations

import argparse
import base64
import hashlib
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

HERE = Path(__file__).resolve().parent
ENGINE = DialogueEngine()
WEB_SESSIONS: dict[str, Session] = {}
LOCK = threading.Lock()


def log_event(**fields):
    """Structured call log: one JSON object per line on stdout."""
    print(json.dumps(fields, ensure_ascii=False), flush=True)


def _mask(number: str | None) -> str:
    if not number:
        return ""
    return "***" + str(number)[-4:]


# ---------------------------------------------------------------------------
# TwiML
# ---------------------------------------------------------------------------
def build_twiml(host: str | None = None, ws_url: str | None = None) -> str:
    """Conversation Relay connect TwiML.

    ws_url (env PARCELLINE_WS_URL) wins; otherwise wss://<host>/ws where
    host is PARCELLINE_PUBLIC_HOST or the webhook request's Host header.
    Twilio requires wss:// (TLS) -- a tunnel/host provides that.
    """
    url = ws_url or os.environ.get("PARCELLINE_WS_URL")
    if not url:
        h = host or os.environ.get("PARCELLINE_PUBLIC_HOST") or "localhost:8000"
        url = f"wss://{h}/ws"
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
        "action": "/handoff",
    }
    attr_text = " ".join(f'{k}="{xml_escape(str(v), {chr(34): "&quot;"})}"'
                         for k, v in attrs.items())
    return ('<?xml version="1.0" encoding="UTF-8"?>'
            f'<Response><Connect><ConversationRelay {attr_text}>'
            '<Parameter name="app" value="ParcelLine"/>'
            '</ConversationRelay></Connect></Response>')


def build_handoff_twiml(handoff_data: str = "") -> str:
    """After end-session Twilio POSTs here. In production this would <Dial>
    a support queue; for the hackathon it speaks the summary and hangs up
    politely, which also proves the handoff payload arrived."""
    ref = ""
    try:
        ref = json.loads(handoff_data or "{}").get("reference", "")
    except (ValueError, AttributeError):
        pass
    say = ("You have reached the ParcelLine specialist queue. "
           + (f"Your reference code is {ref}. " if ref else "")
           + "A specialist would pick up here in production. Goodbye.")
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
        self.call_sid = None
        self.generation = 0  # bumped on interrupt to cancel stale replies

    def _emit(self, out: list, msg: dict):
        out.append(msg)
        if self.send:
            self.send(msg)

    def _speak(self, out: list, reply):
        # Stream sentence-by-sentence so TTS can start early, then the
        # empty-token last:true sentinel ends the turn.
        sentences = re.findall(r"[^.!?]+[.!?]?\s*", reply.text)
        for s in sentences:
            if s.strip():
                self._emit(out, {"type": "text", "token": s, "last": False})
        self._emit(out, {"type": "text", "token": "", "last": True})
        if reply.end:
            self._emit(out, {"type": "end-session",
                             "handoffData": reply.handoff or "{}"})

    def handle_message(self, msg: dict) -> list:
        out: list = []
        if not isinstance(msg, dict):
            log_event(event="relay_bad_message", call_sid=self.call_sid)
            return out
        mtype = msg.get("type")

        if mtype == "setup":
            self.call_sid = msg.get("callSid")
            self.session.session_id = self.call_sid or "unknown-call"
            self.session.record("setup", custom=msg.get("customParameters") or {})
            log_event(event="call_setup", call_sid=self.call_sid,
                      from_=_mask(msg.get("from")), to=_mask(msg.get("to")))
            # No text reply: welcomeGreeting in the TwiML already spoke.

        elif mtype == "prompt":
            if not msg.get("last", True):
                return out  # partial transcript; wait for the final one
            text = msg.get("voicePrompt", "")
            gen = self.generation
            reply = self.engine.handle(self.session, text)
            if gen != self.generation:
                return out  # interrupted mid-generation; drop stale reply
            log_event(event="turn", call_sid=self.call_sid,
                      caller=text, agent=reply.text,
                      state=self.session.state)
            self._speak(out, reply)

        elif mtype == "interrupt":
            self.generation += 1  # cancel anything still being generated
            self.engine.note_interrupt(
                self.session, msg.get("utteranceUntilInterrupt", ""))
            log_event(event="interrupt", call_sid=self.call_sid,
                      heard=msg.get("utteranceUntilInterrupt", ""),
                      duration_ms=msg.get("durationUntilInterruptMs"))
            # Stay silent; the caller's next prompt drives the next reply.

        elif mtype == "dtmf":
            reply = self.engine.handle_dtmf(self.session, msg.get("digit", ""))
            if reply is not None:
                self._speak(out, reply)

        elif mtype == "error":
            log_event(event="relay_error", call_sid=self.call_sid,
                      description=msg.get("description"))

        else:
            # Unknown message: log and ignore. Replying with garbage risks
            # Twilio error 64107 / connection close after repeated junk.
            log_event(event="relay_unknown", call_sid=self.call_sid, type=mtype)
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
        log_event(event="http", method=self.command, path=self.path)

    def _send(self, code, body: bytes, content_type: str):
        self.send_response(code)
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def _body(self) -> bytes:
        n = int(self.headers.get("Content-Length") or 0)
        return self.rfile.read(n) if n else b""

    def do_GET(self):
        path = self.path.split("?")[0]
        if path in ("/", "/demo", "/demo.html"):
            page = HERE / "demo.html"
            body = page.read_bytes() if page.exists() else b"ParcelLine"
            self._send(200, body, "text/html; charset=utf-8")
        elif path == "/health":
            self._send(200, b'{"ok": true, "app": "ParcelLine"}',
                       "application/json")
        elif path == "/twiml":
            self._send(200, build_twiml(self.headers.get("Host")).encode(),
                       "text/xml; charset=utf-8")
        elif path == "/api/parcels":
            demo = {k: {"status": v["status"], "exception": v["exception"]}
                    for k, v in PARCELS.items()}
            self._send(200, json.dumps({"synthetic_demo_data": demo}).encode(),
                       "application/json")
        elif path == "/ws":
            self._websocket()
        else:
            self._send(404, b"not found", "text/plain")

    def do_POST(self):
        path = self.path.split("?")[0]
        body = self._body()
        if path == "/twiml":
            self._send(200, build_twiml(self.headers.get("Host")).encode(),
                       "text/xml; charset=utf-8")
        elif path == "/handoff":
            from urllib.parse import parse_qs
            form = parse_qs(body.decode(errors="replace"))
            handoff = (form.get("HandoffData") or form.get("handoffData")
                       or [""])[0]
            log_event(event="handoff", handoff_data=handoff)
            self._send(200, build_handoff_twiml(handoff).encode(),
                       "text/xml; charset=utf-8")
        elif path == "/api/chat":
            try:
                data = json.loads(body or b"{}")
            except ValueError:
                data = {}
            sid = str(data.get("session_id") or "web-demo")
            with LOCK:
                session = WEB_SESSIONS.setdefault(sid, Session(session_id=sid))
                if data.get("reset"):
                    session = WEB_SESSIONS[sid] = Session(session_id=sid)
                    reply_text, end = WELCOME, False
                else:
                    reply = ENGINE.handle(session, str(data.get("text", "")))
                    reply_text, end = reply.text, reply.end
                state = session.state
            self._send(200, json.dumps(
                {"reply": reply_text, "state": state, "end": end}).encode(),
                "application/json")
        else:
            self._send(404, b"not found", "text/plain")

    def _websocket(self):
        key = self.headers.get("Sec-WebSocket-Key")
        if not key:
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
                    fragments += payload
                    if not fin:
                        continue
                    raw, fragments = fragments, b""
                    try:
                        relay.handle_message(json.loads(raw.decode()))
                    except (ValueError, UnicodeDecodeError) as exc:
                        log_event(event="relay_bad_json", error=str(exc))
        except (ConnectionError, BrokenPipeError, OSError) as exc:
            log_event(event="ws_closed", call_sid=relay.call_sid,
                      error=type(exc).__name__)
        finally:
            log_event(event="call_ended", call_sid=relay.call_sid,
                      turns=len(relay.session.log),
                      actions=relay.session.actions_taken)


def serve(port: int):
    server = ThreadingHTTPServer(("0.0.0.0", port), Handler)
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
    args = ap.parse_args()
    if args.simulate is not None:
        simulate(args.simulate)
    else:
        serve(args.port)


if __name__ == "__main__":
    main()
