# Release Clusterio Asset Library

Only `@solarcloud7/clusterio-asset-library` is eligible for npm. The workspace root and Clusterio plugin stay private. The [published package](https://www.npmjs.com/package/@solarcloud7/clusterio-asset-library) has a [verified stage-only publisher](https://github.com/solarcloud7/clusterio-graphics/actions/runs/50722683899). For a normal update, use [the release steps](#release-a-subsequent-version). Registration applies only to a new package name.

## Prepare the archive

Use a clean checkout of the intended commit, Node 24.22.3, pnpm 11.25.0, npm 11.19.1 and tar. Run from the workspace root.

```sh
pnpm install --frozen-lockfile
pnpm run release:prepare
node ci/release.mjs v0.3.0
```

Preparation runs the tests, builds the plugin and standardizes the gzip OS byte to match Linux CI before testing the packed workspace. It saves the exact tested `asset-library.tgz` and `release.json` in ignored `dist/asset-library/`. The last command checks the archive against the tag, file list, dependencies, SHA-512 integrity and npm SHASUM without consulting the public registry. Compare both hashes with the package job on the same source. Stop on any failed step or mismatch. Keep those files together through approval.

## Register the package once

Keep `ASSET_LIBRARY_PUBLISH` unset during registration. An authorized maintainer must sign in to npm with access to the `solarcloud7` scope. Check the package page and pending submissions before each command. [First staging](https://docs.npmjs.com/staged-publishing/) creates a publicly visible `0.0.0-stage` placeholder. The real package contents become public upon approval. Review the files and obtain permission for those public changes first.

1. Stage the tested archive from the repository root.

   ```sh
   npm stage publish ./dist/asset-library/asset-library.tgz --ignore-scripts --access=public --tag latest --provenance=false --registry=https://registry.npmjs.org/
   ```

2. Compare the exact name, version, channel and SHASUM with `release.json` in npm **Staged Packages**. Approve with 2FA and wait for the public metadata check.

   ```sh
   node ci/release.mjs v0.3.0 --check-public
   ```

3. Configure [npm trusted publishing](https://docs.npmjs.com/trusted-publishers/) for the library. Select GitHub Actions, owner `solarcloud7`, repository `clusterio-graphics`, workflow filename `publish.yml` and environment `npm-publish`. Permit only `npm stage publish`. Leave direct publishing disabled. No long-lived npm token is needed. The source repository is private, so provenance generation is disabled.
4. After the matching version tag has passed CI, use the manual `finalize` operation below. A matching public version qualifies immediately. A locally staged package awaiting approval must be handled on npm before enabling automation.

### Check the trusted publisher

After configuring npm, dispatch **Publish Clusterio Asset Library** on `main` with `check-publisher` and no tag. A read-only job prepares a fresh tested archive. A separate job in `npm-publish` runs `npm stage publish --dry-run` for the tarball. It requires a positive OIDC exchange for the new name because an anonymous dry run can exit successfully. It discards verbose output and prints only the package and result. This rehearsal creates no reservation, staging request or release.

## Release a subsequent version

1. Change the library version in the same PR. Run [`pnpm run test:consumers`](../README.md#test-a-candidate-in-all-three-consumers) on the intended release tree and compare its printed integrity with the package job. This local check needs access to both private consumers. Use a tag such as `v1.2.3`, `v1.2.3-alpha.1`, `v1.2.3-beta.1` or `v1.2.3-rc.1`. Stable versions use `latest`. Prereleases use the corresponding `alpha`, `beta` or `rc` channel.
2. After merging, check that no manual stages are pending. To opt in, set the GitHub Actions repository variable `ASSET_LIBRARY_PUBLISH` to the exact upcoming tag, including the `v`. Create that tag on the reviewed commit in `main` history. Only one tag is active at a time.
3. [Tag CI](../.github/workflows/ci.yml) tests the package and retains the tested tarball and manifest for 30 days. [Publish Clusterio Asset Library](../.github/workflows/publish.yml) runs from `main` when the selected tag CI succeeds, and checks again every 15 minutes subject to GitHub scheduling delays. Pull requests have no staging permissions.
4. Approve the library on npm after comparing the version, channel and SHASUM with the job summary.
5. The workflow checks the public name, version, channel and SHA-512 integrity before creating one GitHub release with links and checksums. **Delete the repository variable** under Settings → Secrets and variables → Actions → Variables after finalization, or run `gh variable delete ASSET_LIBRARY_PUBLISH --repo solarcloud7/clusterio-graphics`. This stops scheduled jobs from allocating runners for the finished tag.

## Status and recovery

From Actions, dispatch **Publish Clusterio Asset Library** on `main`. Enter the tag and optionally the numeric artifact ID from its successful CI run. The default `status` operation only reads state. `stage-asset-library` and `finalize` each perform a single eligible operation. They use the original CI bytes and recheck the tag and public registry. A tag move, failed CI, expired artifact, wrong integrity or channel downgrade stops the release. For an expired artifact, rerun **all** jobs of the original tag CI run and compare checksums before continuing.

[OIDC cannot list pending stages](https://docs.npmjs.com/cli/v11/commands/npm-stage/). Before each submission, a separate job creates a unique repository label such as `npm-stage-asset-library-v1.2.3`. A duplicate label prevents another attempt. This job has issue write access and no npm identity. Only staging and the manual `check-publisher` rehearsal can request OIDC tokens. Only finalization has contents write access.

If a stage fails or its result is uncertain, clear the opt-in variable and wait for in-flight runs to finish. Inspect npm Staged Packages and the public version. Approve an existing correct submission or wait for registry propagation. Only after confirming there is **no** pending or published version, remove that single reservation label and start a new manual dispatch with the confirmation box checked. Job reruns cannot resubmit. Leave successful reservations intact. Never reuse a published version with different bytes.
