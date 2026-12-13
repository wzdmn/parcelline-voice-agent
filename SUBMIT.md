# ParcelLine — Devpost submission pack (Twilio Voice AI Hackathon)

**Deadline: Jan 25, 2027 5:00 PM PT = Jan 26, 2027 09:00 Beijing.**
Official page: https://twilio.devpost.com/ — Track 1: Voice AI Agent
(1st $7,500 · 2nd $3,000 · honorable mentions $1,500).

Everything below is paste-ready except the fields marked **[YOU]** (phone
number, video URL, hosting URL) which only exist after the user steps at
the bottom. Do not submit until the live-call test passes.

---

## Devpost fields

**Project name:** ParcelLine — a voice hotline for cross-border parcel exceptions

**Tagline (elevator pitch):**
Call, say your tracking ID, and fix the exception — customs hold, bad
address, delay — by voice, with confirmation and a reference code. No app,
no tracking page, no hold music.

**Track:** Track 1 — Voice AI Agent (Twilio Conversation Relay)

**Try it / phone number for judges:** **[YOU: +1-XXX-XXX-XXXX after Twilio
setup]** — call and say "P L two zero zero two" (customs hold), or type
2002 on the keypad. Other demo parcels: PL1001 on track, PL3003 address
issue, PL4004 weather delay, PL5005 out for delivery. Synthetic demo data.
Web demo (same engine, text): **[YOU: https://your-host/]**

**Public repo:** https://github.com/wzdmn/parcelline-voice-agent (MIT)

**Video (<3 min, public YouTube):** **[YOU: paste URL]**

### About the project (paste into "About")

#### Inspiration
"Where is my parcel?" is the most expensive question in cross-border
e-commerce, and the honest answer is usually an *exception*: a customs
hold, a missing unit number, a storm-closed hub. A tracking page can show
that; it can't fix it. I'm an air-traffic-control undergraduate moving
into supply chain, and ATC runs on exactly the discipline this problem
needs: identify, read back, confirm before acting, hand off cleanly.
ParcelLine applies that to parcels — a phone number anyone can call.

#### What it does
The caller says a tracking ID ("P L two zero zero two") or types the four
digits. ParcelLine reports status, ETA and the exception in plain
language, then offers the actions that fit that exception: reschedule
delivery, add an address note for the courier, or escalate to a human
specialist. Every action is confirmed out loud ("Say yes to confirm, or
no to cancel") and ends with a spoken reference code. Escalation sends a
structured summary (tracking ID, reason, actions taken, reference) as
Conversation Relay `handoffData` to the specialist queue. Callers can
barge in mid-sentence; the agent stops, keeps its place, and acknowledges.
Repeated misunderstanding escalates instead of looping.

#### How we built it
Twilio Conversation Relay handles STT/TTS/barge-in/DTMF; our server
speaks its WebSocket JSON protocol (`setup`/`prompt`/`interrupt`/`dtmf`
in, streamed `text` tokens and `end-session` out). The dialogue core is a
deterministic state machine over labelled synthetic parcel data —
status, ETA and reference codes never come from a model, so the agent
cannot hallucinate a parcel. An optional LLM hook can phrase replies to
unrecognised turns, with scripted fallbacks. The whole server is Python
standard library only (including a small RFC 6455 WebSocket layer):
zero pip installs, runs on any free host or tunnel. The same engine
powers a CLI call simulator and a web demo, and 30 unit tests cover the
dialogue flows, TwiML, relay protocol and WebSocket framing.

#### Challenges
Making it feel like a phone call, not a chatbot: interrupt handling that
drops the truncated turn without losing state, DTMF entry alongside
speech, spoken-form tracking IDs and reference codes for TTS, and
confirm-before-act so a misheard "yes" can't reschedule a real delivery.
Also: keeping the demo honest — synthetic data is labelled everywhere.

#### Accomplishments
A complete exception-handling loop (identify → diagnose → act → confirm →
reference → handoff) in a dependency-free codebase that judges can run in
30 seconds (`python3 server.py --simulate`) or simply phone.

#### What we learned
Voice UX is mostly failure design: fallbacks, read-backs and escalation
paths are the product. And deterministic cores + optional LLM phrasing
beat LLM-everything when the facts (a parcel's status) must be exact.

#### What's next
Real carrier/customs APIs behind the same states; proactive outbound
exception calls ("your parcel is held — say 'fix address'"); multilingual
prompts for the China→US lane; CRM tickets from the handoff summary.

**Built with:** Twilio Conversation Relay, Python (standard library),
WebSockets, TwiML, HTML/JavaScript

---

## Demo video script (<3 min, live call in the first 15 s)

Record screen + phone audio (speakerphone near mic, or call recording).
Keep it one take where possible; captions on.

| Time | Shot / line |
|---|---|
| 0:00–0:15 | **Live call first.** Dial the number on camera. Agent: "Hi, this is ParcelLine…" You: "P L two zero zero two." Agent starts: "There is an exception on this parcel: customs hold…" |
| 0:15–0:35 | **Barge-in.** Interrupt mid-sentence: "Wait — escalate it to a human." Agent: "Sorry about that. Just to confirm…" You: "Yes." Agent gives reference code + specialist queue. |
| 0:35–0:55 | Title card + one line: "ParcelLine — fix cross-border parcel exceptions by voice." Show the 5 demo parcels table from the README. |
| 0:55–1:35 | Second call (or web demo side-by-side): PL3003 address issue → "add an address note" → "unit 4B, leave at the front desk" → confirm → reference code. Mention keypad entry works too (type 3003). |
| 1:35–2:15 | Architecture diagram (README ASCII) + code tour: TwiML webhook, relay `setup/prompt/interrupt/dtmf`, deterministic engine, optional LLM hook, structured call log scrolling. |
| 2:15–2:40 | Tests: `python3 -m unittest discover -s tests` → 30 passing. Simulator one-liner. |
| 2:40–2:55 | Close: "Judges: call **[number]**, say P L two zero zero two. Repo is public, MIT. Thanks!" |

Upload **public** (not unlisted/private) to YouTube; paste URL into Devpost.

---

## Exact user steps (only you can do these — accounts & phone verification)

1. **Devpost:** register/log in at https://twilio.devpost.com/, click
   *Join hackathon*, start a Track 1 submission draft early (save fields
   from this file; submit only after step 6 passes).
2. **Twilio account:** sign up at twilio.com with your own details and
   phone verification. Conversation Relay does **not** work on trial
   accounts — claim the hackathon's **$25 promo code** (see the Devpost
   page / organizer updates for how) and upgrade the account with it.
   Do not pay beyond the promo without deciding to.
3. **Number:** in Twilio Console → Phone Numbers → buy/assign a
   voice-capable number (promo credit should cover it).
4. **Host the server** (pick one):
   - Quickest for testing/video: install ngrok, run
     `python3 server.py` then `ngrok http 8000`; note the
     `https://….ngrok.app` host. (Free ngrok hostnames change on restart —
     update the webhook each time; keep it running while judges may call,
     or move to a persistent host before submitting.)
   - Persistent free host: any Python host (e.g. a small VPS/free tier)
     running `PORT=$PORT python3 server.py` behind HTTPS. Set
     `PARCELLINE_PUBLIC_HOST=your-host` if needed.
5. **Webhook:** Twilio Console → your number → Voice Configuration →
   *A call comes in* → Webhook → `https://your-host/twiml`, HTTP POST →
   Save.
6. **Test call (must pass before submitting):** call the number; say
   "P L two zero zero two"; interrupt mid-sentence; say "escalate", then
   "yes"; confirm you hear a reference code and the specialist-queue
   message. Also test keypad: call again, type `3003`, add an address note.
   Check the server log shows `call_setup` / `turn` / `interrupt` /
   `handoff` JSON lines.
7. **Video:** record per the script above (<3 min, live call first),
   upload public to YouTube.
8. **Submit on Devpost before Jan 26, 2027 09:00 Beijing:** paste the
   fields above, add phone number, video URL, repo URL
   (https://github.com/wzdmn/parcelline-voice-agent), select Track 1,
   submit, and screenshot the confirmation. Keep the server/host running
   through judging; if using ngrok, keep the tunnel up or switch to a
   persistent host and update the webhook + Devpost number note.

### Notes / honesty checklist
- Demo parcel data is synthetic and labelled as such in README, demo page
  and submission text — do not present it as live carrier data.
- No phone number is claimed until step 3 is done; never invent one.
- If the promo code or Conversation Relay access fails, fall back to
  asking organizers on the Devpost discussion board early — do not pay
  for upgrades without a deliberate decision.
