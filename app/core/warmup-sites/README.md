# Warm-up site lists

This folder holds the built-in site lists and the phrase file of profile warm-up
(spec `docs/specs/2026-11-22-profile-warmup.md`, sections 2.4, 2.5, 2.6.2 and 2.6.3). The files ship
with the core. The core reads them at start through `app/core/src/warmup/siteLists.ts` and
`app/core/src/warmup/phrases.ts`. A bad file stops the start with an error that names the file.

## List files

There is one file per locale country of `contracts/src/locales.ts`, named `<COUNTRY>.json`
(`DE.json`, `FR.json`), and one `global.json`. The core gives a list the id `builtin:<country>` or
`builtin:global` and the English name of its country, for example "Germany".

| Field | Meaning |
|---|---|
| `country` | ISO 3166-1 alpha-2 code of a locale country, or `global`. It equals the file name. |
| `language` | Primary language subtag of the first locale of the country, for example `de`. The robot picks the phrases and the search terms by it. |
| `searchEngine` | The home URL of the country's Google, for example `https://www.google.de/`. |
| `searchTerms` | 10 or more everyday queries in the language. |
| `sites` | 20 or more entries over 4 or more themes. An entry is `{"url", "theme"}`, plus `"video": true` and `"videoPath"` for a video site. |
| `checkedAt` | The UTC date of the last curation check that every entry passed, or `null`. Only the check writes it. |

A site is a public page that needs no account to read: national news, weather, Wikipedia in the
language, public broadcasters, large shops' home pages, sport, recipes, travel and tech. The robot
follows only internal links of a site, so the URL is the entry page of that site.

`videoPath` is the path prefix of the video pages of a video site, for example `/watch` on YouTube.
The robot clicks a link whose path starts with it (spec 2.6.2). It takes video sites from every list
of the session, so `global.json` gives a video site to a country list that has none.

## Themes

`news`, `reference`, `shopping`, `weather`, `sport`, `entertainment`, `video`, `tech`, `travel` and
`food`. The list `WARMUP_THEMES` in `contracts/src/warmup.ts` is the source. A plan can turn
themes off.

## Phrase file

`consent-phrases.json` maps a primary language subtag to four phrase lists. It covers every
language of `LOCALES` and English.

| List | Use |
|---|---|
| `accept` | Names of the accept button of a cookie banner (OneTrust, Didomi, Quantcast, Cookiebot, Google Funding Choices). |
| `reject` | Names of the reject button of a banner. |
| `play` | Names of the play button of a video player. |
| `deny` | Words of sign-in, log-in, log-out, register, account, cart, basket, checkout, subscribe, donate and password. A link whose path or text holds one is never clicked. |

The robot matches a button whose accessible name equals a phrase or starts with it. It uses the
phrases of the profile language first, then the English ones. An accept phrase must never be the
start of a reject phrase, because the robot would then click the wrong button. The test
`app/core/tests/warmup/siteLists.test.ts` checks this rule.

When a consent manager renames a button, the robot logs `no_banner`. The fix is a new phrase in
this file. No code changes.

## Curation check

`tools/warmup-sites-check.mjs` loads the search engine and each site of a list once. It sends one
GET with a generic browser User-Agent, no cookies and no user data. It needs the network, so it is
not part of the gate. A person runs it from the repository root when a list changes:

```bash
node tools/warmup-sites-check.mjs                 # every list
node tools/warmup-sites-check.mjs DE AT global    # some lists
node tools/warmup-sites-check.mjs --drop-failing  # also remove the failing sites
```

A site fails when it answers no 2xx status, when its final URL is a login path, or when it does not
answer in 20 s. A 403 or a 429 counts as a failure, because the site refuses an automated visit
(spec Q4). The check prints each failing entry.

A list whose entries all pass gets `checkedAt` set to the day of the run. A list with a failure
keeps its old `checkedAt`. With `--drop-failing`, the check removes the failing sites and sets
`checkedAt` when the list still has 20 sites over 4 themes and its search engine answered.
Otherwise the list stays as it is. Replace each removed or failing site with another public site
of the same country, then run the check on that list again.
