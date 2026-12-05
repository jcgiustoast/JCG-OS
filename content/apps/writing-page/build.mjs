import { build as esbuild } from 'esbuild';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { dirname, join, resolve } from 'node:path';

const root = dirname(fileURLToPath(import.meta.url));

export async function build() {
  const dist = join(root, 'dist');
  await mkdir(dist, { recursive: true });

  await esbuild({
    entryPoints: [join(root, 'src', 'main.js')],
    outfile: join(dist, 'app.js'),
    bundle: true,
    format: 'iife',
    target: 'es2020',
    minify: true,
  });

  const [html, css] = await Promise.all([
    readFile(join(root, 'src', 'index.html'), 'utf8'),
    readFile(join(root, 'src', 'styles.css'), 'utf8'),
  ]);
  await writeFile(join(dist, 'index.html'), html.replace('/* STYLES */', () => css));
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await build();
}
