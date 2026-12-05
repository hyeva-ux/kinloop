# Kinloop

**It checks in, and sorts it out, so you're always in the loop.**

Kinloop rings an older parent every morning, listens to how she is and what she needs, and gets it sorted: it orders her shopping within a budget the family pre-approved, finds what's needed for anything a person has to do, tells the family on Telegram, and rings her back to say what's been done.

Built in a day for the Encode Club Wellness Hackathon. 4th place overall.

[![Watch the Kinloop film (75 seconds)](media/kinloop-film-cover.jpg)](media/kinloop-film.mp4)

[Watch the film (75 seconds)](media/kinloop-film.mp4)

## How it works

```mermaid
flowchart TD
    A(["Morning: Kinloop rings Mum's phone"]) --> B{"Does she say 'answer'<br/>within 20 seconds?"}
    B -- "No: try again, up to 3 calls" --> A
    B -- "No answer after 3 calls" --> X["Telegram: family alerted now"]
    B -- "Yes" --> C["Voice call with Kinloop<br/>ElevenLabs"]
    C -- "Can't read the box" --> P["Photo of the box<br/>read by Gemma"]
    P --> C
    C -- "Chest pain, a fall, ..." --> E["Tell her to call 999<br/>and alert the family"]
    C --> D["Reading the call<br/>Gemma: how she is and what she needs"]
    D --> M1["Telegram message 1<br/>how she is and numbered follow-ups"]
    D --> S["Shopping"]
    D --> R["Refill and other jobs"]
    S --> SH{"Total within the family's<br/>pre-approved limit?"}
    SH -- "Yes" --> O["Demo shop: basket, pay,<br/>order, delivery slot"]
    SH -- "No" --> J["Ask the family to approve"]
    R --> W["H Company web agent<br/>finds the nearest pharmacy and hours"]
    O --> M2["Telegram message 2<br/>what's ordered and who does what"]
    J --> M2
    W --> M2
    M2 --> T["Family taps<br/>I'll collect it"]
    M2 --> Q["Family can ask Kinloop<br/>questions in the group"]
    M2 --> CB(["Kinloop rings Mum back<br/>with the update"])
```

## The loop

1. **The call.** Her phone rings and Kinloop's voice says who is calling. She says "answer" and the call opens. Kinloop knows her week, her tablets and her usual shopping.
2. **If she doesn't answer.** Each ring lasts 20 seconds. Kinloop tries three times, then tells the family group straight away. The server keeps the clock, so a silent or closed phone still counts as a missed call.
3. **On the call.** One question at a time: how she feels, her tablets, food, anything else. If she can't read a medicine box, she holds it up to the camera and Kinloop reads it.
4. **Reading the call.** The transcript becomes fixed-shape notes (food, tablets, sleep, mood) and a list of needs with brand, size, place and time. Live notes appear on the laptop while she talks.
5. **Emergencies by rule.** Chest pain, a fall, trouble breathing, stroke signs, bleeding and sudden confusion come from a fixed list in code, never from the model. Kinloop tells her to call 999 and the family is alerted.
6. **Shopping, closed with no human.** Kinloop picks items from the shop's catalogue, builds a basket, pays if the total is within the family's spending limit, and books delivery. Over the limit, it asks the family instead.
7. **Everything else.** Web agents do the legwork (for a refill: the nearest pharmacy and its hours), and the job goes to the right person in the family.
8. **The family.** Telegram message 1 straight after the call: how she is and the numbered follow-ups. Message 2 once the agents are back: what's ordered and paid, and who should do what, with a one-tap "I'll do it" button. The family can also ask Kinloop questions in the group ("Did Mum take her tablets?"); it answers only from that day's call.
9. **The call-back.** Kinloop rings her again with an update: what's ordered and when it arrives, and who is collecting what.

## Screens

| Path | Who | What |
| --- | --- | --- |
| `/kin` | The agent view, on a laptop | Who is speaking, live notes, the summary, the jobs and agents, the missed-call count |
| `/kin/mum` | The parent's phone | Rings, answers by voice, the call, the call-back |
| `/kin/family` | A family member's phone | Mum's morning, their jobs, what the agent found |

## Built with

- **ElevenLabs** conversational agent for the voice call (set-up in [`voice-agent.md`](voice-agent.md))
- **Gemma 4 31B on Featherless** for reading the call, the photos, the shop pick, checking agent results and answering the family
- **H Company** web agents for the legwork
- **Telegram** bot for the family group
- **Demo shop** (`shop.js`): an in-memory port of the team's mock grocery API (catalogue, basket, payment with a spending limit, order, delivery slot)

## Running it

Node 18 or later, no dependencies.

```
node server.js     # http://localhost:3000
node test.js       # unit tests and server checks
node eval/run.js https://your-address   # 30 scripted calls, scored
```

Environment variables:

| Name | For |
| --- | --- |
| `FEATHERLESS_API_KEY` | The model (`MODEL_BASE_URL` and `MODEL_NAME` to change it) |
| `ELEVENLABS_AGENT_ID` | The voice agent on the call |
| `HAI_API_KEY` | Optional: H Company web agents |
| `TELEGRAM_BOT_TOKEN`, `TELEGRAM_CHAT_ID` | Optional: the family's Telegram group |
| `ELEVENLABS_API_KEY`, `KINLOOP_ADMIN` | Optional: admin tools (call transcripts and agent settings), password-protected |

For the bot to hear questions without being mentioned, turn its group privacy off in BotFather (`/setprivacy`, Disable), then re-add it to the group.

Nothing is written to disk. A check-in lives in memory for at most four hours. No audio or video is recorded.

## What's real and what's a demo

- Live: the voice call, the missed-call alerts, reading the call, the photo reading, the Telegram messages and buttons, family questions, the web agents and the call-back.
- Demo: the shop is a mock grocery API, so no real money moves and nothing is delivered. Nothing orders medicine; a person collects it.

## Files

- `kin.js`: the decisions. Pure functions shared by the server and the pages, covered by tests.
- `kin-server.js`: the check-in, the ring clock, the shop, the agents and the family group.
- `shop.js`: the demo shop.
- `server.js`: serves the screens and holds the keys.
- `admin.js`: password-protected tools for the demo.
- `kin.html`, `kin-call.html`, `kin-family.html`: the three screens.
- `voice-agent.md`: the ElevenLabs agent's prompt, first message and settings.
- `media/`: the film and its cover.
- `eval/`: 30 scripted calls with answers written in advance, and the scorer.
