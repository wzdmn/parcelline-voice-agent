# ParcelLine | The missing apartment number

A courier couldn't find the apartment. The caller says **4B**, catches the
mistake and changes it to **5C**. Only the confirmed unit should survive
the call. ParcelLine turns that moment into a verifiable demo ticket.

**Prototype, not a live carrier.** The text demo runs locally. The phone
path targets Twilio Conversation Relay and needs separate deployment and a
real call test. No redelivery, human transfer or carrier update takes place.

## 普通话手机演示

[末端履约异常工作台](MANDARIN.md)围绕一票缺门牌的包裹，演练当日重派、次日改约和人工核验。支持普通话或文字输入，区分客户确认、承运商接单和模拟签收。另有[截单前的多票调度实验](MANDARIN.md#多票调度实验)：对同一批 9 票异常，逐轮比较先到先办和余量优先，查看拒单时排序优势为何会逆转。保留 30 票分流对照。仅用合成数据，无需 Twilio，不执行真实派送。

**[回执跟进与交班](MANDARIN.md#回执跟进与交班)**：承运商 15:26 已经接单，站点却到 15:34 才收到消息。15:30 该不该再派一票？试试超时核单、重复回执、跨班交接和撤销后改约，看看哪一步才允许向客户确认窗口。

**[异常单历史回放](MANDARIN.md#异常单历史回放)**：选 T001，从 15:30 前进 5 分钟。站点等了 14 分钟，承运商处理占 6 分钟，回执传回又用了 8 分钟。站点当时知道什么，决定这票要不要催查。可下载虚构 CSV 模板，在浏览器本地回放已脱敏的单次申请事件；不上传数据、不执行催单。

## Try it in 30 seconds (no Twilio account, no installs)

From the repository root, use Python 3.10+ with SQLite. On Windows, replace
`python3` with `py -3`.

```sh
python3 server.py
```

Open [localhost:8000](http://localhost:8000) and try the buttons in order:
`PL3003` → “The driver missed my apartment number” → “unit four B” →
“No, don't confirm” → “unit 5C” → “yes” → “goodbye”. Only **5C** should
produce a receipt. Copy the displayed reference into the lookup command
below, replacing the example. It works even after restarting the process
in the same directory with the same database.

```sh
python3 server.py --ticket REF-PL3003-ADR123ABC
python3 server.py --simulate PL3003 "The driver missed my apartment number" "unit four B" "No, don't confirm" "unit 5C" yes goodbye
python3 -m unittest discover -s tests -v
```

The simulator prints the sample conversation and a structured event list;
use **fictional data only**. The test suite includes signed loopback HTTP and
WebSocket fixtures, not calls to Twilio. No pip package or LLM key is required.

## How a call works

```mermaid
flowchart LR
    A[Caller] <--> B[Twilio Conversation Relay]
    B -->|signed POST /twiml| C[Python server]
    B <-->|signed WSS /ws| C
    C <--> D[Dialogue state + local intent model]
    D -->|explicit yes only| E[(SQLite demo tickets)]
    C -->|end| B
    B -->|signed POST /handoff| C
    F[Local text demo] <--> D
```

1. **Identify.** Say “P L three zero zero three” or key in 3003. Only five
   synthetic parcels exist: PL1001 on track, PL2002 customs hold, PL3003
   missing unit, PL4004 weather delay and PL5005 out for delivery.
2. **Understand.** Twilio handles speech recognition and synthesis on the
   phone. Explicit rules handle IDs and common commands. For other phrasing
   a small multinomial naive Bayes classifier in [support.py](support.py)
   proposes a status request, a possible missing-unit request for PL3003, or
   no match. It learns from fixed sample phrases, not callers. It's neither
   a generative model nor a tested general-purpose intent recognizer.
3. **Read back.** Only demo units 4B and 5C are recognized. A negative
   clears the proposal. A mixed or unclear reply cannot commit a ticket.
   Interrupting keeps the current task; try “repeat” to hear the last reply.
4. **Confirm.** An explicit affirmative saves a local receipt. “Reschedule”
   saves a request, not a booking. “Support ticket” asks for confirmation
   before returning a simulated escalation reference. The relay sends
   `type: end`; the signed Connect action returns a closing message and
   hangup, not a transfer.

The app persists only demo reference, sample parcel ID, action, allowed
unit and UTC timestamp. The local operator can inspect a ticket; there is
no public lookup API. Server event logs omit transcripts, phone numbers,
request URLs, call IDs and DTMF values. Web state is in process, capped at
100 sessions and pruned on the next chat after 15 minutes of inactivity.
The browser displays text locally. Twilio, reverse proxies and hosting
providers have **separate** logging and retention settings.

## Put it on a real phone number

This is a single-instance hackathon demo, not a production call center.
Use an isolated number and a host that supports long-lived WebSockets.
Provisioning and calls may incur charges. See
[Twilio onboarding](https://www.twilio.com/docs/voice/conversationrelay/onboarding).

1. Have the account owner confirm billing, eligibility to use Conversation
   Relay and the AI/ML Features Addendum in Twilio Voice settings. Make
   sure outside judges can dial the number without trial restrictions.
2. Run `python3 -B -u server.py` or build the included Dockerfile. Set
   `PARCELLINE_PUBLIC_HOST` to the **external DNS name only** (e.g.
   `voice.example.org`), inject `TWILIO_AUTH_TOKEN` for the corresponding
   Twilio account as a secret and use the host's `PORT` (default 8000).
   [Example settings](.env.example) are not loaded automatically.
   Mount persistent storage at `/data` writable by UID 10001 in the
   container or set `PARCELLINE_DB` to another persistent writable path.
   Back up only synthetic receipts, and clear them after judging.
3. Terminate TLS at a managed proxy with a valid certificate on 443. Keep
   the backend private. Forward `POST /twiml`, `POST /handoff`, `GET /ws`
   (HTTP/1.1 Upgrade) and `GET /health` without rewriting paths, adding
   query parameters or dropping `X-Twilio-Signature`. Restrict other
   paths to local use, especially the unsigned text demo. Apply request
   limits, connection timeouts and spending alerts. Don't log request bodies.
4. Configure the number's incoming Voice webhook as **HTTP POST** to
   `https://voice.example.org/twiml` using your actual host. The app returns
   a `<Connect action="/handoff" method="POST">` with
   `wss://voice.example.org/ws`. No second URL override is needed.
5. Check `GET /health` first. A healthy process is **not** evidence of a
   working phone connection. Run the [live checklist](SUBMIT.md) from
   an outside phone, including keypad, interruption and final audio.

No host and token means loopback-only text mode; a partial or malformed
configuration stops startup. Every phone route requires a signature.
The stdlib verifier covers only these fixed paths, URL-encoded POSTs and
the query-free WS upgrade. It uses the configured origin, not forwarded
headers, and accepts HTTPS/WSS representations of the signed upgrade with
or without the documented trailing slash. For changed request formats,
adopt the official SDK and revalidate before publishing. See
[request verification](https://www.twilio.com/docs/usage/security),
[relay messages](https://www.twilio.com/docs/voice/conversationrelay/websocket-messages)
and [Connect](https://www.twilio.com/docs/voice/twiml/connect).

## Files

- [dialogue.py](dialogue.py): scripted parcels, interruption and confirmation policy.
- [server.py](server.py): HTTP, relay, CLI and signed callbacks.
- [support.py](support.py): local intent model and SQLite receipts.
- [demo.html](demo.html): same engine in a text interface.
- [tests](tests): protocol, dialogue, data minimization and loopback checks.
- [SUBMIT.md](SUBMIT.md): judge instructions, demo script and release gates.

## License

[MIT](LICENSE).
