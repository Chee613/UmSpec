// Starts the MCP server, or runs one of the terminal commands.
import { createInterface } from 'node:readline';
import { Writable } from 'node:stream';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { UserError } from './errors.js';
import { keyLocation, loadKey, removeKey, saveKey } from './keystore.js';
import { createServer } from './server.js';
import { finishSignIn, newSignIn, openBrowser } from './signin.js';
import { Spectrum } from './spectrum.js';

const VERSION = __VERSION__;
const HELP = `UmSpec MCP ${VERSION}: lets an AI assistant read your SPeCTRUM courses.

  login     Sign in to SPeCTRUM
  status    Check whether you are signed in
  logout    Delete the saved key from this computer
  (none)    Start the MCP server; your AI app does this for you`;

// What is pasted is not shown, because the link works like a password.
function askHidden(question) {
  process.stdout.write(question);
  const silent = new Writable({ write(_chunk, _encoding, next) { next(); } });
  const rl = createInterface({ input: process.stdin, output: silent, terminal: process.stdin.isTTY === true });
  return new Promise(resolve => {
    let answer = '';
    rl.on('line', line => { answer = line; rl.close(); });
    // Input left open would keep the program running after sign-in has finished.
    rl.on('close', () => { process.stdin.destroy(); process.stdout.write('\n'); resolve(answer); });
  });
}

async function login() {
  const { url, passport } = newSignIn();
  console.log(`1. Open this page and sign in with your UM account. A browser on any computer works:

   ${url}

2. If the browser asks to open the Moodle app, choose Cancel.
3. Right-click the link that says "click here if the app does not open" and choose Copy link address.
`);
  openBrowser(url);
  const link = await askHidden('4. Paste the link here and press Enter (it stays hidden): ');
  const { name } = await finishSignIn(link, passport, { save: saveKey });
  console.log(`Signed in${name ? ' as ' + name : ''}. Your key is saved ${keyLocation}.`);
}

async function status() {
  const key = await loadKey();
  if (key) return console.log('Signed in as ' + (await new Spectrum(key).site()).fullname + '.');
  console.log('Not signed in.');
  process.exitCode = 1;
}

async function main() {
  if (Number(process.versions.node.split('.')[0]) < 22) throw new UserError('OLD_NODE', 'UmSpec needs Node.js 22 or newer. Get it from https://nodejs.org, then try again.');
  const command = process.argv[2];
  if (!command) {
    // Standard output carries the MCP messages, so a library's own messages must not go there.
    console.log = console.info = console.debug = console.error;
    return createServer(VERSION).connect(new StdioServerTransport());
  }
  if (command === 'login') return login();
  if (command === 'status') return status();
  if (command === 'logout') { await removeKey(); return console.log('Signed out. The key was deleted from this computer.'); }
  if (['version', '--version', '-v'].includes(command)) return console.log(VERSION);
  console.log(HELP);
  if (!['help', '--help', '-h'].includes(command)) process.exitCode = 1;
}

main().catch(error => {
  console.error(error instanceof UserError ? error.message : 'UmSpec hit an unexpected problem: ' + (error?.message || 'unknown'));
  process.exitCode = 1;
});
