# Security policy

This policy covers the Jig CLI, controller, registry, approval checks, evidence bundles and vendored code.
Please include the revision and the smallest synthetic example that demonstrates the problem.

## Reporting a vulnerability

Please report privately. Do **not** open a public issue, pull request or discussion for a suspected vulnerability.

1. [Report a vulnerability privately on GitHub](https://github.com/opengxp-initiative/jig/security/advisories/new). Sign in to GitHub to open the private form.
2. **By e-mail:** `security@opengxp.net`, in English or German.

A weakness in the design counts: if the architecture in the whitepaper or the plan lets an agent approve its own
work, lower a risk tier, change the tests it is measured against, or produce evidence for a revision other than the
one released, we want to know. Design reports that contain no exploit detail may also be raised as ordinary issues.

## What to expect

Acknowledgement within 3 working days and a first assessment within 10 working days. We follow coordinated disclosure
and credit reporters unless they ask otherwise. There is no bug bounty.

For a problem affecting more than one project, name each affected component in a single private report.
