// Builds dist/umspec-mcp.mjs (one file, for Hermes and other apps) and dist/umspec.mcpb (for Claude Desktop).
import { execFileSync } from 'node:child_process';
import { cp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const repo = path.dirname(root), dist = path.join(root, 'dist'), bundle = path.join(dist, 'bundle');
const json = async file => JSON.parse(await readFile(file, 'utf8'));
const { version } = await json(path.join(root, 'package.json'));
process.chdir(root);
await rm(dist, { recursive: true, force: true });
await mkdir(path.join(bundle, 'server'), { recursive: true });

const out = path.join(dist, 'umspec-mcp.mjs');
const result = await build({
  entryPoints: ['src/index.js'], outfile: out, bundle: true, platform: 'node', target: 'node22', format: 'esm', minify: true, legalComments: 'none', metafile: true, logLevel: 'warning',
  define: { __VERSION__: JSON.stringify(version) },
  banner: { js: '#!/usr/bin/env node\nimport { createRequire as __umspecRequire } from "node:module"; const require = __umspecRequire(import.meta.url);' }
});

// The notices of every package that ended up in the file.
const packages = [...new Set(Object.keys(result.metafile.inputs).map(file => file.match(/.*node_modules\/(?:@[^/]+\/)?[^/]+/)?.[0]).filter(Boolean))].sort();
let notices = 'UmSpec MCP includes these packages.\n';
for (const folder of packages) {
  const info = await json(path.join(folder, 'package.json'));
  let text = '';
  for (const file of ['LICENSE', 'LICENSE.md', 'LICENSE.txt', 'license']) {
    try { text = await readFile(path.join(folder, file), 'utf8'); break; } catch {}
  }
  notices += `\n\n==== ${info.name} ${info.version} (${info.license}) ====\n${text}`;
}
notices += '\n\n==== pdf.js (Apache-2.0), included through unpdf ====\nhttps://github.com/mozilla/pdf.js/blob/master/LICENSE\n';
await writeFile(path.join(dist, 'THIRD_PARTY_LICENSES.txt'), notices);

await writeFile(path.join(bundle, 'manifest.json'), JSON.stringify({ ...await json('manifest.json'), version }, null, 2) + '\n');
await cp(out, path.join(bundle, 'server', 'umspec-mcp.mjs'));
await cp(path.join(repo, 'icons', 'icon128.png'), path.join(bundle, 'icon.png'));
await cp(path.join(repo, 'LICENSE'), path.join(bundle, 'LICENSE'));
await cp(path.join(dist, 'THIRD_PARTY_LICENSES.txt'), path.join(bundle, 'THIRD_PARTY_LICENSES.txt'));
const mcpb = path.join(root, 'node_modules', '@anthropic-ai', 'mcpb');
const bin = (await json(path.join(mcpb, 'package.json'))).bin;
const cli = path.join(mcpb, typeof bin === 'string' ? bin : Object.values(bin)[0]);
for (const args of [['validate', path.join(bundle, 'manifest.json')], ['pack', bundle, path.join(dist, 'umspec.mcpb')]]) execFileSync(process.execPath, [cli, ...args], { stdio: 'inherit' });
await rm(bundle, { recursive: true, force: true });
