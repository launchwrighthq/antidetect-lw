# Web Store update-service answers

Answers in the gupdate protocol 2.0 format of `https://clients2.google.com/service/update2/crx`
with `response=updatecheck`. They follow the shape that Chromium's
`extensions/browser/updater/safe_manifest_parser.cc` reads. No test sends a request to Google:
`webStoreClient.test.ts` serves these files from a local `node:http` server.

- `updatecheck-ok.xml`: a newer version with its `codebase`.
- `updatecheck-noupdate.xml`: the installed version is the newest.
- `updatecheck-unknown.xml`: the service does not know the id.

# Chrome Web Store pages

Cuts of pages of `https://chromewebstore.google.com`, recorded once with `curl` and `?hl=en`. The parser and catalog tests read them, or serve them from a local `node:http` server.

- `search-metamask.html`: `/search/metamask`. The cut keeps the two `AF_initDataCallback` scripts
  and the first 4 of 7 result arrays, each with every field that the store sent.
- `search-empty.html`: `/search/zqxjkvwpqzzyxx%20qqwzxv`, the "no results" state.
- `detail-metamask.html`: the title and the Open Graph tags of
  `/detail/nkbihfbeogaeaoehlefnkodbefgpgknn`.
- `detail-unknown.html`: the same tags of `/detail/aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa`, an id that
  the store does not know. The store answers HTTP 200 with its own banner as `og:image`.

The record used the default user agent of `curl`. From some regions, the store answers a
Chrome user agent that sends no cookie with HTTP 302 to `consent.google.com`.
