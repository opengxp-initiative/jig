# Ink TypeScript packages

These files come from [OpenGxP Initiative's Ink repository](https://github.com/opengxp-initiative/ink) under the [Apache 2.0 license](LICENSE). The snapshot contains the package manifests and runtime source for `@opengxp/kit` and `@opengxp/ink-format`. Each source file retains its upstream bytes and path. The [pin](pin.json) records the source commit and hashes.

Jig uses the snapshot as npm workspaces so that CI can install the TypeScript dependencies from a standalone checkout. Run `npm run ink:check` to verify the local bytes. To select a new reviewed Ink commit, run `npm run ink:sync -- --from ../ink --commit <full-commit-SHA>`, set [the verifier revision](../../deploy/ink-revision) to the same commit and refresh the npm lockfile if dependency metadata changed. Build the matching verifier and repeat `npm test` and `npm run qualify` before committing.
