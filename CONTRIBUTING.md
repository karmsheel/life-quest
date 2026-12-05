# Contributing to LifeQuest

Thanks for wanting to help. This is a local-first tool people trust with their private life, so
the bar is: nothing that phones home, nothing that hides source.

## Before you write code

Read, in this order: [`PRD.md`](PRD.md), [`ARCHITECTURE.md`](ARCHITECTURE.md),
[`DESIGN.md`](DESIGN.md), then [`RULES.md`](RULES.md). `RULES.md` is canonical — if this file
and `RULES.md` disagree, `RULES.md` wins and this file gets fixed.

## Set up

Needs Node 20 or newer; CI runs 22 and the maintainer runs 24.

```sh
npm ci
npm run dev        # the desktop app, Vite on 5173 (strictPort — one instance only)
npm test           # node --test rigs under apps/desktop/tests
npm run typecheck  # tsc, strict, all three projects
npm run docs:check # the wiki and plan pack must match the code
```

`npm run docs:check` is not optional: a user-visible change updates its wiki page in the same
branch, and the release build refuses to start over a stale wiki. Learn more in
[`docs/wiki/`](docs/wiki/index.md).

## Branch and commit

- One task, one branch: `<type>/<slug>` — `feat/`, `fix/`, `docs/`, `chore/`.
- Commit subjects follow the log: `type(scope): lowercase imperative sentence`
  (`fix(review): keep a locked review locked`). No issue numbers in the subject.
- A feature change runs its test rig before you ask for review. A skipped test is evidence of
  nothing.

## Sign your work (DCO, not a CLA)

Every commit must carry a `Signed-off-by` line. `git commit -s` adds it.

```
Developer's Certificate of Origin 1.1

By making a contribution to this project, I certify that:

(a) The contribution was created in whole or in part by me and I have the right to
    submit it under the open source license indicated in the file; or

(b) The contribution is based upon previous work that, to the best of my knowledge,
    is covered under an appropriate open source license and I have the right under
    that license to submit that work with modifications, whether created in whole or
    in part by me, under the same open source license (unless I am permitted to
    submit under a different license), as indicated in the file; or

(c) The contribution was provided directly to me by some other person who certified
    (a), (b) or (c) and I have not modified it.

(d) I understand and agree that this project and the contribution are public and that
    a record of the contribution (including all personal information I submit with it,
    including my sign-off) is maintained indefinitely and may be redistributed
    consistent with this project or the open source license(s) involved.
```

**Licensing of contributions:** inbound equals outbound. Anything you contribute is licensed
under `AGPL-3.0-or-later`, the same terms as the project ([`LICENSE`](LICENSE)).

We use the DCO and not a CLA on purpose: it costs you no paperwork, and it means the project
cannot be quietly relicensed away from the AGPL without every contributor's consent. That
protects you as much as it protects the users.

## What we will not merge

- Telemetry, analytics, crash reporting, or any network call that is on by default.
- A closed-source dependency, or anything that would make the build non-reproducible from this
  repo alone.
- A new runtime dependency without discussing it in an issue first. This project keeps a small
  dependency surface and would rather write 40 lines than add a package.
- Code you do not have the right to contribute — copied from a proprietary codebase, or with no
  clear license.
- Credentials, keys, tokens, vault contents, or personal data in a diff, a test fixture, or a
  screenshot.

## Security

Do not open a public issue for a vulnerability. Email **karmsheel@gmail.com** with steps to
reproduce, and give a fix a chance to ship before you publish.

## Reporting a bug

Say what you did, what you expected, and what happened. Include the version from the release you
downloaded (it matches `apps/desktop/package.json`) and your OS. Screenshots help, but redact
your vault.
