"""Local tests only. All Twilio messages and signatures are fixtures."""
import base64
from contextlib import closing, redirect_stdout
import hmac
import http.client
import io
import json
import os
from pathlib import Path
import socket
import sqlite3
import tempfile
import threading
import unittest
from unittest.mock import patch
from urllib.parse import urlencode
from xml.etree import ElementTree as ET

import server
from dialogue import DialogueEngine, Session, extract_tracking_id
from support import Tickets, classify_request, demo_unit


class ConfirmationTests(unittest.TestCase):
    def test_rejects_ambiguous_or_negative_confirmation(self):
        for turn in ("No, don't confirm!", "no that's correct", "yes, no", "not sure",
                     "yesterday", "correct it", "I don’t confirm", "yes but use 5C",
                     "yes PL1001", "not incorrect", "affirmative? maybe", "wait"):
            with self.subTest(turn=turn):
                engine, state = DialogueEngine(), Session()
                for text in ("PL3003", "unit 4B", turn):
                    engine.handle(state, text)
                self.assertFalse(state.actions_taken)

    def test_invalid_lookup_drops_previous_parcel(self):
        engine, state = DialogueEngine(), Session()
        for text in ("PL3003", "PL7777", "unit 4B", "yes"):
            engine.handle(state, text)
        self.assertIsNone(state.tracking_id)
        self.assertFalse(state.actions_taken)
        self.assertIsNone(extract_tracking_id("PL30033"))

    def test_classifier_is_only_a_proposal(self):
        self.assertIsNone(classify_request("hmm"))
        self.assertEqual(classify_request("the courier missed my apartment"), "unit")
        self.assertEqual(classify_request("how much longer until it arrives"), "status")
        engine, state = DialogueEngine(), Session()
        engine.handle(state, "PL3003")
        engine.handle(state, "the courier missed my apartment")
        self.assertEqual(state.state, "await_address_note")
        self.assertFalse(state.actions_taken)

    def test_spoken_note_instruction_is_actionable(self):
        engine, state = DialogueEngine(), Session()
        self.assertIn("add a note", engine.handle(state, "PL3003").text)
        engine.handle(state, "add a note")
        self.assertEqual(state.state, "await_address_note")

    def test_units_are_restricted(self):
        self.assertEqual(demo_unit("unit four bee"), "4B")
        self.assertEqual(demo_unit("unit five charlie"), "5C")
        self.assertIsNone(demo_unit("unit 7D"))
        self.assertIsNone(demo_unit("4B or 5C"))

    def test_correction_requires_new_readback(self):
        engine, state = DialogueEngine(), Session()
        for text in ("PL3003", "unit 4B", "yes but use 5C"):
            reply = engine.handle(state, text)
        self.assertIn("unit 5C", reply.text)
        self.assertFalse(state.actions_taken)
        self.assertIn("unit 5C", engine.handle(state, "yes").text)

    def test_goodbye_is_spoken_once_by_connect_callback(self):
        with patch.object(server, "log_event"):
            relay = server.RelaySession(DialogueEngine())
            self.assertEqual(relay.handle_message(
                {"type": "prompt", "voicePrompt": "goodbye", "last": True}), [{"type": "end"}])
        self.assertEqual(server.build_handoff_twiml().count("Goodbye"), 1)

    def test_storage_failure_does_not_claim_success(self):
        with tempfile.TemporaryDirectory() as folder:
            store = Tickets(Path(folder) / "test.sqlite3")
            engine, state = DialogueEngine(store), Session()
            with patch.object(store, "save", side_effect=sqlite3.OperationalError):
                for text in ("PL3003", "unit 4B", "yes"):
                    reply = engine.handle(state, text)
            self.assertIn("couldn't verify", reply.text)
            self.assertFalse(state.actions_taken)
            self.assertIsNone(state.pending_action)

    def test_redacted_relay_events(self):
        logs = io.StringIO()
        with redirect_stdout(logs):
            relay = server.RelaySession(DialogueEngine())
            relay.handle_message({"type": "setup", "from": "+15551234567", "callSid": "CA-hidden"})
            relay.handle_message({"type": "prompt", "voicePrompt": "private phrase", "last": True})
            relay.handle_message({"type": "error", "description": "private phrase"})
        combined = logs.getvalue() + json.dumps(relay.session.log)
        for secret in ("15551234567", "CA-hidden", "private phrase"):
            self.assertNotIn(secret, combined)


ENV = {"PARCELLINE_PUBLIC_HOST": "voice.example.test", "TWILIO_AUTH_TOKEN": "local-fixture"}


def signature(url, fields=""):
    return base64.b64encode(hmac.digest(b"local-fixture", (url + fields).encode(), "sha1")).decode()


class LocalEndpointTests(unittest.TestCase):
    """Connect through the actual HTTP handler on loopback, never a live account."""
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.path = Path(temp.name) / "test.sqlite3"
        for context in (
            patch.dict(os.environ, ENV, clear=True),
            patch.object(server, "ENGINE", DialogueEngine(Tickets(self.path))),
            patch.object(server, "WEB_SESSIONS", {}),
            patch.object(server, "log_event"),
        ):
            context.start()
            self.addCleanup(context.stop)
        httpd = server.ThreadingHTTPServer(("127.0.0.1", 0), server.Handler)
        self.address = httpd.server_address
        thread = threading.Thread(target=httpd.serve_forever, args=(0.02,), daemon=True)
        thread.start()
        self.addCleanup(httpd.server_close)
        self.addCleanup(thread.join, 2)
        self.addCleanup(httpd.shutdown)

    def request(self, method, path, body="", sig="", kind="application/x-www-form-urlencoded"):
        with closing(http.client.HTTPConnection(*self.address, timeout=3)) as conn:
            headers = {"Content-Type": kind, "X-Twilio-Signature": sig, "Host": "internal.test"}
            conn.request(method, path, body, headers)
            response = conn.getresponse()
            return response.status, response.read()

    def test_without_credentials_phone_routes_fail_closed(self):
        with patch.dict(os.environ, {}, clear=True):
            self.assertIsNone(server.phone_config())
            for route in ("/twiml", "/handoff"):
                self.assertEqual(self.request("POST", route)[0], 403)
            self.assertEqual(self.request("GET", "/ws")[0], 403)
            self.assertEqual(self.request("GET", "/health")[0], 200)

    def test_signed_form_routes_on_canonical_origin(self):
        body = urlencode({"From": "+15550000000", "CallSid": "CA-test"})
        sig = signature("https://voice.example.test/twiml", "CallSidCA-testFrom+15550000000")
        status, xml = self.request("POST", "/twiml", body, sig)
        self.assertEqual(status, 200)
        connect = ET.fromstring(xml).find("Connect")
        self.assertEqual(connect.attrib, {"action": "/handoff", "method": "POST"})
        relay = connect.find("ConversationRelay")
        self.assertEqual(relay.get("url"), "wss://voice.example.test/ws")
        self.assertIsNone(relay.get("action"))
        self.assertEqual(self.request("POST", "/handoff", body, sig)[0], 403)
        self.assertEqual(self.request("GET", "/twiml")[0], 404)

    def test_text_demo_corrects_unit_and_persists_only_once(self):
        status, page = self.request("GET", "/")
        self.assertEqual(status, 200)
        self.assertIn(b"unit four B", page)

        def chat(text):
            body = json.dumps({"session_id": "web-test123", "text": text})
            code, data = self.request("POST", "/api/chat", body, kind="application/json")
            self.assertEqual(code, 200)
            return json.loads(data)

        for turn in ("PL3003", "the driver missed my apartment number", "unit four B",
                     "No, don't confirm", "unit 5C, private phrase"):
            self.assertIsNone(chat(turn)["receipt"])
        ref = chat("yes")["receipt"]
        self.assertIsNone(chat("yes")["receipt"])
        self.assertTrue(chat("goodbye")["end"])
        receipt = Tickets(self.path).lookup(ref)
        self.assertEqual((receipt["parcel"], receipt["unit"]), ("PL3003", "5C"))
        with closing(sqlite3.connect(self.path)) as db:
            self.assertEqual(db.execute("SELECT COUNT(*) FROM tickets").fetchone()[0], 1)
        self.assertNotIn(b"private phrase", self.path.read_bytes())

    def test_signed_ws_dtmf_interrupt_ticket_end_and_signed_callback(self):
        with socket.create_connection(self.address, timeout=3) as sock, sock.makefile("rb") as stream:
            sig = signature("wss://voice.example.test/ws")
            request = ("GET /ws HTTP/1.1\r\nHost: internal.test\r\n"
                       "Upgrade: websocket\r\nConnection: Upgrade\r\n"
                       "Sec-WebSocket-Version: 13\r\nSec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\n"
                       f"X-Twilio-Signature: {sig}\r\n\r\n")
            sock.sendall(request.encode())
            self.assertIn(b"101 Switching Protocols", stream.readline())
            while stream.readline() not in (b"", b"\r\n"):
                pass

            def send(**message):
                payload = json.dumps(message).encode()
                self.assertLess(len(payload), 126)
                mask = os.urandom(4)
                sock.sendall(bytes([0x81, 128 | len(payload)]) + mask +
                             bytes(c ^ mask[i % 4] for i, c in enumerate(payload)))

            def receive():
                return json.loads(server.read_frame(stream)[1])

            def speech():
                pieces = []
                while True:
                    frame = receive()
                    pieces.append(frame["token"])
                    if frame["last"]:
                        return "".join(pieces)

            send(type="setup", callSid="CA-fixture")
            for digit in "2002":
                send(type="dtmf", digit=digit)
            self.assertIn("customs hold", speech())
            send(type="interrupt", utteranceUntilInterrupt="There is an exception")
            send(type="prompt", voicePrompt="support ticket", last=True)
            self.assertIn("confirm", speech())
            send(type="prompt", voicePrompt="yes", last=True)
            end = receive()
            self.assertEqual(end["type"], "end")
            data = end["handoffData"]
            ref = json.loads(data)["reference"]
            self.assertEqual(Tickets(self.path).lookup(ref)["action"], "escalate")
        callback = signature("https://voice.example.test/handoff", "HandoffData" + data)
        status, xml = self.request("POST", "/handoff", urlencode({"HandoffData": data}), callback)
        self.assertEqual(status, 200)
        root = ET.fromstring(xml)
        self.assertIn(DialogueEngine._spell(ref), root.findtext("Say"))
        self.assertIn("No live transfer", root.findtext("Say"))
        self.assertIsNotNone(root.find("Hangup"))
