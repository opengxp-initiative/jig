import { createPublicKey } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { keyIdOf, signerFromPem } from '@opengxp/ink-format';
import { GitRegistry } from '@opengxp/jig-registry';
import { Repository } from '@opengxp/jig-harness';
import { z } from 'zod';

const path = z.string().min(1);
const config = z.strictObject({
  qa: path,
  owner: path,
  allowedSigners: path,
  processDigest: z.string().regex(/^sha256:[0-9a-f]{64}$/),
  unit: path,
  gitSigningKey: path.optional(),
  counterKey: path.optional(),
});
const read = (file: string) => readFileSync(file, 'utf8');
export function workspace(root: string, file: string) {
  const settings = config.parse(JSON.parse(read(file)));
  const qa = createPublicKey(read(settings.qa)),
    owner = createPublicKey(read(settings.owner));
  if (keyIdOf(qa) === keyIdOf(owner)) throw new Error('Separate QA and owner keys required');
  const trust = { qaKeys: new Map([[keyIdOf(qa), qa]]), requirementOwnerKeys: new Map([[keyIdOf(owner), owner]]) };
  const registry = new GitRegistry({ repository: root, allowedSignersFile: settings.allowedSigners, trust });
  return { qa, registry, settings, pin: settings.processDigest, repo: new Repository(root) };
}

export function registryCommand(w: ReturnType<typeof workspace>, args: string[], input?: string) {
  const { registry: r, settings } = w;
  const [kind, verb, id, ...records] = args;
  const req = kind === 'req';
  if (verb === 'list') return req ? r.listRequirements() : r.listTestCases();
  if (verb === 'verify' && id) return req ? r.verifyRequirement(id) : r.verifyTestCase(id);
  const gitSigningKey = settings.gitSigningKey;
  if (!gitSigningKey) throw new Error('Registry writes need a Git signing key');
  if (verb === 'approve' && id && records.length) {
    const [version, ...paths] = records;
    const options = { gitSigningKey, records: paths.map(p => readFileSync(p)) };
    return req ? r.approveRequirement(id, Number(version), options) : r.approveTestCase(id, Number(version), options);
  }
  if (!input) throw new Error('Provide --input <JSON file>');
  const body = JSON.parse(read(input));
  if (verb === 'revise' && id)
    return req ? r.reviseRequirement(id, body, { gitSigningKey }) : r.reviseTestCase(id, body, { gitSigningKey });
  if (verb === 'new' && !req && id) return r.createTestCase(id, body, { gitSigningKey });
  if (verb === 'new' && req && settings.counterKey)
    return r.createRequirement(body, { gitSigningKey, counterSigner: signerFromPem(read(settings.counterKey)) });
  throw new Error('Invalid registry command or missing counter key');
}
