import { createPublicKey } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { z } from 'zod';
import { rfc3161 } from '@opengxp/ink-format/rfc3161';
import { canonicalDigest, digestOf } from '@opengxp/kit';
import { verifyProcess } from '@opengxp/jig-process';
import { verifyBundle } from '@opengxp/jig-bundle';

const digest = z.string().regex(/^sha256:[a-f0-9]{64}$/);
const commit = z.string().regex(/^[a-f0-9]{40}(?:[a-f0-9]{24})?$/);
export const handoff = z.strictObject({
  schema: z.literal('jig.handoff/v1'),
  bundle: digest,
  root: digest,
  policy: digest,
  process: digest,
  registry: digest,
  checkpoint: digest,
  timestampTrust: digest,
  base: commit,
  commit,
  timestampSource: z.enum(['external', 'synthetic']),
});

export function authorityFrom(file: string, send: typeof fetch = fetch) {
  const settings = z
    .strictObject({
      endpoint: z.url(),
      rootPem: z.string().min(1),
      expectedRoot: digest,
    })
    .parse(JSON.parse(readFileSync(file, 'utf8')));
  return rfc3161(settings, send);
}

// Only a separately retained record is useful to the recipient. Never discover it inside the export.
export function receive(file: string, expected: unknown, qaPem: string, asOf: string, operatorTrust?: Uint8Array) {
  const pins = handoff.parse(expected);
  if (!z.iso.datetime().safeParse(asOf).success || !Number.isFinite(Date.parse(asOf)) || Date.parse(asOf) > Date.now())
    throw Error('A fixed verification instant at or before now is required');
  const release = 'blocked';
  if (
    pins.timestampSource === 'external'
      ? !operatorTrust || digestOf(operatorTrust) !== pins.timestampTrust
      : operatorTrust !== undefined
  )
    return { status: 1, release, reason: 'Timestamp source or trust differs from the recipient configuration' };
  const verification = verifyBundle(file, pins.root, undefined, { ...pins, asOf });
  if (!verification.review)
    return { status: verification.status, release, reason: verification.reason, report: verification.report };
  const { assessment, checkpoint } = verification.review;
  try {
    if (
      !assessment.processSeal ||
      verification.review.timestampSource !== pins.timestampSource ||
      checkpoint !== pins.checkpoint ||
      canonicalDigest(assessment.registry) !== pins.registry ||
      assessment.run.subject.base !== pins.base ||
      assessment.run.subject.head !== pins.commit ||
      verification.report.summary.claimed !== 0 ||
      verification.report.summary.established !== verification.report.summary.records
    )
      throw Error('Mismatch');
    verifyProcess(assessment.process, assessment.processSeal, createPublicKey(qaPem), pins.process);
  } catch {
    return {
      status: 1,
      release,
      reason: 'Process signature, revision, registry, checkpoint or timestamp coverage mismatch',
    };
  }
  return {
    status: 0,
    release,
    nonBindingPilot: true,
    asOf,
    checkpoint,
    commit: pins.commit,
    timestampTrust: pins.timestampTrust,
    timestampSourceDeclared: pins.timestampSource,
    limit: 'Receipt checks consistency only. Establish operator independence and trust outside this file.',
  };
}
