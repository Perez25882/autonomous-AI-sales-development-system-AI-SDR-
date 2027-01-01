// Checks the locked Python dependencies, including development tools, against
// the PyPI vulnerability database. Needs uv. Fails if anything is found.
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const PIP_AUDIT = 'pip-audit@2.10.1';
const folder = mkdtempSync(join(tmpdir(), 'audit-'));
const run = (command, ...args) => spawnSync(command, args, { stdio: 'inherit' }).status === 0;

let ok = true;
for (const service of ['research', 'training']) {
  const list = join(folder, `${service}.txt`);
  console.log(`\nservices/${service}`);
  ok = run('uv', 'export', '--directory', `services/${service}`, '--locked', '--quiet', '--output-file', list)
    && run('uvx', PIP_AUDIT, '--requirement', list, '--require-hashes', '--disable-pip') && ok;
}
rmSync(folder, { recursive: true });
process.exit(ok ? 0 : 1);
