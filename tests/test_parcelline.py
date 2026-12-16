"""ParcelLine tests: dialogue flows, TwiML, Conversation Relay protocol.

Run from repo root:  python3 -m unittest discover -s tests -v
"""
import json
import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from dialogue import DialogueEngine, Session, extract_tracking_id  # noqa: E402
import server  # noqa: E402


def fresh():
    return DialogueEngine(), Session(session_id="test")


class TrackingIdTests(unittest.TestCase):
    def test_plain(self):
        self.assertEqual(extract_tracking_id("PL2002"), "PL2002")

    def test_lowercase_and_hyphen(self):
        self.assertEqual(extract_tracking_id("it's pl-3003 please"), "PL3003")

    def test_spoken_digits(self):
        self.assertEqual(
            extract_tracking_id("P L two zero zero two"), "PL2002")

    def test_bare_four_digits(self):
        self.assertEqual(extract_tracking_id("2002"), "PL2002")

    def test_none(self):
        self.assertIsNone(extract_tracking_id("where is my parcel"))
        self.assertIsNone(extract_tracking_id(""))


class DialogueFlowTests(unittest.TestCase):
    def test_happy_path_on_track_then_reschedule(self):
        eng, s = fresh()
        r = eng.handle(s, "PL1001")
        self.assertIn("on track", r.text)
        self.assertIn("tomorrow by 6 PM", r.text)
        r = eng.handle(s, "reschedule please")
        self.assertIn("confirm", r.text.lower())
        r = eng.handle(s, "yes")
        self.assertIn("Done", r.text)
        self.assertIn("R E F", r.text)
        self.assertEqual(s.actions_taken[0]["action"], "reschedule")

    def test_customs_hold_detected_and_escalated(self):
        eng, s = fresh()
        r = eng.handle(s, "P L two zero zero two")
        self.assertIn("exception", r.text.lower())
        self.assertIn("customs hold", r.text)
        r = eng.handle(s, "escalate to a human")
        self.assertIn("confirm", r.text.lower())
        r = eng.handle(s, "yes")
        self.assertTrue(r.end)
        handoff = json.loads(r.handoff)
        self.assertEqual(handoff["tracking_id"], "PL2002")
        self.assertTrue(handoff["reference"].startswith("REF-PL2002-ESC"))

    def test_address_issue_note_flow(self):
        eng, s = fresh()
        r = eng.handle(s, "PL3003")
        self.assertIn("address issue", r.text)
        r = eng.handle(s, "add an address note")
        self.assertIn("note say", r.text)
        r = eng.handle(s, "unit 4B, leave at the front desk")
        self.assertIn("unit 4B", r.text)
        r = eng.handle(s, "yes")
        self.assertIn("saved", r.text)
        self.assertEqual(s.actions_taken[0]["action"], "address note")

    def test_bad_tracking_id_then_recovery(self):
        eng, s = fresh()
        r = eng.handle(s, "PL9999")
        self.assertIn("don't have a parcel", r.text)
        r = eng.handle(s, "sorry, PL5005")
        self.assertIn("out for delivery", r.text)

    def test_three_bad_ids_end_without_a_transfer(self):
        eng, s = fresh()
        eng.handle(s, "PL9999")
        eng.handle(s, "PL8888")
        r = eng.handle(s, "PL7777")
        self.assertTrue(r.end)
        self.assertIn("human specialist", r.text)

    def test_no_tracking_id_prompt(self):
        eng, s = fresh()
        r = eng.handle(s, "hello there")
        self.assertIn("tracking", r.text.lower())

    def test_cancel_confirmation(self):
        eng, s = fresh()
        eng.handle(s, "PL4004")
        self.assertIn("weather delay", eng.handle(s, "status").text)
        eng.handle(s, "reschedule")
        r = eng.handle(s, "no")
        self.assertIn("cancelled", r.text)
        self.assertEqual(s.actions_taken, [])

    def test_fallbacks_offer_ticket_without_saving(self):
        eng, s = fresh()
        eng.handle(s, "PL1001")
        eng.handle(s, "blorp")
        eng.handle(s, "zibble")
        r = eng.handle(s, "quux")
        self.assertFalse(r.end)
        self.assertEqual(s.state, "await_confirm")
        self.assertFalse(s.actions_taken)

    def test_goodbye_ends(self):
        eng, s = fresh()
        eng.handle(s, "PL1001")
        r = eng.handle(s, "that's all, goodbye")
        self.assertTrue(r.end)

    def test_repeat(self):
        eng, s = fresh()
        first = eng.handle(s, "PL1001").text
        self.assertEqual(eng.handle(s, "repeat that").text, first)

    def test_interrupt_acknowledged_state_kept(self):
        eng, s = fresh()
        eng.handle(s, "PL2002")
        self.assertIsNone(eng.note_interrupt(s, "There is an exception"))
        self.assertEqual(s.interrupts, 1)
        self.assertEqual(s.state, "await_action")
        r = eng.handle(s, "escalate")
        self.assertTrue(r.text.startswith("Sorry about that."))

    def test_dtmf_entry(self):
        eng, s = fresh()
        for d in "200":
            self.assertIsNone(eng.handle_dtmf(s, d))
        r = eng.handle_dtmf(s, "2")
        self.assertIn("customs hold", r.text)

    def test_dtmf_clear_and_short_submit(self):
        eng, s = fresh()
        eng.handle_dtmf(s, "9")
        self.assertIn("Cleared", eng.handle_dtmf(s, "*").text)
        eng.handle_dtmf(s, "1")
        self.assertIn("four digits", eng.handle_dtmf(s, "#").text)

    def test_structured_log(self):
        eng, s = fresh()
        eng.handle(s, "PL2002")
        kinds = [e["kind"] for e in s.log]
        self.assertIn("caller", kinds)
        self.assertIn("lookup", kinds)
        self.assertIn("agent", kinds)


class TwimlTests(unittest.TestCase):
    def test_twiml_shape(self):
        xml = server.build_twiml("example.ngrok.app")
        self.assertIn('<Connect action="/handoff" method="POST">', xml)
        self.assertIn("<ConversationRelay", xml)
        self.assertIn('url="wss://example.ngrok.app/ws"', xml)
        self.assertIn("welcomeGreeting=", xml)
        self.assertIn('interruptible="any"', xml)
        self.assertIn('dtmfDetection="true"', xml)
        self.assertIn('<Parameter name="app" value="ParcelLine"/>', xml)

    def test_twiml_ws_url_override_and_escaping(self):
        xml = server.build_twiml(ws_url="wss://x.test/ws?a=1&b=2")
        self.assertIn("a=1&amp;b=2", xml)

    def test_handoff_twiml(self):
        xml = server.build_handoff_twiml(
            json.dumps({"reference": "REF-PL2002-ESC1"}))
        self.assertIn(DialogueEngine._spell("REF-PL2002-ESC1"), xml)
        self.assertIn("<Hangup/>", xml)


class RelayProtocolTests(unittest.TestCase):
    def make(self):
        sent = []
        relay = server.RelaySession(
            engine=DialogueEngine(), send=sent.append)
        return relay, sent

    def test_setup_then_prompt_streams_text(self):
        relay, sent = self.make()
        out = relay.handle_message({
            "type": "setup", "callSid": "CA-test", "from": "+15550001111",
            "to": "+15550002222", "customParameters": {"app": "ParcelLine"}})
        self.assertEqual(out, [])  # welcome greeting comes from TwiML
        out = relay.handle_message({
            "type": "prompt", "voicePrompt": "PL2002",
            "lang": "en-US", "last": True})
        self.assertTrue(all(m["type"] == "text" for m in out))
        self.assertTrue(out[-1]["last"])
        self.assertTrue(all(m["token"] for m in out))
        self.assertEqual(sum(m["last"] for m in out), 1)
        spoken = "".join(m["token"] for m in out)
        self.assertIn("customs hold", spoken)
        self.assertEqual(sent, out)  # fake socket received the same frames

    def test_partial_prompt_ignored(self):
        relay, _ = self.make()
        out = relay.handle_message({
            "type": "prompt", "voicePrompt": "PL20", "last": False})
        self.assertEqual(out, [])

    def test_interrupt_then_escalation_end_session(self):
        relay, _ = self.make()
        relay.handle_message({"type": "setup", "callSid": "CA-test"})
        relay.handle_message({"type": "prompt", "voicePrompt": "PL2002",
                              "last": True})
        out = relay.handle_message({
            "type": "interrupt",
            "utteranceUntilInterrupt": "There is an exception",
            "durationUntilInterruptMs": 900})
        self.assertEqual(out, [])  # stay silent, wait for caller
        relay.handle_message({"type": "prompt", "voicePrompt": "escalate",
                              "last": True})
        out = relay.handle_message({"type": "prompt", "voicePrompt": "yes",
                                    "last": True})
        self.assertEqual(out[-1]["type"], "end")
        handoff = json.loads(out[-1]["handoffData"])
        self.assertEqual(handoff["tracking_id"], "PL2002")

    def test_dtmf_over_relay(self):
        relay, _ = self.make()
        relay.handle_message({"type": "setup", "callSid": "CA-test"})
        for d in "300":
            self.assertEqual(
                relay.handle_message({"type": "dtmf", "digit": d}), [])
        out = relay.handle_message({"type": "dtmf", "digit": "3"})
        spoken = "".join(m.get("token", "") for m in out)
        self.assertIn("address issue", spoken)

    def test_error_and_unknown_ignored(self):
        relay, _ = self.make()
        self.assertEqual(relay.handle_message(
            {"type": "error", "description": "boom"}), [])
        self.assertEqual(relay.handle_message({"type": "mystery"}), [])
        self.assertEqual(relay.handle_message("not-a-dict"), [])


class WebSocketFramingTests(unittest.TestCase):
    def test_accept_key_rfc_example(self):
        # RFC 6455 section 1.3 worked example.
        self.assertEqual(
            server.ws_accept_key("dGhlIHNhbXBsZSBub25jZQ=="),
            "s3pPLMBiTxaQ9kYGzzhZRbK+xOo=")

    def test_encode_frame_lengths(self):
        self.assertEqual(server.encode_frame(b"hi")[:2], b"\x81\x02")
        big = server.encode_frame(b"x" * 200)
        self.assertEqual(big[1], 126)

    def test_read_masked_frame(self):
        import io
        payload = b'{"type":"setup"}'
        mask = b"\x01\x02\x03\x04"
        masked = bytes(c ^ mask[i % 4] for i, c in enumerate(payload))
        frame = bytes([0x81, 0x80 | len(payload)]) + mask + masked
        opcode, data, fin = server.read_frame(io.BytesIO(frame))
        self.assertEqual((opcode, data, fin), (0x1, payload, True))


if __name__ == "__main__":
    unittest.main()
