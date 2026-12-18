# Phone frame rate runs

These runs give the refresh rate of each catalog phone in `data/refresh-rates.json`
(`docs/specs/archive/2026-12-16-agent-display-and-live-move.md`, R14). They ran on 2026-12-16 on
BrowserStack Automate, one session at a time, one session per catalog phone. All 26 sessions
returned every state.

## Method

A session loads `https://example.com/` in the Chrome that the real phone has installed. It reads
the `requestAnimationFrame` interval for 5 s in three states:

1. `still`: nothing on the page changes.
2. `animated`: a box moves in each frame.
3. `afterSwipe`: a WebDriver touch swipe, then the animated page again.

Each state gives the frame count, the median interval in ms, and the median and mean rate in Hz.
`targets.json` lists the 26 phones. The command, from the worktree root, alone:

```bash
python3 .claude/agent-harness/bin/ah env run .env --require BROWSERSTACK_USERNAME --require BROWSERSTACK_ACCESS_KEY -- node packages/device-catalog/research/tools/browserstack_collect.mjs frame-rate packages/device-catalog/research/refresh-rate/targets.json packages/device-catalog/research/refresh-rate
```

## Results

| Animated rate | Phones |
|---|---|
| 90 Hz | Pixel 7, OnePlus 11R, OnePlus 13R |
| 60 Hz | Pixel 6, Pixel 7 Pro, Pixel 8, Pixel 9, Pixel 9 Pro, Pixel 10, Pixel 10 Pro, Moto G71 5G, OnePlus 12R, Galaxy M32, Galaxy S21 |
| 30 Hz | Pixel 8 Pro, Pixel 9 Pro XL, Pixel 10 Pro XL, Galaxy S22, S22 Plus, S22 Ultra, S23, S23 Ultra, S24, S24 Ultra, S25, S25 Ultra |

The Galaxy S22, S22 Plus, S22 Ultra, S23 and S23 Ultra gave 24 Hz on the still page. The Galaxy M32
gave 60 Hz still and animated, and 30 Hz after the swipe.

## Rule for the catalog

- An animated rate of 60 Hz or more is the catalog rate, with the basis `measured`.
- An animated rate below 60 Hz gives 60 with the basis `fallback`. The power settings of a
  BrowserStack unit are not known, so such a run does not show the default rate of a retail phone.

## Limits

- Chrome on most of these phones ran at 60 Hz or less, also on a 120 Hz panel. The run does not
  show whether a retail phone with the default display settings gives more.
- The Galaxy S21 and S22 Ultra ran Chrome 114, and the Galaxy S23 ran Chrome 149. Every other phone
  ran Chrome 152.0.7977.54.
- One unit per phone. A second unit of the same model can have other display settings.
