// workspace_light.css is generated from the dark stylesheets; fail if someone
// changed those without regenerating it.
import { spawnSync } from 'node:child_process';
import assert from 'node:assert';

const run = spawnSync('python3', ['scripts/generate_light_theme.py', '--check'], { encoding: 'utf8' });
if (run.error?.code === 'ENOENT') {
  console.log('Light theme check skipped: python3 is not installed');
} else {
  assert.strictEqual(run.status, 0, run.stdout + run.stderr);
  console.log('Light theme stylesheet is up to date');
}
