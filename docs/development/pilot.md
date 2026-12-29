# Receive a Jig assessment offline

**Scope** — Use this procedure to repeat a technical check while the existing human process retains authority. A successful receipt leaves release blocked. The local exporter creates disposable controller, policy, root and anchor keys on the same host. Its declaration of an external timestamp source cannot establish independent operation.

## Rehearse on one machine

Run [Follow one requirement](rehearsal.md#follow-one-requirement) first. Use the same shell and keep the original files. The following example simulates separate retention on one machine.

```sh
mkdir "$lab/retained"
cp "$lab/review/handoff.json" "$lab/retained/"
asof="$(node -p 'new Date().toISOString()')"
"$jig" receive "$lab/review/assessment.ink" \
  --receipt "$lab/retained/handoff.json" --qa-key "$lab/example/qa.pem" --as-of "$asof"
```

Expect exit 0, the candidate commit, the checkpoint, a synthetic time source and a blocked release. Repeat with `owner.pem` in place of `qa.pem`. Expect exit 1. Retain the same UTC instant for repeat verification. A future cutoff, missing receipt or missing verifier cannot pass. Older bundles without a sealed process signature and time source can still use the original `verify` workflow. They cannot pass this receipt check.

## Prepare a supervised exercise

1. Name the system owner, operator, independent reviewer and quality decision maker. Agree a single change, frozen acceptance criteria, baseline and candidate commits, acceptable time skew, network routes, retention period and stop conditions. Use approved test data in an isolated environment. Keep real release credentials out of the runner.
2. Have QA supply the process digest, QA public key and registry trust separately. Verify the signed registry history against the retained inventory. Compare scope, exclusions and the approved process with the proposal. The recipient checks a registry digest and a process signature. It does not reconstruct the registry's approval history.
3. Obtain the permitted timestamp authority and CA fingerprint through a separate authenticated channel. On the producer, add `--tsa-config /operator/tsa.json` to the rehearsal's `bundle` command with a new output directory. Omission selects the synthetic authority. A configured failure stops the export. For the recipient, supply `--tsa-config /reviewer/tsa.json` to `receive` using independently acquired trust. Verification remains offline and requires the same CA. Supplying this option also refuses synthetic evidence.
4. Before transfer, have an authorized custodian compare the generated `handoff.json` with expected inputs and independently retain the complete receipt and checkpoint under access control. Record the bundle root, policy and bundle digests at issuance. A receipt delivered beside a bundle can be replaced along with it. Never take that pair alone as proof of origin.
5. On a separate machine, pin the verifier executable and run `receive` with the custodian's receipt, QA key, timestamp configuration and an agreed UTC cutoff. Compare the outcome with a manual review and [repeat one criterion](rehearsal.md#repeat-one-criterion-without-rewriting-history). Keep the original bundle, inventory, receipts, tool digests, cutoff, results, deviations and reviewer decision in protected storage.
6. Stop on any mismatch, missing evidence, unexpected network access or service outage. Preserve failures and use the existing manual process. Exercise recovery in a new directory. Never replace the first observation.

### Timestamp configuration

Both files use the same three fields. Use an approved HTTPS endpoint without credentials, redirects or query parameters. `expectedRoot` is the independently confirmed SHA-256 of the DER-encoded, self-signed CA, prefixed with `sha256:`. Store one PEM certificate as a JSON string with escaped newlines.

```json
{
  "endpoint": "https://tsa.example/stamp",
  "rootPem": "<approved public CA certificate in PEM format>",
  "expectedRoot": "sha256:<64 lowercase hexadecimal digits>"
}
```

The producer sends an RFC 3161 request containing a signature imprint and nonce. It checks the signed response with OpenSSL. The recipient checks the trusted root document, timestamp coverage and evidence with Ink. The endpoint URL alone carries no authority. Confirm the provider's certificate chain and algorithm work with both implementations before the exercise. Local tests replace the HTTP transport and use disposable certificates.

## What remains open

This rehearsal does not connect Jig to an identity provider or confer release authority through [Ink](https://github.com/opengxp-initiative/ink). Identity enrolment and revocation tests, independent source and deployment review, protected key custody, independent retention and a witnessed exercise with named participants remain outstanding. Keep the existing manual decision in force.
