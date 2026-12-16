# Computer-use runtime spike: results

| Gate | Candidate | Number | Threshold | Pass | Evidence |
|---|---|---|---|---|---|
| all | prototype | not run | | not run | |
| all | prototype+freefall | not run | | not run | |
| all | freefall | not run | | not run | |
| all | open-skydive | not run | | not run | |

## Decisions

No measurement has run: every value below is the safe default (NO-GO). `node tools/spikes/computer-use/verdict.mjs` replaces it from `results/*.json`. This must stay the first fenced JSON block in the file.

```json
{
  "verdict": "NO-GO",
  "ran": false,
  "runtime": "own",
  "freefallLibraries": [],
  "portFromOpenSkydive": [],
  "language": "rust",
  "macPlatformLanguage": "rust",
  "providersFirst": [
    "gemini-live",
    "openai-realtime"
  ],
  "protocolVersion": 1
}
```
