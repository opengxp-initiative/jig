import { requirementCounterSchema } from '../../schema/src/index.ts';
import { verifyRequirementCounter, type RegistryTrust } from './approvals.ts';
import type { RegistryGit } from './git.ts';
import { COUNTER_PATH, REQUIREMENTS, RegistryError, versionedPath } from './model.ts';

const decoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });
export const COUNTER_SIGNATURE_PATH = `${COUNTER_PATH}.dsse`;

export class RegistryInventory {
  readonly #git: RegistryGit;
  readonly #trust: RegistryTrust;

  constructor(git: RegistryGit, trust: RegistryTrust) {
    this.#git = git;
    this.#trust = trust;
  }

  readVersion(commit: string, root: string, id: string, version: number) {
    if (!Number.isSafeInteger(version) || version < 1)
      throw new RegistryError('INVALID_REGISTRY', `Invalid registry version ${version}`);
    const file = versionedPath(root, id, version);
    const bytes = this.#git.read(commit, file);
    if (!bytes) throw new RegistryError('INVALID_REGISTRY', `Registry version ${id}@v${version} was not found`);
    return JSON.parse(decoder.decode(bytes));
  }

  readCounter(commit: string, files = this.files(commit, REQUIREMENTS)): number {
    const bytes = this.#git.read(commit, COUNTER_PATH);
    const envelope = this.#git.read(commit, COUNTER_SIGNATURE_PATH);
    if (!bytes && !envelope && files.size === 0) return 1;
    if (!bytes || !envelope) throw new RegistryError('INVALID_REGISTRY', 'Missing signed requirement counter');
    const counter = requirementCounterSchema.parse(JSON.parse(decoder.decode(bytes)));
    try {
      verifyRequirementCounter(counter, envelope, this.#trust);
    } catch (cause) {
      throw new RegistryError('INVALID_REGISTRY', 'Invalid signed requirement counter', { cause });
    }
    if (files.size !== counter.nextId - 1 || [...files.keys()].some(id => Number(id.slice(4)) >= counter.nextId))
      throw new RegistryError('INVALID_REGISTRY', 'Signed requirement counter does not match the allocated IDs');
    return counter.nextId;
  }

  files(commit: string, root: string) {
    const documents = new Map<string, number[]>();
    for (const path of this.#git.paths(commit, root)) {
      if (path === COUNTER_PATH || path === COUNTER_SIGNATURE_PATH) continue;
      const match = /^(REQ-\d{4,}|TC-\d{4,}-\d{2,})\/v([1-9]\d*)\.json$/.exec(path.slice(root.length + 1));
      if (!match) throw new RegistryError('INVALID_REGISTRY', `Unexpected registry path ${path}`);
      const [, id, versionText] = match;
      validateAllocatedId(root, id);
      const versions = documents.get(id) ?? [];
      versions.push(Number(versionText));
      documents.set(id, versions);
    }
    for (const [id, versions] of documents) {
      versions.sort((a, b) => a - b);
      if (versions.some((version, index) => version !== index + 1))
        throw new RegistryError('INVALID_REGISTRY', `Registry versions for ${id} must be consecutive and start at 1`);
    }
    return documents;
  }
}

function validateAllocatedId(root: string, id: string) {
  const match = (root === REQUIREMENTS ? /^REQ-(\d{4,})$/ : /^TC-(\d{4,})-(\d{2,})$/).exec(id);
  const counters = match?.slice(1) ?? [];
  if (
    !counters.length ||
    counters.some((counter, index) => {
      const number = Number(counter);
      const width = index === 0 ? 4 : 2;
      return !Number.isSafeInteger(number) || number < 1 || String(number).padStart(width, '0') !== counter;
    })
  )
    throw new RegistryError('INVALID_REGISTRY', `Invalid allocated ID ${id}`);
}

export function latestVersion(files: Map<string, number[]>, id: string): number {
  const versions = files.get(id);
  if (!versions) throw new RegistryError('INVALID_REGISTRY', `Unknown registry ID ${id}`);
  return versions.length;
}
