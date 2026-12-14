# Preparing the publication tree

The production source and original event media remain on private `main`. The local `public/clean-source` branch contains the same application features with fresh history, generated demonstration media and a publication manifest. Preparation does not contact a provider or change any deployed service.

## Prepare and verify

Install the locked dependencies and make FFmpeg available on PATH, or set `PUBLICATION_FFMPEG` to its executable. FFmpeg is used locally to inspect video dimensions and generate new footage; original frames and audio are not reused. Commit reviewed source changes on `main`, then run:

```sh
npm run review:public
npm run prepare:publication
npm run verify:publication
git rev-list --count public/clean-source
git diff --name-status main public/clean-source
```

Preparation rejects a dirty checkout, source credential findings and unsupported binary content. It uses a temporary Git index, generates a parentless commit, verifies its contents and atomically updates the local publication reference. It preserves the private source files, normal index and `main` reference.

The verifier reads committed candidate blobs, rather than trusting the active checkout. It checks that the candidate has no parents, has no configured credential signatures or private artifacts, retains application source paths, excludes original event-media blobs and encoded inline artwork, and retains only the reviewed font/build binaries with their notices. Inspect `docs/PUBLICATION_MEDIA.json` and `docs/PUBLICATION_STATUS.md` in that branch for the replacement inventory and scope.

These source checks do not prove provider-side credential revocation. A historical diagnostic exposure still requires account-security follow-up even when the old credential and its history are absent from the candidate.

## Share only the candidate

For a source ZIP, use `git archive` with the explicit `public/clean-source` reference. For a portable Git history, use `git bundle create` with that reference alone. Never archive the entire local checkout or create a bundle with `--all`: ignored files and private branches are outside the publication scope.

Publish the verified root commit into a new empty repository, or follow a separately approved plan to replace and clean every published reference of the existing repository. Pushing a clean branch alongside private historical branches does not make the whole repository safe to turn public. No repository visibility change or remote history rewrite is performed by the preparation tool.

## Media and credentials

All original event images, videos, souvenir PDFs and encoded inline artwork are replaced with newly generated neutral examples at the same paths. Artwork dimensions and media formats are preserved where required by their consumers; the original visual presentation is not included. The licensed Android fonts and official Gradle Wrapper are retained with [third-party notices](../THIRD_PARTY_NOTICES.md).

Real credentials, signing keys, station PINs, personal contact mappings and customer exports are not publication inputs. Use the [configuration examples](integrations/configuration.md) for variable names and supply real values privately. To reintroduce original media later, review its ownership, consent and embedded information before changing the publication policy.
