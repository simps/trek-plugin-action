import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFileSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const repository = /^[a-zA-Z0-9][a-zA-Z0-9._-]*\/[a-zA-Z0-9][a-zA-Z0-9._-]*$/;

function configureGit(env) {
  // The SDK commits in a separate clone of the registry fork. Scope credentials to this process.
  const name = 'github-actions[bot]';
  const email = '41898282+github-actions[bot]@users.noreply.github.com';
  Object.assign(env, { GIT_AUTHOR_NAME: name, GIT_COMMITTER_NAME: name,
    GIT_AUTHOR_EMAIL: email, GIT_COMMITTER_EMAIL: email });
  let index = Number(env.GIT_CONFIG_COUNT || 0);
  for (const value of ['', '!gh auth git-credential']) {
    env['GIT_CONFIG_KEY_' + index] = 'credential.https://github.com.helper';
    env['GIT_CONFIG_VALUE_' + index++] = value;
  }
  env.GIT_CONFIG_COUNT = String(index);
}

function checkTag(git, tag, repo) {
  const origin = git('config', '--get', 'remote.origin.url').replace(/\.git$/, '').toLowerCase();
  if (!['https://github.com/', 'git@github.com:', 'ssh://git@github.com/'].some(prefix =>
    origin === prefix + repo.toLowerCase())) throw new Error('Git origin must point to ' + repo);
  const ref = 'refs/tags/' + tag;
  const head = git('rev-parse', 'HEAD');
  const local = git('tag', '--list', tag);
  const remote = git('ls-remote', '--tags', 'origin', ref, ref + '^{}');
  const target = remote.split('\n').find(line => line.endsWith('^{}')) || remote;
  if ((local && git('rev-parse', ref + '^{commit}') !== head) ||
      (remote && target.split('\t')[0] !== head)) {
    throw new Error(tag + ' points to a different commit. Refusing to move it.');
  }
  if (remote && !local) git('fetch', '--no-tags', 'origin', ref + ':' + ref);
  return Boolean(remote);
}

const hashFile = path => createHash('sha256').update(readFileSync(path)).digest('hex');

function registryEntry(registry, id, env) {
  const result = spawnSync('gh', ['api', 'repos/' + registry + '/contents/registry/plugins/' + id + '.json',
    '-H', 'Accept: application/vnd.github.raw+json'], { env, encoding: 'utf8' });
  if (result.error) throw result.error;
  if (result.status === 0) return JSON.parse(result.stdout);
  if (result.stderr.includes('HTTP 404')) return null; // first submission
  throw new Error('Could not check the current registry entry for ' + id);
}

function submitOnce({ gh, trek, registry, manifest, args, zip, env, tag, git }) {
  const { id, version } = manifest;
  const entry = registryEntry(registry, id, env);
  const existing = entry?.versions.find(v => v.version === version);
  if (existing) {
    if (existing.gitTag !== tag || existing.sha256 !== hashFile(zip) || existing.commitSha !== git('rev-parse', 'HEAD')) {
      throw new Error('Registry already contains a different release for ' + version);
    }
    console.log('Version already present in ' + registry);
    return;
  }
  const user = gh('api', 'user', '--jq', '.login');
  const prior = gh('pr', 'list', '--repo', registry, '--author', user,
    '--head', 'plugin-' + id + '-' + version, '--state', 'all', '--json', 'state,url',
    '--jq', '.[0] | select(.) | .state + " " + .url');
  if (prior.startsWith('CLOSED ')) throw new Error('Review the closed registry PR before retrying. ' + prior);
  if (prior) return prior.split(' ')[1];
  return trek('submit', '.', ...args, '--zip', zip);
}

export function release({ command, manifest, tag, repo, registry, key, notes, env, temp, zip,
                          exec, trek, pack, output }) {
  if (![repo, registry].every(name => repository.test(name))) throw new Error('Expected owner/name for repo and registry');
  if (!/^[a-z][a-z0-9-]{2,39}$/.test(manifest.id) || !/^[a-zA-Z0-9][a-zA-Z0-9._+-]*$/.test(tag)) {
    throw new Error('Invalid plugin ID or release tag');
  }
  const args = ['--repo', repo, '--tag', tag, '--registry', registry];
  if (key) args.push('--sign', key);
  const git = (...a) => exec('git', ...a);
  const gh = (...a) => exec('gh', ...a);
  if (command === 'preflight') {
    trek('preflight', '.', ...args, '--zip', zip);
    return;
  }
  configureGit(env);
  const tagged = checkTag(git, tag, repo);
  const releases = gh('api', '--paginate', 'repos/' + repo + '/releases', '--jq', '.[].tag_name');
  const exists = releases.split('\n').includes(tag);
  if (exists && !tagged) throw new Error('Release exists but its remote tag is missing');
  let pr;
  if (command === 'publish' && !exists) {
    // The CLI runs local checks, packs, tags, pushes, releases, preflights and opens the PR.
    if (notes) args.push('--notes', notes.replace(/^--/, '\n--'));
    pr = trek('publish', '.', ...args, '--keep-release');
  } else {
    if (!exists) throw new Error('Create the GitHub Release before submitting');
    if (command === 'publish') {
      // A previous publish stopped after upload. Never replace an existing release asset.
      gh('release', 'download', tag, '--repo', repo, '--pattern', 'plugin.zip', '--dir', temp);
      const asset = join(temp, 'plugin.zip');
      if (hashFile(asset) !== pack(join(temp, 'expected.zip')).sha256) {
        throw new Error('Published plugin.zip differs from this build');
      }
      copyFileSync(asset, zip);
    }
    trek('preflight', '.', ...args, '--zip', zip);
    pr = submitOnce({ gh, trek, registry, manifest, args, zip, env, tag, git });
  }
  const url = 'https://github.com/' + repo + '/releases/tag/' + tag;
  output('release-url', url);
  console.log('Release ' + url);
  if (pr) {
    output('pr-url', pr);
    console.log('Registry PR ' + pr);
  }
}
