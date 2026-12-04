# Kinloop

Kinloop rings an older parent on video every morning, listens, and before she hangs up every need has a named owner in the family. Agents do the legwork, and she is told what has been sorted.

Built for the Encode Club Wellness Hackathon, Care track.

## The loop

1. **The call.** Her phone rings twice, then Kinloop's voice says who is calling. She says "answer" and the video call opens. Kinloop remembers her week, knows her tablets and usual shopping, and can see what she holds up to the camera.
2. **Reading the call.** The transcript becomes fixed-shape notes: food, tablets, sleep, mood, and each need with brand, size, place and time.
3. **Emergencies by rule.** Chest pain, a fall, trouble breathing, stroke signs, bleeding and sudden confusion come from a fixed list in code, checked clause by clause, never from the model.
4. **From her voice.** How much she talked and how long her answers were, against her own usual. Counts only.
5. **Who does what.** Hands-on jobs go to whoever is closest, weighed against what they already have on; phone jobs go to whoever has the lightest week.
6. **Agents.** Web agents look things up on real sites (an Ocado basket, a boiler engineer, a TfL route). They never sign in, pay, book or submit.
7. **The check.** A second model compares each agent's result with what she asked for.
8. **Approve and close.** Family members approve on their own phones. When every job is taken, her phone says "All sorted" and reads out who is doing what.

## Screens

| Path | Who | What |
| --- | --- | --- |
| `/kin` | The family, on a laptop | The call live, the notes, the jobs, the agents |
| `/kin/mum` | The parent's phone | Rings, answers by voice, video call, "All sorted" |
| `/kin/family` | Each family member's phone | Their jobs, what the agent found, Approve |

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
| `FEATHERLESS_API_KEY` | Reading the call, photos and agent results (Gemma 4 31B) |
| `ELEVENLABS_AGENT_ID` | The voice agent on the call |
| `HAI_API_KEY` | H Company web agents |
| `TELEGRAM_BOT_TOKEN`, `TELEGRAM_CHAT_ID` | Optional: the family's Telegram group |

Nothing is written to disk. A check-in lives in memory for at most four hours. No audio or video is recorded.

## Files

- `kin.js`: the decisions. Pure functions shared by the server and the pages, covered by tests.
- `kin-server.js`: the check-in, the agents and the family group.
- `server.js`: serves the screens and holds the keys.
- `kin.html`, `kin-call.html`, `kin-family.html`: the three screens.
- `eval/`: 30 scripted calls with answers written in advance, and the scorer.
