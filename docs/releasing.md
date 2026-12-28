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

The packed `tapdance-cli-0.1.0.tgz` was about 9 MB, 36 MB unpacked. The script never publishes.

## Try it locally

```bash
pnpm build
node scripts/pack-npm.mjs
npm install -g --prefix /tmp/tapdance-try "$PWD/dist-npm/tapdance-cli-0.1.0.tgz"
/tmp/tapdance-try/bin/tapdance --version
```

Pass the tarball as an absolute path: npm reads a relative `dist-npm/…` path as a GitHub repository.
Use a scratch `TAPDANCE_HOME` for anything beyond `--help`.

## Release a version

1. Set the same version in all five `packages/*/package.json` files, add the release to
   `CHANGELOG.md`, and merge that to `main`. Set the same version in the tag of the two Tapdance
   actions in `examples/workflows/pull-request-proof.yml`, in the three of
   `examples/workflows/testers-at-once.yml`, in the one of
   `examples/workflows/tapdance-command.yml`, and in the copies of the three files in
   `docs/guides/pull-request-proof.md` (a unit test fails while they differ). In the release that
   first holds the inputs `leg` and `legs`, remove the two comment lines at the top of
   `examples/workflows/testers-at-once.yml` that say they are in no release, with their copy in the
   guide, and change the guide's sentences that say "not in release 0.15.0". The actions themselves
   install the CLI version of the commit they are used at, so between the push of the tag and the end
   of the npm publish a workflow that uses the new tag fails at its install step.
2. Tag the merge commit and push the tag:

   ```bash
   git tag v0.1.0
   git push origin v0.1.0
   ```

3. The [release workflow](../.github/workflows/release.yml) runs on a GitHub-hosted Linux runner:
   install, typecheck, tests,
   `docs:check`, pack, a smoke test of the packed package (`--version`, its Simlock, an exit
   code), then `npm publish` with provenance. It refuses a tag that does not match the package version.

To build and pack without publishing, run the workflow by hand from the Actions tab with **publish**
off. The tarball is attached to the run as an artifact.

## How 0.1.0 was published

0.1.0 went to npm on 2026-11-08 by hand, from the owner's Mac: `npm publish` of the packed tarball,
with a one-time password, because the release workflow's tests hit their time limits on GitHub's slower
macOS runner. Setting up trusted publishing for the new package first created a placeholder version,
`0.0.0-stage`. The unit tests now allow 60 s each on CI, so the next tag publishes from the workflow.

## First-time setup on npm

The workflow publishes through npm's trusted publishing: GitHub Actions proves who it is, and no npm
token is stored in the repository.

1. Create an npm account with two-factor authentication, if you have none.
2. **Trusted publisher.** On npmjs.com, open `tapdance-cli` › Settings › Trusted publishing and add
   GitHub Actions: user `mirzemehdi`, repository `tapdance`, workflow `release.yml`, no environment.
   Allow `npm publish`; leave `npm dist-tag` off. Later releases need only the tag.

The workflow passes no npm token. `setup-node` runs without `registry-url` on purpose: with it, the
generated `.npmrc` names an auth token, and npm then does not try trusted publishing.

## Not covered yet

- `scripts/host-setup.sh` still installs Tapdance from source on a host. Switching it to the npm
  package is a separate change.
