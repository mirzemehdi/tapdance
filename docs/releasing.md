# Releasing Tapdance to npm

Tapdance is published as one npm package, **`tapdance-cli`**, whose command is `tapdance`. The name
`tapdance` on npm belongs to an unrelated package, and the `@tapdance` scope is not ours.

## What the package contains

`scripts/pack-npm.mjs` builds it from the workspace:

- the CLI's `dist/`;
- the four other workspace packages (`@tapdance/core`, `@tapdance/provider-simlock`, `@tapdance/sdk`,
  `@tapdance/mcp`), which are not published on their own;
- agent-device 0.22.15 with the same patch pnpm applies in the workspace (`patches/`). A plain npm
  install of it would get the unpatched release, so it travels inside the package as a bundled
  dependency, together with its own dependencies. The patched copy's `package.json` names its patch
  in a `tapdancePatch` field. Simlock 0.12.0 has no patch: it is an ordinary dependency at its exact
  version, installed from npm.

The published `tapdance-cli` 0.17.0 is about 28.5 MB unpacked. The script never publishes.

## Try it locally

```bash
pnpm build
node scripts/pack-npm.mjs
npm install -g --prefix /tmp/tapdance-try "$PWD/dist-npm/tapdance-cli-X.Y.Z.tgz"
/tmp/tapdance-try/bin/tapdance --version
```

Pass the tarball as an absolute path: npm reads a relative `dist-npm/…` path as a GitHub repository.
Use a scratch `TAPDANCE_HOME` for anything beyond `--help`.

## Release a version

1. Set the same version in all five `packages/*/package.json` files, add the release to
   `CHANGELOG.md`, and merge that to `main` with a pull request from a `release/x.y.z` branch. Set
   the same version in the tag of the two Tapdance
   actions in `examples/workflows/pull-request-proof.yml`, in the three of
   `examples/workflows/testers-at-once.yml`, in the one of
   `examples/workflows/tapdance-command.yml`, and in the copies of the three files in
   `docs/guides/pull-request-proof.md` (a unit test fails while they differ). The actions themselves
   install the CLI version of the commit they are used at, so between the push of the tag and the end
   of the npm publish a workflow that uses the new tag fails at its install step.
2. Tag the merge commit and push the tag:

   ```bash
   git tag vX.Y.Z
   git push origin vX.Y.Z
   ```

3. The [release workflow](../.github/workflows/release.yml) runs on a GitHub-hosted Linux runner:
   install, typecheck, tests,
   `docs:check`, pack, a smoke test of the packed package (`--version`, its Simlock, an exit
   code), then `npm publish` with provenance. It refuses a tag that does not match the package version.
4. After the publish, run what the release changed with `tapdance-cli` from npm and the actions at
   the new tag, and write what ran and what did not as a record in `docs/testing/evidence/`
   (`<date>-release-x.y.z.md`), merged with its own pull request. 0.13.0, 0.15.0, 0.16.0 and 0.17.0
   have one.

To build and pack without publishing, run the workflow by hand from the Actions tab with **publish**
off. The tarball is attached to the run as an artifact.

## Releases that did not come from a tag run

0.1.0 went to npm on 2026-11-08 by hand, from the owner's Mac: `npm publish` of the packed tarball,
with a one-time password, because the release workflow's tests hit their time limits on the slower
GitHub-hosted macOS runner the workflow used then. Setting up trusted publishing for the new package
first created a placeholder version, `0.0.0-stage`. The unit tests now allow 60 s each on CI, and
0.1.1 was published from the workflow.

Three later releases did not come from a tag run either: 0.9.0 and 0.11.0 were published by hand,
without provenance, after their tag runs waited for a macOS runner and were cancelled. 0.12.0 was
published by a run of the workflow started by hand on `main`, three commits after its tag; those
commits changed only the workflow and this page. The workflow has run on a Linux runner since.

## First-time setup on npm

The workflow publishes through npm's trusted publishing: GitHub Actions proves who it is, and no npm
token is stored in the repository.

1. Create an npm account with two-factor authentication, if you have none.
2. **Trusted publisher.** On npmjs.com, open `tapdance-cli` › Settings › Trusted publishing and add
   GitHub Actions: user `mirzemehdi`, repository `tapdance`, workflow `release.yml`, no environment.
   Allow `npm publish`; leave `npm dist-tag` off. Later releases need only the tag.

The workflow passes no npm token. `setup-node` runs without `registry-url` on purpose: with it, the
generated `.npmrc` names an auth token, and npm then does not try trusted publishing.

## On a host

`scripts/host-setup.sh --tapdance-version X.Y.Z` installs that release from npm on a host when the
`tapdance` command is missing. Without the flag it builds Tapdance from source.
