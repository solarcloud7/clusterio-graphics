# Release Clusterio Asset Library

Pushing a new version tag on a reviewed commit in `main` history authorizes a public npm release. Only `@solarcloud7/clusterio-asset-library` is published. The workspace root, service and Clusterio plugin stay private. The [source repository](https://github.com/solarcloud7/clusterio-graphics) is public.

## Before the first direct release

1. Retire the old workflow. Check npm for outstanding submissions, let any earlier publication jobs finish and delete the repository Actions variable `ASSET_LIBRARY_PUBLISH`. Merge the new workflow into `main` before granting direct publication.
2. Protect `v*` tags with an active GitHub tag ruleset. Restrict creation to release maintainers and prevent updates and deletion. Protect changes to release workflows on `main`. A tag can run the workflow from the tagged commit, so control who can create the tag.
3. In the GitHub environment `npm-publish`, choose **Selected branches and tags**. Replace the `main` branch rule with a **Tag** rule for `v*`. Allow no branches. A branch named like a version must never have access.
4. In the [npm package settings](https://www.npmjs.com/package/@solarcloud7/clusterio-asset-library), configure the [trusted publisher](https://docs.npmjs.com/trusted-publishers/) for GitHub Actions. Use owner `solarcloud7`, repository `clusterio-graphics`, workflow file `publish.yml` and environment `npm-publish`. Enable direct `npm publish`. Leave separate dist-tag management disabled. No stored npm credential is needed. The workflow requests provenance so a consumer can trace the exact npm archive to the source and GitHub run.

## Verify a candidate

Set the library version in the reviewed PR. From a clean release checkout use Node 24.22.3, pnpm 11.25.0, npm 11.19.1 and tar. Substitute the intended version throughout.

```sh
pnpm install --frozen-lockfile
pnpm run release:prepare
node ci/release.mjs v0.9.0
```

The package job standardizes the gzip OS byte before testing the packed workspace. The tested archive and manifest are `dist/asset-library/asset-library.tgz` and `dist/asset-library/release.json`. Compare the SHA-512 integrity and npm SHASUM with the PR package job. Stop on any mismatch. For paired consumer verification, use [the Chat Relay checks](chat-relay.md) with a compatible trusted checkout.

## Authorize a release

After merge, confirm the exact reviewed commit on `origin/main` and check that the version is unused. Release one version at a time. Create a new tag such as `v0.9.0` on that commit and push only that tag. Stable releases use `latest`. Versions such as `v0.10.0-beta.1` use their own `alpha`, `beta` or `rc` channel. A tag must match the packed library version.

1. [Publish Clusterio Asset Library](../.github/workflows/publish.yml) accepts newly created version tags in the upstream repository. It calls [CI](../.github/workflows/ci.yml) with read access for the same syntax, types, standalone, controller and package checks as a PR. A PR, branch push or manual CI run has no publishing job.
2. CI checks ancestry and uploads one tested archive and its manifest for 30 days. Both release jobs download that artifact by ID. Each verifies the tag object and commit, membership in `main` history, package name, version, exact files, dependencies and checksums. Neither rebuilds the library.
3. Only the npm job has OIDC permission. It refuses a channel downgrade, publishes the verified tarball directly with provenance, then checks the public package name, version, channel, SHA-512 and SHASUM. While npm metadata propagates it retries only reads.
4. Only the GitHub release job has write access to repository contents. It rechecks npm, attaches the same tarball to a draft, verifies the uploaded size and SHA-256, and publishes the release. Prereleases are marked accordingly.

## Recover an interrupted run

npm can take a few minutes to show an accepted version. After upload, the job checks public registry metadata every ten seconds for up to eight minutes. These retries only read metadata. They never submit the archive again.

Open the original tag run and choose **Re-run failed jobs**. An existing npm version with matching hashes and channel skips publication. A conflicting version or changed tag stops the run. If npm accepted the package but the job lost the response, wait for the public metadata to appear before retrying. To compare it with a locally verified candidate, run `node ci/release.mjs v0.9.0 --check-public`.

If only the GitHub job failed, retry that job. It resumes a matching draft and reuses an already verified attachment. It can replace an empty upload placeholder. A conflicting release or asset requires inspection. If the artifact has expired, re-run all jobs on the original tag and compare the checksums again. Never move a tag or replace a published version with different bytes.
