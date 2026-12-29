// Adapted from Ink scripts/corpus/{make-tsa.sh,tsa.ts}, commit 970bd36 (Apache-2.0).
// The demo makes a short-lived, explicitly synthetic PKI in a disposable directory.
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { X509Certificate } from 'node:crypto';
import { join } from 'node:path';
import { trustedRoot } from '@opengxp/ink-format';
import { sha256Hex } from '@opengxp/kit';
import type { Authority } from '@opengxp/jig-bundle';

export function demoAuthority(dir: string): Authority {
  const openssl = (...args: string[]) =>
    execFileSync('openssl', args, { cwd: dir, stdio: ['ignore', 'pipe', 'pipe'], timeout: 10000 });
  writeFileSync(
    join(dir, 'openssl.cnf'),
    `[req]
distinguished_name=dn
[dn]
[ca_ext]
basicConstraints=critical,CA:TRUE
keyUsage=critical,keyCertSign,cRLSign
subjectKeyIdentifier=hash
[tsa_ext]
basicConstraints=critical,CA:FALSE
keyUsage=critical,digitalSignature
extendedKeyUsage=critical,timeStamping
subjectKeyIdentifier=hash
authorityKeyIdentifier=keyid
[tsa]
default_tsa=stamp
[stamp]
serial=./serial
crypto_device=builtin
signer_digest=sha256
default_policy=1.3.6.1.4.1.99999.7
digests=sha256
accuracy=secs:1
ordering=no
tsa_name=no
ess_cert_id_chain=no
ess_cert_id_alg=sha256
`,
  );
  for (const key of ['root', 'tsa'])
    openssl('genpkey', '-algorithm', 'EC', '-pkeyopt', 'ec_paramgen_curve:P-256', '-out', key + '.key');
  openssl(
    'req',
    '-new',
    '-x509',
    '-config',
    'openssl.cnf',
    '-key',
    'root.key',
    '-subj',
    '/CN=Jig synthetic root',
    '-days',
    '2',
    '-set_serial',
    '1',
    '-extensions',
    'ca_ext',
    '-out',
    'root.pem',
  );
  openssl('req', '-new', '-config', 'openssl.cnf', '-key', 'tsa.key', '-subj', '/CN=Jig demo only', '-out', 'tsa.csr');
  openssl(
    'x509',
    '-req',
    '-in',
    'tsa.csr',
    '-CA',
    'root.pem',
    '-CAkey',
    'root.key',
    '-set_serial',
    '2',
    '-days',
    '1',
    '-extfile',
    'openssl.cnf',
    '-extensions',
    'tsa_ext',
    '-out',
    'tsa.pem',
  );
  const chain = ['tsa.pem', 'root.pem'].map(f => new X509Certificate(readFileSync(join(dir, f))).raw);
  return {
    trustedRoot: trustedRoot([{ name: 'Synthetic demo TSA', chain, validFrom: '2020-01-01T00:00:00Z' }]),
    stamp(signature) {
      const imprint = sha256Hex(signature);
      writeFileSync(join(dir, 'serial'), imprint.slice(0, 16) + '\n');
      openssl('ts', '-query', '-digest', imprint, '-sha256', '-cert', '-no_nonce', '-out', 'request.tsq');
      return openssl(
        'ts',
        '-reply',
        '-config',
        'openssl.cnf',
        '-queryfile',
        'request.tsq',
        '-signer',
        'tsa.pem',
        '-inkey',
        'tsa.key',
        '-chain',
        'root.pem',
        '-token_out',
      );
    },
  };
}
