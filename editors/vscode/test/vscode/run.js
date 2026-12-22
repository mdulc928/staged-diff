// Runs each suite in its own VS Code window, all at once, with its own profile, repository and staging root.
// Set VSCODE_PATH to the editor's executable when it is not the default macOS install.
const { execFileSync, spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const extension = path.join(__dirname, '..', '..');
const cli = path.join(extension, '..', '..', 'staged');
const editor = process.env.VSCODE_PATH || '/Applications/Visual Studio Code.app/Contents/MacOS/Code';
/** @param {string} suite the module to run inside VS Code */
function run(suite) {
  const base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'staged-vsc-')));
  const repo = path.join(base, 'repo');
  const env = { ...process.env, STAGED_ROOT: path.join(base, 'root'), XDG_CONFIG_HOME: path.join(base, 'config'), STAGED_SHELL_ID: 'vscode-test' };
  delete env.ELECTRON_RUN_AS_NODE; // Set when this runs from an editor's own terminal.
  for (const key of Object.keys(env)) if (key.startsWith('VSCODE_') && key !== 'VSCODE_PATH') delete env[key];

  /** @param {string[]} args */
  const staged = (...args) => execFileSync(cli, args, { cwd: repo, env, encoding: 'utf8' });

  fs.mkdirSync(path.join(repo, 'src'), { recursive: true });
  fs.mkdirSync(path.join(base, 'user', 'User'), { recursive: true });
  execFileSync('git', ['init', '-q', '-b', 'feature'], { cwd: repo });
  const original = ['def total(items):', '    result = 0', '    for item in items:', '        result += item', '    return result', '', '',
    'def mean(items):', '    return total(items) / len(items)', ''].join('\n');
  fs.writeFileSync(path.join(repo, 'src', 'stats.py'), original);
  fs.writeFileSync(path.join(repo, 'old.txt'), 'obsolete\n');
  const { staging } = JSON.parse(staged('init', 'first', '--intent', 'Make the stats helpers tolerate empty input.', '--json'));
  fs.mkdirSync(path.join(staging, 'src'));
  fs.writeFileSync(path.join(staging, 'src', 'stats.py'), original
    .replace('    result = 0\n    for item in items:\n        result += item\n    return result', '    return sum(items)')
    .replace('    return total(items)', '    if not items:\n        return 0.0\n    return total(items)'));
  fs.writeFileSync(path.join(staging, 'src', 'new.py'), 'VALUE = 1\n');
  staged('delete', '-f', 'old.txt', '--workspace');
  staged('summarize', '-f', 'src/stats.py', '-m', 'Use sum() and return 0.0 for no items.', '--session-message', 'Tolerate empty input in stats helpers');
  fs.writeFileSync(path.join(base, 'user', 'User', 'settings.json'), JSON.stringify({
    'staged.path': cli, 'workbench.startupEditor': 'none', 'update.mode': 'none', 'telemetry.telemetryLevel': 'off',
    'extensions.autoUpdate': false, 'chat.disableAIFeatures': true, 'git.openRepositoryInParentFolders': 'never',
  }));

  const report = path.join(base, 'report.txt');
  const child = spawn(editor, [
    repo, `--extensionDevelopmentPath=${extension}`, `--extensionTestsPath=${suite}`, `--user-data-dir=${path.join(base, 'user')}`,
    `--extensions-dir=${path.join(base, 'extensions')}`, '--disable-workspace-trust', '--skip-welcome', '--skip-release-notes',
    '--disable-updates', '--use-inmemory-secretstorage', ...(process.env.STAGED_EDITOR_ARGS || '').split(' ').filter(Boolean),
  ], { env: { ...env, STAGED_TEST_STAGING: staging, STAGED_TEST_CLI: cli, STAGED_TEST_REPORT: report }, stdio: 'ignore' });

  const deadline = Date.now() + 60000;
  const poll = setInterval(() => {
    const text = fs.existsSync(report) ? fs.readFileSync(report, 'utf8') : '';
    const done = /^(passed|failed) .*$/m.exec(text);
    if (!done && Date.now() < deadline && child.exitCode === null) return;
    clearInterval(poll);
    console.log(`# ${path.basename(suite)}\n${text || 'The suite never started.'}`);
    if (done?.[1] !== 'passed') process.exitCode = 1;
    // The window can outlive its tests, so close it rather than wait for it.
    child.once('exit', () => fs.rmSync(base, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));
    if (child.exitCode === null) child.kill();
    else child.emit('exit');
  }, 200);
}

const suites = process.env.STAGED_SUITE ? [process.env.STAGED_SUITE] : ['suite.js', 'tools.js'].map((name) => path.join(__dirname, name));
suites.forEach(run);
