# Contributing to Antidetect LW

Thank you for your interest in the project. This file tells you how to set up the tree, run the
tests and send a change.

## Set up

| Tool | Version |
|---|---|
| Node.js | 22 or newer (`.nvmrc`) |
| pnpm | the version in `packageManager` of `package.json` |
| Python | 3.12 or newer |
| uv | a recent release |

```sh
git clone https://github.com/launchwrighthq/antidetect-lw.git
cd antidetect-lw
pnpm install
```

The core runs against the reference fake engine when no real engine is installed. You do not need
a Chromium build for a change outside `engine/`. `README.md` shows how to start the core.

## Run the tests

The gate runs the TypeScript typecheck, every package test, the engine build script tests and the
Python lint and tests:

```sh
bash tools/verify.sh
```

A change goes in only when the gate exits 0. For a quick loop, run the tests of one package, for
example `pnpm --filter @antidetect/core test` or `uv run pytest` in a Python package folder.

## Specs first

A new subsystem or a change to a contract starts with a spec in `docs/specs/`. A spec file name
starts with its date (`YYYY-MM-DD-`). It has a Decisions table and ends with a Done means table of
requirements that you can check. `.claude/rules/lw/spec-format.md` gives the format. A small fix
needs no spec.

## Engine patches

The engine is Chromium with the numbered patch series in `engine/patches/`. The file
`engine/patches/series` lists the patches in order, and `engine/README.md` describes the build.
A Chromium build needs about 100 GB of disk and many cores, so the CI workflow
`.github/workflows/engine-build.yml` builds the release engines. The patches change Chromium
files, and those files stay under the Chromium license (`engine/patches/NOTICE-chromium`).

## Send a change

1. Fork the repository and make a branch from `main`.
2. Keep one logical change per commit.
3. Write the commit subject as a conventional commit: `type(scope): summary`, with `feat`, `fix`,
   `refactor`, `chore`, `docs` or `test`, in the imperative mood.
4. Run `bash tools/verify.sh`, then open a pull request that says what changed and how you
   checked it.

## Writing style

Docs, specs and code comments use Simplified Technical English: short sentences, active voice,
one word per concept and no em dashes. `.claude/rules/lw/anti-slop.md` lists the rules. The other
files in `.claude/rules/lw/` hold the rules that coding agents follow in this repository.
`AGENTS.md` lists them.

## Secrets and personal data

Never commit a key, a token, a password, a cookie or a proxy credential. A test uses a fake value.
`.gitleaks.toml` names each fake value that the secret scan allows, and why. Do not add personal
data, such as names, mail addresses, host names or private IP addresses, to code, tests or docs.
Use `user@example.com` and the RFC 5737 addresses (`192.0.2.0/24`, `198.51.100.0/24`,
`203.0.113.0/24`).

## Security reports

Report a security problem through a private GitHub security advisory on this repository, not in a
public issue.

## License

The project uses the MIT license (`LICENSE`). By sending a change, you agree that it is published
under that license.
