import { spawnSync } from 'node:child_process';
import { createHash, createPrivateKey } from 'node:crypto';
import { appendFileSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { release } from './release.mjs';

const input = name => process.env['INPUT_' + name.toUpperCase()]?.trim() || '';
const runner = process.env.RUNNER_TEMP || tmpdir();
const workspace = realpathSync(process.env.GITHUB_WORKSPACE || process.cwd());
const output = (name, value) => {
  if (/[\r\n]/.test(value)) throw new Error('Invalid output for ' + name);
  if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, name + '=' + value + '\n');
};

function inside(root, path) {
  const rel = relative(root, path);
  if (rel === '..' || rel.startsWith('..' + sep) || /[\r\n]/.test(path)) {
    throw new Error('Path outside the checkout or invalid path');
  }
  return path;
}

function run(cwd, env, program, args) {
  const result = spawnSync(program, args, {
    cwd, env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'], maxBuffer: 8 * 1024 * 1024,
  });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(program + ' failed (exit ' + result.status + ')');
  return result.stdout.trim();
}

function install(version, env) {
  if (!/^\d+\.\d+\.\d+$/.test(version)) throw new Error('sdk-version must be an exact x.y.z version');
  const cache = process.env.RUNNER_TEMP || join(homedir(), '.cache', 'trek-plugin-action');
  const root = join(cache, 'trek-plugin-sdk-' + version);
  const bin = join(root, 'node_modules', '.bin');
  const cli = join(bin, 'trek-plugin');
  if (!existsSync(cli)) {
    mkdirSync(root, { recursive: true });
    run(root, env, 'npm', ['install', '--prefix', root, '--no-save', '--no-package-lock',
      '--ignore-scripts', '--no-audit', '--no-fund', 'trek-plugin-sdk@' + version]);
  }
  const installed = JSON.parse(readFileSync(join(root, 'node_modules/trek-plugin-sdk/package.json')));
  if (installed.version !== version) throw new Error('Installed SDK version does not match sdk-version');
  output('sdk-version', version);
  console.log('trek-plugin-sdk ' + version);
  if (process.env.GITHUB_PATH) appendFileSync(process.env.GITHUB_PATH, bin + '\n');
  return cli;
}

function execute(temp) {
  const command = input('command') || 'validate';
  if (!['setup', 'validate', 'pack', 'sign', 'preflight', 'submit', 'publish'].includes(command)) {
    throw new Error('Unsupported TREK command');
  }
  const signingKey = input('signing-key');
  const token = input('token') || process.env.GH_TOKEN;
  const needsToken = ['publish', 'submit'].includes(command);
  const required = input('require-signing') || 'false';
  if (!['true', 'false'].includes(required)) throw new Error('require-signing must be true or false');
  if (!signingKey && (command === 'sign' || (needsToken && required === 'true'))) {
    throw new Error('Missing signing-key');
  }
  if (needsToken && !token) throw new Error('Missing token for ' + command);
  // GitHub injects action inputs into the environment. Never pass the PEM to child processes.
  const env = { ...process.env, NO_UPDATE_NOTIFIER: '1', GH_PROMPT_DISABLED: '1' };
  for (const name of Object.keys(env)) {
    if (name.startsWith('INPUT_') || name === 'GH_TOKEN' || name === 'GITHUB_TOKEN') delete env[name];
  }
  const cli = install(input('sdk-version') || '1.10.3', env);
  if (command === 'setup') return;

  const dir = inside(workspace, realpathSync(resolve(workspace, input('directory') || '.')));
  const exec = (program, ...args) => run(dir, env, program, args);
  const trek = (...args) => exec(process.execPath, cli, ...args);
  const path = input('artifact') || 'plugin.zip';
  if (command === 'publish' && path !== 'plugin.zip') throw new Error('publish requires plugin.zip');
  const zip = inside(workspace, resolve(dir, path));
  const pack = out => JSON.parse(trek('pack', '.', '--out', out, '--json'));

  let manifest, tag;
  if (command !== 'sign') {
    manifest = JSON.parse(readFileSync(join(dir, 'trek-plugin.json'), 'utf8'));
    tag = input('tag') || 'v' + manifest.version;
    output('plugin-id', manifest.id);
    output('version', manifest.version);
    output('tag', tag);
  }
  if (command === 'validate') {
    console.log(trek('validate', '.'));
    return;
  }
  inside(workspace, realpathSync(dirname(zip)));
  if (lstatSync(zip, { throwIfNoEntry: false })?.isSymbolicLink()) throw new Error('ZIP cannot be a symlink');
  if (!zip.endsWith('.zip')) throw new Error('artifact must be a .zip file');

  const key = signingKey && join(temp, 'signing.key');
  if (key && command !== 'pack') {
    // The SDK may create the release before it first signs a new plugin.
    let type;
    try { type = createPrivateKey(signingKey).asymmetricKeyType; } catch { /* report a generic error below */ }
    if (type !== 'ed25519') throw new Error('Expected an Ed25519 private key in PEM format');
    writeFileSync(key, signingKey + '\n', { mode: 0o600 });
  }
  if (command === 'pack') {
    pack(zip);
  } else if (command === 'sign') {
    const signed = trek('sign', zip, '--key', key);
    const signature = /^signature:\s+(\S+)$/m.exec(signed)?.[1];
    const pub = /^authorPublicKey:\s+(\S+)$/m.exec(signed)?.[1];
    if (!signature || !pub) throw new Error('Unrecognized SDK signing output');
    output('signature', signature);
    output('public-key', pub);
  } else {
    if (token) env.GH_TOKEN = token;
    release({ command, manifest, tag, zip, key, env, temp, trek, pack, exec, output,
      repo: input('repo') || process.env.GITHUB_REPOSITORY,
      registry: input('registry') || 'liketrek/TREK-Plugins', notes: input('notes') });
  }
  const bytes = readFileSync(zip);
  const hash = createHash('sha256').update(bytes).digest('hex');
  output('artifact', zip);
  output('sha256', hash);
  output('size', bytes.length);
  console.log(zip + ' (' + bytes.length + ' bytes, sha256 ' + hash + ')');
}

const temp = mkdtempSync(join(runner, 'trek-plugin-step-'));
try {
  execute(temp);
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
} finally {
  rmSync(temp, { recursive: true, force: true });
}
