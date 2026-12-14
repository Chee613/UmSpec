// Keeps the SPeCTRUM access key on this computer: Windows account encryption, the macOS Keychain, or an owner-only file on Linux.
import { spawn } from 'node:child_process';
import { chmod, mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import path from 'node:path';

// The home folder is used rather than AppData: Claude Desktop on Windows sees a private copy of AppData, so a key saved
// from a terminal would not be found.
const folder = () => process.env.UMSPEC_HOME || path.join(homedir(), '.umspec');
const SERVICE = 'umspec-mcp', ACCOUNT = 'spectrum';
const validKey = value => /^[A-Za-z0-9]{16,128}$/.test(value);

function run(command, args, input = '') {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'] });
    const timer = setTimeout(() => child.kill(), 30000);
    let out = '';
    child.stdout.on('data', chunk => { out += chunk; });
    child.stdin.on('error', () => {});
    child.on('error', error => { clearTimeout(timer); reject(error); });
    child.on('close', code => { clearTimeout(timer); code === 0 ? resolve(out.trim()) : reject(new Error(path.basename(command) + ' failed')); });
    child.stdin.end(input);
  });
}

function dpapi(mode, input) {
  const exe = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  const body = mode === 'Protect'
    ? '$b=[Text.Encoding]::UTF8.GetBytes($i);[Convert]::ToBase64String([Security.Cryptography.ProtectedData]::Protect($b,$null,"CurrentUser"))'
    : '$b=[Convert]::FromBase64String($i);[Text.Encoding]::UTF8.GetString([Security.Cryptography.ProtectedData]::Unprotect($b,$null,"CurrentUser"))';
  return run(exe, ['-NoProfile', '-NonInteractive', '-Command',
    '$ErrorActionPreference="Stop";Add-Type -AssemblyName System.Security;$i=[Console]::In.ReadToEnd().Trim();' + body], input);
}

async function writePrivate(file, text) {
  await mkdir(path.dirname(file), { recursive: true, mode: 0o700 });
  const temp = file + '.' + process.pid + '.tmp';
  await writeFile(temp, text, { mode: 0o600 });
  await chmod(temp, 0o600);
  await rename(temp, file);
}
async function readIfPresent(file) {
  try { return (await readFile(file, 'utf8')).trim(); } catch (error) { if (error.code === 'ENOENT') return null; throw error; }
}

const stores = {
  win32: {
    where: 'encrypted for your Windows account',
    file: () => path.join(folder(), 'key.dpapi'),
    async save(key) { await writePrivate(this.file(), await dpapi('Protect', key)); },
    async load() { const sealed = await readIfPresent(this.file()); return sealed ? dpapi('Unprotect', sealed).catch(() => null) : null; },
    async remove() { await rm(this.file(), { force: true }); }
  },
  darwin: {
    where: 'in the macOS Keychain',
    // The command is sent on stdin so the key never appears in the process list. The caller has checked it is alphanumeric.
    async save(key) {
      await run('/usr/bin/security', ['-i'], `add-generic-password -U -a ${ACCOUNT} -s ${SERVICE} -w ${key}\n`);
      if (await this.load() !== key) throw new Error('Keychain did not keep the key');
    },
    load: () => run('/usr/bin/security', ['find-generic-password', '-a', ACCOUNT, '-s', SERVICE, '-w']).catch(() => null),
    remove: () => run('/usr/bin/security', ['delete-generic-password', '-a', ACCOUNT, '-s', SERVICE]).catch(() => {})
  },
  linux: {
    where: 'in a file only your account can read (not encrypted)',
    file: () => path.join(folder(), 'key'),
    async save(key) { await writePrivate(this.file(), key + '\n'); },
    load() { return readIfPresent(this.file()); },
    async remove() { await rm(this.file(), { force: true }); }
  }
};
const store = stores[process.platform] || stores.linux;

export const keyLocation = store.where;
export async function saveKey(key) {
  if (!validKey(key)) throw new Error('Unexpected key format');
  await store.save(key);
}
export async function loadKey() {
  const key = await store.load();
  return key && validKey(key) ? key : null;
}
export const removeKey = () => store.remove();
