# ParcelLine 📦 — a voice hotline for cross-border parcel exceptions

**Twilio Voice AI Hackathon entry (Track 1: Voice AI Agent).**

"Where is my parcel?" is the most expensive question in cross-border
e-commerce — and the answer is rarely just a status. It is a *customs hold*,
a *missing unit number*, a *storm-closed hub*: an exception that needs an
action, not a tracking page. ParcelLine is a real-time phone agent a
recipient can simply call: say (or key in) a tracking ID, hear the status,
ETA and exception in plain language, then reschedule delivery, add an
address note for the courier, or escalate to a human specialist — with a
spoken confirmation and a reference code every time.

Built by an air-traffic-control undergraduate pivoting into supply chain:
exception handling, clear read-backs, and confirm-before-you-act are ATC
habits, applied to parcels.

## Try it in 30 seconds (no Twilio account, no installs)

Python 3.10+ standard library only — zero pip dependencies.

```bash
python3 server.py --simulate "PL2002" "escalate" "yes"   # scripted call
python3 server.py --simulate                              # interactive call
python3 server.py                                         # http://localhost:8000
python3 -m unittest discover -s tests -v                  # 30 tests
```

Open <http://localhost:8000> for the web demo: same dialogue engine as the
phone call, in text, with one-click sample turns.

Demo parcels (synthetic, labelled as such everywhere):

| ID | Situation |
|---|---|
| `PL1001` | on track, ETA tomorrow |
| `PL2002` | **customs hold** — contents description needed |
| `PL3003` | **address issue** — courier couldn't find the unit |
| `PL4004` | **weather delay** — transit hub closed a day |
| `PL5005` | out for delivery today |

## How a call works

```
Caller ──dials──▶ Twilio number ──POST /twiml──▶ this server
                     │  returns <Connect><ConversationRelay url="wss://HOST/ws"
                     │    welcomeGreeting=… interruptible="any" dtmfDetection="true"/>
                     ▼
              Conversation Relay (Twilio STT/TTS, barge-in, DTMF)
                     │  WebSocket JSON: setup / prompt / interrupt / dtmf / error
                     ▼
              RelaySession ──▶ DialogueEngine ──▶ parcel data + actions
                     │  {"type":"text","token":…,"last":false} … {"last":true}
                     │  {"type":"end-session","handoffData":"{…summary…}"} on escalation
                     ▼
              POST /handoff ──▶ TwiML for the human specialist queue
```

- **Transport-agnostic core.** `dialogue.py` knows nothing about Twilio;
  the relay handler, CLI simulator, and web demo all drive the same
  `DialogueEngine`, so local tests exercise exactly what a caller hears.
- **Deterministic where it matters.** Status, ETA, exception, actions and
  reference codes come from a data table — never from a model — so the
  agent cannot hallucinate a parcel. An *optional* LLM hook
  (`PARCELLINE_LLM_ENDPOINT`, see `.env.example`) only phrases replies to
  unrecognised turns, with a hard fallback to scripted prompts.
- **Real phone behaviour.** Barge-in (`interrupt` cancels the truncated
  turn, state is kept, next reply acknowledges), DTMF keypad entry
  (4 digits = tracking number, `*` clears, `#` submits), spoken tracking
  IDs ("P L two zero zero two"), confirm-before-act for every action,
  graceful fallbacks, escalation after repeated misunderstanding, and a
  structured JSON call log (phone numbers masked).
- **Zero-dependency server.** `server.py` implements the HTTP endpoints
  and a small RFC 6455 WebSocket layer with the standard library alone,
  so it runs on any free host/tunnel machine with nothing to install.

## Put it on a real phone number

1. Create a Twilio account and upgrade it (Conversation Relay is not
   available on trial accounts; the hackathon offers a $25 promo code —
   see the Devpost page). Buy/assign a voice-capable number.
2. Host this server somewhere reachable over HTTPS/WSS, e.g. a free
   tunnel during development (`ngrok http 8000`) or any small host:
   `PORT=8000 python3 server.py`. If the public hostname differs from the
   request `Host`, set `PARCELLINE_PUBLIC_HOST` (or full
   `PARCELLINE_WS_URL=wss://your-host/ws`).
3. In the Twilio Console, set the number's **Voice → A call comes in**
   webhook to `https://your-host/twiml` (HTTP POST).
4. Call the number. Say "P L two zero zero two", interrupt the agent
   mid-sentence, ask to escalate, confirm — you should hear a reference
   code and the specialist-queue handoff.

## Files

| File | What |
|---|---|
| `dialogue.py` | dialogue engine, synthetic parcel data, optional LLM hook |
| `server.py` | TwiML webhook, Conversation Relay WebSocket, demo API, CLI simulator |
| `demo.html` | web demo page (same engine, text mode) |
| `tests/test_parcelline.py` | 30 unit tests: flows, TwiML, relay protocol, WS framing |
| `SUBMIT.md` | Devpost submission pack + video script |
| `.env.example` | configuration (no secrets in this repo) |

## Roadmap beyond the hackathon

Real carrier/customs APIs behind the same dialogue states; proactive
outbound exception calls ("your parcel is held — press 1 to fix the
address"); multilingual prompts for the China→US lane; CRM ticket creation
from the `handoffData` summary instead of a spoken queue stub.

## License

MIT — see [LICENSE](LICENSE).
