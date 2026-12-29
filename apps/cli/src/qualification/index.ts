import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { defaultVerifier } from '@opengxp/jig-bundle';
import { installation, installationSchema, tools, toolSchema } from './installation.ts';
import { collectSamples, operational, samplesSchema } from './operational.ts';
import { readQualification, sealQualification } from './bundle.ts';

const profile = {
  schema: 'jig.qualification/v1',
  nonBindingPilot: true,
  release: 'blocked',
  notRun: [
    'Hosted branch protection',
    'Independent build provenance',
    'External timestamp service',
    'Immutable retention',
    'Human authorization',
  ],
};

function verifier() {
  // Use the exact same executable for the observations, version and digest, including a bare filename.
  const bin = resolve(process.env.GXP_INK_BIN ?? defaultVerifier);
  process.env.GXP_INK_BIN = bin;
  return tools(bin);
}
export function doctor() {
  return { ...profile, ...verifier(), installation: installation() };
}

function observe(
  toolchain: ReturnType<typeof tools>,
  iq: ReturnType<typeof installation> | undefined,
  samples: ReturnType<typeof samplesSchema.parse> | undefined,
  contents: Map<string, Uint8Array>,
  asOf: string,
  out?: string,
) {
  assert(iq || samples, 'Select at least one qualification section');
  assert(new Date(asOf).toISOString() === asOf && Date.parse(asOf) <= Date.now(), 'Invalid observation time');
  const oq = samples ? operational(samples, contents, asOf, out) : undefined;
  if (iq) assert.equal(iq.runner.tools.node, toolchain.node);
  if (oq)
    for (const item of oq.results) {
      assert.equal(item.environment.tools.node, toolchain.node);
      if (iq) assert.deepEqual(item.environment, iq.runner);
    }
  return {
    ...profile,
    ...toolchain,
    asOf,
    ...(iq ? { installation: iq } : {}),
    ...(samples ? { samples, ...oq } : {}),
  };
}
export type Report = ReturnType<typeof observe>;

export function verifyQualification(file: string, root: string, expected: string) {
  const { report, samples } = readQualification(file, root, expected);
  const tools = toolSchema.parse({
    node: report.node,
    lockfile: report.lockfile,
    verifier: report.verifier,
    verifierDigest: report.verifierDigest,
  });
  const replay = observe(
    tools,
    installationSchema.optional().parse(report.installation),
    samplesSchema.optional().parse(report.samples),
    samples,
    report.asOf,
  );
  assert.deepEqual(replay, report, 'Qualification observations do not match');
  return {
    file,
    digest: expected,
    iq: report.installation ? 'recorded' : 'not-run',
    oq: report.samples ? 'reproduced' : 'not-run',
    installation: report.installation,
    trials: report.results?.map(({ name, checks, blocker, verification }) => ({
      name,
      checks,
      blocker,
      ink: verification.result,
    })),
    verifier: report.verifier,
    verifierDigest: report.verifierDigest,
    release: report.release,
    notRun: report.notRun,
  };
}

export async function qualify(out: string, iq: boolean, oq: boolean) {
  const toolchain = verifier();
  const installed = iq ? installation() : undefined;
  mkdirSync(out, { mode: 0o700 });
  const contents = new Map<string, Uint8Array>();
  const samples = oq ? await collectSamples(out, contents) : undefined;
  const report = observe(toolchain, installed, samples, contents, new Date().toISOString(), out);
  const sealed = await sealQualification(out, report, contents);
  const result = verifyQualification(sealed.file, sealed.root, sealed.digest);
  assert.deepEqual(verifier(), toolchain, 'Toolchain changed during qualification');
  writeFileSync(join(out, 'report.json'), JSON.stringify(report, null, 2) + '\n', { flag: 'wx', mode: 0o600 });
  return { ...result, root: sealed.root };
}
