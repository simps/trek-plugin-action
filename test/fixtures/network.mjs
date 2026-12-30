// Serve the SDK's expected GitHub URLs from the test checkout and bare Git remotes.
import { readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { join } from 'node:path';

const dir = process.env.FAKE;
globalThis.fetch = async url => {
  const path = new URL(url).pathname;
  if (path.endsWith('/git/refs/tags/v2.1.0')) {
    const sha = execFileSync('git', ['rev-parse', 'v2.1.0'], { encoding: 'utf8' }).trim();
    return Response.json({ object: { type: 'commit', sha } });
  }
  if (path.endsWith('/plugin.zip')) return new Response(readFileSync(join(dir, 'asset.zip')));
  if (path.endsWith('/OWNERS.json')) return Response.json({ plugins: { 'city-notes': { boundOwner: 'tester' } } });
  if (path.includes('/example/catalog/main/registry/plugins/')) {
    return new Response(readFileSync(join(dir, 'catalog/registry/plugins/city-notes.json')));
  }
  if (path.endsWith('/README.md') && process.env.OFFLINE_ERROR) return new Response('', { status: 503 });
  for (const name of ['README.md', 'trek-plugin.json', 'docs/screenshot.png']) {
    if (path.endsWith('/' + name)) return new Response(readFileSync(name), {
      headers: { 'Content-Type': name.endsWith('.png') ? 'image/png' : 'text/plain' },
    });
  }
  throw new Error('Unexpected test request to ' + path);
};
