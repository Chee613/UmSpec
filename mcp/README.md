# UmSpec MCP

Lets an AI assistant, such as Hermes Agent or Claude Desktop, read your own SPeCTRUM courses. You can ask:

- What is due this week that I haven't submitted?
- When is my next class?
- Any new announcements in WIA2001?
- Find the Week 4 slides and summarise them.
- What are my grades so far?

It runs on your own computer and does not need the UmSpec browser extension. It is **read-only**: it cannot submit work, post, or mark attendance. UmSpec is a student project and is not run by Universiti Malaya.

## Set up Hermes Agent

You need [Node.js](https://nodejs.org) 22 or newer.

1. Download `umspec-mcp.mjs` and put it somewhere permanent, such as `C:/umspec/` or `/home/you/umspec/`.
2. Open a terminal in that folder and sign in:

   ```
   node umspec-mcp.mjs login
   ```

3. Add this to `~/.hermes/config.yaml`, using your own path. If `mcp_servers:` is already there, add only the lines below it.

   ```yaml
   mcp_servers:
     umspec:
       command: "node"
       args: ["C:/umspec/umspec-mcp.mjs"]
   ```

4. Start a new Hermes session, or run `/reload mcp`, then ask "What is due this week?"

**If Hermes runs on a remote machine,** do all of this on that machine. The login command prints an address; open it in the browser on your own computer, then paste the link back into the terminal.

## Set up Claude Desktop

1. Download `umspec.mcpb` and open it. Claude Desktop asks whether to install it.
2. Ask Claude "Sign me in to UmSpec" and follow the page that opens.

## Signing in

1. Open the SPeCTRUM page and sign in with your UM account.
2. If the browser asks to open the Moodle app, choose **Cancel**.
3. Right-click the link that says *click here if the app does not open* and choose **Copy link address**. It starts with `moodlemobile://`.
4. Paste it into the UmSpec page or terminal.

**Treat that link like a password.** Never paste it into a chat or send it to anyone. SPeCTRUM sign-ins expire after a while; when that happens, sign in again.

## Privacy and safety

- UmSpec never sees your UM password.
- Your access key stays on the computer running UmSpec: encrypted for your Windows account, in the macOS Keychain, or on Linux in a file only your account can read (not encrypted).
- The key itself could do anything the Moodle app can. UmSpec uses it only for a fixed list of read requests, but anyone who steals it would not be limited. Use only a computer you trust, and avoid shared machines.
- UmSpec has no server and collects nothing. **What you ask about, including grades, is sent to the company running your AI model.**
- To remove the key from your computer, run `node umspec-mcp.mjs logout` or ask your assistant to sign out of UmSpec. This does not cancel the key on SPeCTRUM.

## Limits

- Attendance records are left out on purpose: opening SPeCTRUM's app page for attendance can mark you present.
- Class times come from the SPeCTRUM calendar, so they appear only for courses that use SPeCTRUM attendance.
- It reads PDF, PowerPoint (`.pptx`), Word (`.docx`), web pages, text and code, up to 25 MB. It cannot read pictures or scanned pages.

## For developers

```
npm install
npm test
```

This builds `dist/umspec-mcp.mjs` and `dist/umspec.mcpb`, then tests them against an invented SPeCTRUM. The date, class-group and naming rules come from the extension's `shared/` folder. Any new SPeCTRUM call must be added to `READ_FUNCTIONS` in `src/spectrum.js`, and must be one that Moodle marks as read-only.
