# Docker Image Publishing and Retention

The repository publishes the [Orchestron app](../Dockerfile) and [Singer renderer](../singer/Dockerfile) to GitHub Container Registry (GHCR). Both images support `linux/amd64` and `linux/arm64`. Docker selects the appropriate platform when pulling them.

## Qualify Singer before tagging

Release and local builds enable **Singer authoring** by default. The [publish workflow](../.github/workflows/docker-publish.yml) uses the [Dockerfile](../Dockerfile) default for both the editor and the backend. It ignores any existing `SINGER_AUTHORING` GitHub Actions variable.

To build a playback-only app locally, run `docker build --build-arg SINGER_AUTHORING=0 -t orchestron:reader .` from the repository root. This build preserves lyrics, choir settings and saved takes. It disables the vocal editors and renderer access even when the Singer socket is mounted.

1. Keep a local copy of the last compatible app and companion, their image digests and the exact model and dictionary revisions. Back up [`orchestron_data` and `singer_models`](../INSTALL.docker.md#storage-and-backups) separately. Test on copies. The app retention job can remove older tags.
2. On Apple Silicon Docker Desktop and native Linux amd64, stage both candidate images from the same revision plus a reader build with `--build-arg SINGER_AUTHORING=0`. Use the [isolated release rehearsal](../tools/singer_qualification/README.md) with locally reviewed voice archives. Test empty volumes, damaged input, offline installation, restart, native transfer, version upgrade and rollback. Render relocated CSD packages outside Docker. Keep the [acceptance evidence](../specifications/singer/phase-7.md) with the tested image IDs.
3. Before tagging, review the full [acceptance matrix](../specifications/singer/acceptance.md), including sustained transport, real voices, listening and attribution. Check the [outstanding qualification findings](../specifications/singer/phase-7.md#release-decision). Use a new tag. Verify both revision labels before deploying the pair. Never depend on two independent updates of `latest` being simultaneous.

For rollback rehearsal, stop new preparations and use the [isolated test stack](../tools/singer_qualification/README.md) with the previous compatible pair. A service-only rollback can produce `protocol_mismatch`. Keep the current app reader and use existing selections while restoring the matching renderer. Only roll back the app to a build tested against the newest stored project, archive and history versions. Preserve every model revision still referenced. Never rewrite project versions to force a downgrade.

## Publish a Release

Merge both workflow files into the default branch before publishing the first tag. GitHub runs the tag workflow from the tagged commit, and the cleanup workflow must exist on the default branch for its completion and scheduled triggers to work.

For releases containing compiled playback changes, require passing results from
[Backend playback parity](../.github/workflows/backend-playback.yml) for the release
revision before publishing. It builds and tests Python and Cython playback on Linux
ARM64/AMD64 and Apple Silicon/Intel macOS, including installed-wheel and output-parity
checks. This is a release procedure requirement: the publish workflow does not
automatically wait for that separate workflow. Retain the paired benchmark and real
browser stress results described in [compiled playback](../BACKEND.md#compiled-sequencer-playback),
and keep buffer defaults unchanged unless their own playback validation supports a change.

Use a numeric release tag without a `v` prefix. Replace `1.2.3` with the new version in both commands.

```bash
git push origin main
git tag 1.2.3
git push origin 1.2.3
```

Push the branch containing the workflows before the release tag, and push one release tag at a time. Avoid `git push --tags` for releases: if more than three tags are pushed together, GitHub does not generate the tag events needed to start these workflows.

The [Publish Docker image workflow](../.github/workflows/docker-publish.yml) checks out the tagged commit. When that commit contains [`singer/Dockerfile`](../singer/Dockerfile), the workflow publishes its model-free `public` target first, then the app. Each build targets Linux AMD64 and ARM64 and uses the same release tag, `latest` and commit revision label. Wait for both steps to succeed before announcing the release. If the app build fails after Singer publishes, the two `latest` images can temporarily point to different revisions.

| Service | Release image | Rolling tag |
| --- | --- | --- |
| App | `ghcr.io/thomassresearch/orchestron:1.2.3` | `ghcr.io/thomassresearch/orchestron:latest` |
| Singer | `ghcr.io/thomassresearch/orchestron-singer:1.2.3` | `ghcr.io/thomassresearch/orchestron-singer:latest` |

The public Singer image contains no voicebanks. The [paired Compose setup](../INSTALL.docker.md#published-images) uses a temporary [`pre_start` container](https://docs.docker.com/reference/compose-file/services/#pre_start) to download CHiAKi and the six UFR voices on first startup. Review the linked voice terms before starting. Before tagging, test an empty model volume and a restart without network access. Check that only the app and renderer remain in `docker compose ps -a` after setup and that the renderer can reuse the installed voices.

The publish workflow disables Docker's automatic build-record artifact upload. The GHCR image remains available, while each run no longer adds a `.dockerbuild` artifact to Actions storage. The Buildx cache uses GitHub's separate Actions cache storage.

Every pushed Git tag is eligible, including prerelease tags. `latest` follows publication order, including prereleases. The workflow preserves valid Docker tags exactly, replaces unsupported characters such as `/` with `-` and rejects names that still fail Docker's tag format or 128-character limit. Tag deletion does not publish an image.

The image namespace is derived from the lowercase GitHub repository name, so a fork publishes to its own GHCR package. Both workflows use the built-in `GITHUB_TOKEN`; no Docker Hub account or registry password secret is needed.

## Publish an Existing Tag or Recover a Missed Run

If a tag already exists but no image build ran, first ensure the latest workflows are pushed to `main`. Open **Actions → Publish Docker image → Run workflow**, leave the workflow branch set to `main`, enter the existing tag (for example, `2.0.0`), and start the run.

The manual workflow uses the workflow definition from `main` and checks out exactly `refs/tags/2.0.0`. It publishes `:2.0.0` and `:latest` with revision metadata from the checked-out tag, then triggers the usual cleanup after success. The tag itself does not need to contain the manual trigger. A missing tag fails at checkout; a branch with the same name is not used as a fallback.

Tag and commit checkouts normally have a detached HEAD. Metadata uses workflow context with an explicit revision label from the checkout action's `commit` output, so it does not need to infer a branch name. After pushing a workflow fix to `main`, start a new manual run on `main` for the existing tag; rerunning an old failed job reuses its original workflow definition.

Refresh the Actions page if newly added workflows are not yet listed. Pushing an unchanged tag again returns `Everything up-to-date` and does not create another push event. Use the manual trigger to recover an existing release without moving or deleting its tag.

## Pull and Run

Follow the [Docker installation guide](../INSTALL.docker.md#published-images). Save the [standalone release file](../docker-compose.release.yaml) as `compose.yaml` in an empty folder. If you have no existing library, run `docker volume create orchestron_data` once. Run `docker compose up -d` to pull both `:latest` images. Compose manages the voice and socket volumes and leaves the library external. Check [both services and the installed voices](../INSTALL.docker.md#verify-the-installation) after startup.

After publishing, the workflow checks anonymous access to the release tag and `latest` for each published image. If it cannot read a manifest after three attempts, it names the affected image and tag in a workflow warning. The release job still succeeds.

On first publication, [GHCR defaults new packages to private](https://docs.github.com/en/packages/working-with-a-github-packages-registry/working-with-the-container-registry). Check **both** `orchestron` and `orchestron-singer` in GitHub Packages. For a public release, set each package’s visibility to public and verify `docker compose pull` from a signed-out Docker client. For private images, authenticate Docker to GHCR with an account that can read both packages.

## Keep the Two Newest Images

The [Clean up Docker images workflow](../.github/workflows/docker-cleanup.yml) runs after a successful publish, when the cleanup workflow changes on `main`, daily at 03:23 UTC, and manually from the repository's Actions tab. Failed or canceled publishing runs do not trigger deletion through the completion event.

Cleanup also deletes this repository's `.dockerbuild` build-record artifacts, including records from older runs. A manual dry run leaves both images and artifacts untouched; automatic runs and manual runs with dry run disabled delete the build records. The publish workflow no longer creates new build records. Actions caches remain untouched.

Cleanup applies only to the app package. It keeps the two newest tagged image versions by GHCR's last-updated timestamp. Multiple tags pointing to the same image, such as `1.2.3` and `latest`, count as one image. Older tagged images and unreferenced untagged images are deleted. Architecture and attestation manifests needed by either retained image are preserved, including manifests shared with older images. The package UI can therefore show more than two manifest entries even though only two release images remain. Git tags and GitHub releases are unaffected.

Publishing and cleanup share a concurrency group with `queue: max`, so cleanup cannot delete uploads while these workflows are publishing. GitHub permits up to 100 pending runs in that group. Keep other publishers of this package under the same lock to avoid races.

To preview cleanup, select **Clean up Docker images → Run workflow** and leave **Preview deletions without removing images** enabled. Disable it to apply cleanup manually. Automatic runs apply cleanup. The action also checks retained multi-platform manifests and reports missing children as warnings in the workflow log.

## GitHub Permissions

Publishing requests `contents: read` and `packages: write`; cleanup requests `actions: write` for build-record artifact deletion and `packages: write` for image deletion. Repository or organization policy must permit those workflow permissions and the actions referenced by the workflows. All action references are pinned to commit SHAs.

The repository must have **Admin** access to the container package for deletion. Packages first published by this repository's `GITHUB_TOKEN` normally grant that access automatically. For an existing or manually created package, check **Package settings → Manage Actions access** and grant this repository **Admin** access. The source label on published images links the package to the repository.

If cleanup fails with a permission error, check that package access before rerunning it. GitHub also restricts deletion of public package versions with more than 5,000 downloads; such versions may require GitHub Support and cannot always be removed automatically.

## References

- [Docker multi-platform GitHub Actions builds](https://docs.docker.com/build/ci/github-actions/multi-platform/)
- [GHCR cleanup action and retention rules](https://github.com/dataaxiom/ghcr-cleanup-action)
- [GitHub package deletion permissions](https://docs.github.com/en/packages/learn-github-packages/deleting-and-restoring-a-package)
- [GitHub workflow concurrency queues](https://docs.github.com/en/actions/how-tos/write-workflows/choose-when-workflows-run/control-workflow-concurrency)
- [GitHub workflow triggers and tag-push limits](https://docs.github.com/en/actions/reference/workflows-and-actions/events-that-trigger-workflows)
