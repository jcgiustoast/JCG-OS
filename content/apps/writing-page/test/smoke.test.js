import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');

test('build writes dist/index.html and dist/app.js', async () => {
  const { build } = await import('../build.mjs');
  await build();
  const html = readFileSync(join(root, 'dist', 'index.html'), 'utf8');
  assert.ok(html.includes('<script src="app.js">'));
  assert.ok(existsSync(join(root, 'dist', 'app.js')));
});
