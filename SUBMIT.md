# ParcelLine | Twilio Voice AI Hackathon submission worksheet

**Track 1: The Voice AI Agent. Draft only.** Do not submit this worksheet
or represent a local simulation as a working phone number.

[Official rules](https://twilio.devpost.com/rules) · Submission deadline:
**January 25, 2027, 5:00 PM Pacific / January 26, 09:00 Beijing**. Maintain
free access for judges through **February 16, 2027, 5:00 PM Pacific /
February 17, 09:00 Beijing**. Check the official page for changes.

## Release gates

- [ ] Confirm entrant registration, eligibility, ownership, collaborator
  credits, rights to third-party services and the dates of the work.
  If pre-existing, describe significant changes during the submission
  window with actual commits. Don't claim unverified personal authorship.
- [ ] Review and publish the exact tested revision in the public
  [source repository](https://github.com/wzdmn/parcelline-voice-agent);
  verify GitHub displays the MIT license. Follow the [runbook](README.md).
- [ ] Configure a reachable HTTPS/WSS host, persistent demo volume, approved
  Twilio account and inbound number. **Host:** [pending]. **Phone:** [pending].
- [ ] Complete the live checks below. Record date, tested commit, carrier
  region, pass/fail and only the synthetic reference. No caller number,
  private dashboard, Auth Token, recordings or raw production logs in Git.
- [ ] Record an English demo on a real phone with permission. Publish a
  **public YouTube** video under 3 minutes. **URL:** [pending]. Check it
  signed out. Use only authorized material, no unlicensed music or logos.
- [ ] Enter the description, public repo URL, actual project phone number,
  test steps and public video URL in Devpost. An architecture diagram is
  available in the README. Submit only after final review.
- [ ] Confirm the host and number will stay active through judging.
  Monitor billing and availability; don't let a tunnel or trial expire.

## Suggested listing

**Name:** ParcelLine

**Tagline:** A caller can correct a missed delivery by voice, change their
mind, and leave one verifiable demo ticket.

**Problem.** A tracking page can report “address issue” while leaving the
caller unsure what to do. And an agent that hears “confirm” in “don't
confirm” can save exactly the wrong apartment.

**What it does.** The caller selects a fictional parcel by voice or keypad.
ParcelLine explains the exception, reads back the proposed unit and waits
for a clear yes. A correction discards the first attempt. The confirmed
request gets an inspectable receipt. No courier is dispatched and no
human call transfer is promised.

**How it works.** Twilio Conversation Relay supplies speech recognition
and synthesis. A Python state machine handles lookup and confirmation.
A small local classifier proposes intent from less predictable wording;
it never authorizes a write. SQLite stores only the structured sample
ticket, not the conversation. The web simulator is for rehearsal.

**Changes to document if applicable.** Compared with the earlier prototype,
the reviewed changes add signed callbacks and WebSocket setup, protocol
corrections, a local intent model, cancellation-safe read-back and persistent
demo receipts. Cite the commits and date range that actually qualify.

## Judge instructions (replace the number before submission)

Call **[tested number in international format]**. Use sample data only.
Say “P L three zero zero three” or key in **3003**. Say “The driver missed
my apartment number”, then “Unit four B.” When asked to confirm, say
“No, don't confirm.” Say “Unit five C,” then “Yes.” Listen for the
reference. Say “Goodbye.” To try the ticket flow, call again, key in
**2002**, say “Support ticket” and confirm. This is a simulation.

## Live acceptance record

Only mark a row after hearing the result on a real call. Offline tests
do not validate Twilio speech recognition, TLS, playback or phone routing.

| Live test | Pass condition | Evidence |
| --- | --- | --- |
| Incoming call | Greeting audible; signed webhook and WS both accepted | Pending |
| Spoken 3003 | Caller hears missing-unit exception | Pending |
| Correction | 4B refused, 5C confirmed; only one new 5C receipt, still readable after restart | Pending |
| Keypad 2002 | Customs exception spoken without reading the ID aloud | Pending |
| Interrupt | Speak during the status; next turn keeps the same parcel | Pending |
| Support ticket | Confirm, hear a complete reference, no live transfer claim; signed callback and hangup | Pending |
| Goodbye | No clipped audio, repeated goodbye, hang or unexpected callback loop | Pending |
| Outside tester | Another phone can call without account access | Pending |

## English recording plan (target 2:20)

| Time | Device / action | Spoken line or purpose |
| --- | --- | --- |
| 0:00–0:12 | Show a fictional failed delivery | “One missing apartment number stopped this delivery. What if the caller corrects it mid-call?” |
| 0:12–0:35 | Show the phone dialing and the real greeting | Say “P L three zero zero three.” Let the agent explain the missing unit. |
| 0:35–1:15 | Keep the phone and audio continuous | Say “The driver missed my apartment number.” “Unit four B.” “No, don't confirm.” “Unit five C.” “Yes.” Let the reference finish. |
| 1:15–1:35 | Show the actual local receipt for that call | “The caller changed their mind. Only 5C was saved. This is a demo request, not a real dispatch.” |
| 1:35–2:05 | Second real call: keypad 2002; interrupt with “Support ticket” | Confirm and let the call end. Trim nonessential waiting, not the response that proves it worked. |
| 2:05–2:20 | Show the project architecture | “Speech handles the conversation. The model proposes intent. Only the caller's clear yes can create the ticket.” |

If either call takes longer than expected, cut the second example rather
than speed up speech or substitute a simulated recording.
