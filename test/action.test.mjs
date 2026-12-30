import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash, generateKeyPairSync, verify } from 'node:crypto';
import { chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { fileURLToPath } from 'node:url';

const root = realpathSync(mkdtempSync(join(tmpdir(), 'trek-action-test-')));
after(() => rmSync(root, { recursive: true, force: true }));
const runner = process.env.RUNNER_TEMP || join(root, 'runner');
const plugin = join(root, 'city notes', 'city-notes');
for (const dir of [runner, ...['server', 'client', 'docs'].map(name => join(plugin, name))]) {
  mkdirSync(dir, { recursive: true });
}
writeFileSync(join(plugin, 'trek-plugin.json'), JSON.stringify({
  id: 'city-notes', name: 'City Notes', version: '2.1.0', author: 'Test', apiVersion: 1,
  description: 'A page for reviewing short notes about places to visit on a trip.',
  type: 'page', nativeModules: false, trek: '>=5.0.0 <6.0.0', permissions: [], icon: 'MapPin',
}));
writeFileSync(join(plugin, 'server/index.js'), 'module.exports = {};\n');
writeFileSync(join(plugin, 'client/index.html'), '<!-- trek:ui --><main>City Notes</main>');
writeFileSync(join(plugin, 'docs/screenshot.png'), Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64'));
writeFileSync(join(plugin, 'README.md'), [
  '# City Notes', '## What it does', 'Open this page before a trip to read the notes for each city in the itinerary. '.repeat(7),
  '## Screenshots', '![Preview](docs/screenshot.png)', '## Permissions', 'None.', '## Setup', 'Enable the plugin.',
].join('\n'));

function invoke(command, inputs = {}, failure) {
  const out = join(root, 'output');
  writeFileSync(out, '');
  const env = { ...process.env, GITHUB_WORKSPACE: root, RUNNER_TEMP: runner,
    GITHUB_PATH: join(root, 'path'), GITHUB_OUTPUT: out, INPUT_COMMAND: command,
    INPUT_DIRECTORY: 'city notes/city-notes', GH_TOKEN: '', GITHUB_TOKEN: '', ...inputs };
  const result = spawnSync(process.execPath, [fileURLToPath(new URL('../index.mjs', import.meta.url))],
    { cwd: root, encoding: 'utf8', env });
  if (failure) {
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, failure);
    return result.stderr;
  }
  assert.equal(result.status, 0, result.stderr);
  const lines = readFileSync(out, 'utf8').trim().split('\n');
  return Object.fromEntries(lines.map(line => [line.slice(0, line.indexOf('=')), line.slice(line.indexOf('=') + 1)]));
}

test('setup works outside a plugin and adds the pinned SDK to PATH', () => {
  const out = invoke('setup', { INPUT_DIRECTORY: 'missing' });
  assert.equal(out['sdk-version'], '1.10.3');
  const bin = readFileSync(join(root, 'path'), 'utf8').trim().split('\n').at(-1);
  assert.ok(existsSync(join(bin, 'trek-plugin')));
});

test('validate, pack and sign a standalone plugin without changing its metadata', () => {
  const metadata = invoke('validate');
  assert.equal(metadata['plugin-id'], 'city-notes');
  assert.equal(metadata.version, '2.1.0');
  assert.equal(metadata.tag, 'v2.1.0');
  const out = invoke('pack');
  const zip = readFileSync(out.artifact);
  assert.equal(out.artifact, join(plugin, 'plugin.zip'));
  assert.equal(out.size, String(zip.length));
  assert.equal(out.sha256, createHash('sha256').update(zip).digest('hex'));
  const { publicKey, privateKey } = generateKeyPairSync('ed25519');
  const key = privateKey.export({ type: 'pkcs8', format: 'pem' });
  const signed = invoke('sign', { 'INPUT_SIGNING-KEY': key });
  assert.equal(signed['public-key'], Buffer.from(publicKey.export({ format: 'jwk' }).x, 'base64url').toString('base64'));
  assert.ok(verify(null, zip, publicKey, Buffer.from(signed.signature, 'base64')));
  assert.equal(signed.sha256, out.sha256);
  assert.ok(!readFileSync(join(root, 'output'), 'utf8').includes('PRIVATE KEY'));
});

test('invalid inputs and missing credentials stop before writes', () => {
  invoke('unrelease', {}, /Unsupported/);
  invoke('setup', { 'INPUT_SDK-VERSION': 'latest' }, /exact/);
  invoke('validate', { INPUT_DIRECTORY: '..' }, /outside/);
  invoke('pack', { INPUT_ARTIFACT: '../../../escape.zip' }, /outside/);
  invoke('sign', {}, /Missing signing-key/);
  invoke('sign', { 'INPUT_SIGNING-KEY': 'invalid' }, /Ed25519/);
  invoke('publish', { INPUT_TOKEN: 'offline', 'INPUT_SIGNING-KEY': 'invalid' }, /Ed25519/);
  invoke('publish', { 'INPUT_REQUIRE-SIGNING': 'true' }, /Missing signing-key/);
  invoke('submit', {}, /Missing token/);
  assert.deepEqual(readdirSync(runner).filter(name => name.startsWith('trek-plugin-step-')), []);
});

test('resume a signed publish after upload and submit to a custom registry exactly once', () => {
  const fake = join(root, 'fake');
  const catalog = join(fake, 'catalog');
  mkdirSync(join(catalog, 'registry/plugins'), { recursive: true });
  copyFileSync(new URL('./fixtures/gh', import.meta.url), join(fake, 'gh'));
  chmodSync(join(fake, 'gh'), 0o700);
  const { publicKey, privateKey } = generateKeyPairSync('ed25519');
  const key = privateKey.export({ format: 'pem', type: 'pkcs8' });
  writeFileSync(join(catalog, 'registry/plugins/city-notes.json'), JSON.stringify({
    id: 'city-notes', repo: 'tester/city-notes', versions: [{ version: '2.0.0', signature: 'fixture' }],
    authorPublicKey: Buffer.from(publicKey.export({ format: 'jwk' }).x, 'base64url').toString('base64'),
  }));
  const env = {
    INPUT_REGISTRY: 'example/catalog', INPUT_TOKEN: 'offline', 'INPUT_SIGNING-KEY': key,
    GITHUB_REPOSITORY: 'tester/city-notes', HOME: fake, FAKE: fake, PATH: fake + ':' + process.env.PATH,
    NODE_OPTIONS: '--import=' + new URL('./fixtures/network.mjs', import.meta.url).href,
    GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: join(fake, 'gitconfig'), GIT_ALLOW_PROTOCOL: 'file',
  };
  const git = (cwd, ...args) => execFileSync('git', args, {
    cwd, env: { ...process.env, ...env }, encoding: 'utf8', stdio: 'pipe',
  }).trim();
  git(fake, 'config', '--global', 'user.name', 'Fixture');
  git(fake, 'config', '--global', 'user.email', 'fixture@example.invalid');
  for (const [dir, name, repo] of [[plugin, 'plugin', 'tester/city-notes'], [catalog, 'catalog', 'example/catalog']]) {
    git(dir, 'init', '-q', '-b', 'main');
    git(dir, 'add', '.');
    git(dir, 'commit', '-qm', 'Test fixture');
    const remote = join(fake, name + '.git');
    const url = 'https://github.com/' + repo + '.git';
    git(dir, 'clone', '--bare', '-q', '.', remote);
    git(dir, 'config', '--global', 'url.' + remote + '.insteadOf', url);
    git(dir, 'remote', 'add', 'origin', url);
  }
  invoke('publish', { ...env, OFFLINE_ERROR: 'yes' }, /preflight found/);
  assert.ok(existsSync(join(fake, 'asset.zip')));
  assert.ok(!existsSync(join(fake, 'PR')));
  const checked = invoke('preflight', env);
  const retry = invoke('publish', env);
  assert.equal(retry.sha256, checked.sha256);
  assert.equal(retry['pr-url'], 'https://example.invalid/catalog/pull/1');
  assert.equal(retry['release-url'], 'https://github.com/tester/city-notes/releases/tag/v2.1.0');
  assert.equal(invoke('submit', env)['pr-url'], retry['pr-url']);
  const saved = git(join(fake, 'catalog.git'), 'show',
    'plugin-city-notes-2.1.0:registry/plugins/city-notes.json');
  const [fresh, old] = JSON.parse(saved).versions;
  assert.equal(old.version, '2.0.0');
  assert.equal(fresh.commitSha, git(plugin, 'rev-parse', 'HEAD'));
  assert.equal(fresh.sha256, retry.sha256);
  assert.ok(verify(null, readFileSync(join(fake, 'asset.zip')), publicKey, Buffer.from(fresh.signature, 'base64')));
  writeFileSync(join(fake, 'asset.zip'), 'different bytes');
  invoke('publish', env, /differs from this build/);
  git(plugin, 'commit', '--allow-empty', '-qm', 'Different head');
  invoke('publish', env, /different commit/);
  assert.deepEqual(readdirSync(runner).filter(name => name.startsWith('trek-plugin-step-')), []);
});
