import { once } from 'node:events';
import { spawn } from 'node:child_process';
import { mkdir, mkdtemp, writeFile, rm } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { tmpdir } from 'node:os';
import { setTimeout as pause } from 'node:timers/promises';
import { defineTool } from '../tools/Tool.js';
import { withoutKeys } from '../provider/keys.js';
import { jiggy } from './native.js';

async function launch(url) {
  const command = process.platform === 'darwin' ? 'open' : process.platform === 'win32' ? 'rundll32.exe' : 'xdg-open';
  const args = process.platform === 'win32' ? ['url.dll,FileProtocolHandler', url] : [url];
  const child = spawn(command, args, { stdio: 'ignore', env: withoutKeys() });
  const [code] = await once(child, 'exit');
  if (code !== 0) throw new Error('Could not open the Jiggy browser window.');
}

// Only for an explicitly configured Chrome installation. A fresh profile keeps
// the download policy scoped to this studio and away from ordinary browser tabs.
export async function workspaceBrowser(url, root, executable) {
  const profile = await mkdtemp(join(tmpdir(), 'peasant-jiggy-'));
  const cleanup = () => rm(profile, { recursive: true, force: true }).catch(() => {});
  try {
    const folder = await mkdtemp(join(root, 'Jiggy-'));
    await mkdir(join(profile, 'Default'));
    await writeFile(join(profile, 'Default', 'Preferences'), JSON.stringify({
      credentials_enable_service: false,
      profile: { password_manager_enabled: false },
      signin: { allowed: false },
      download: { default_directory: folder, prompt_for_download: false, directory_upgrade: true },
    }));
    const child = spawn(executable, [
      '--user-data-dir=' + profile, '--no-first-run', '--no-default-browser-check',
      '--disable-extensions', '--disable-sync',
      // A disposable studio has no saved logins. Avoid blocking on a keyring
      // prompt while opening the local app. Never apply this to the main profile.
      ...(process.platform === 'linux' ? ['--password-store=basic'] : []),
      '--disable-background-timer-throttling', '--app=' + url,
    ], { stdio: 'ignore', env: withoutKeys() });
    child.once('exit', cleanup);
    await once(child, 'spawn');
    child.unref();
    return basename(folder);
  } catch (error) {
    await cleanup();
    throw error;
  }
}

// The temporary page and bridge belong to this session only. Never take over
// a listener or publish the pairing secret in a tool result or transcript.
export async function studio({ signal, open = launch }) {
  const { createAppServer } = await jiggy('bin/serve.js');
  const { createBridge } = await jiggy('src/mcp/BridgeServer.js');
  const bridge = createBridge({ callTimeoutMs: 60000 });
  const server = createAppServer();
  const close = async () => {
    server.closeAllConnections();
    server.close();
    await bridge.close().catch(() => {});
  };
  try {
    signal?.throwIfAborted();
    await bridge.listen(8749);
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const downloads = await open(`http://127.0.0.1:${server.address().port}/?blank&studio#pair=${bridge.token}`);
    for (let i = 0; i < 150 && !bridge.connected; ++i) await pause(100, null, { signal });
    if (!bridge.connected) throw new Error('Jiggy did not pair within 15 seconds.');
    return { close, downloads };
  } catch (error) {
    await close();
    if (error.code === 'EADDRINUSE') throw new Error('A bridge already owns port 8749. Check its paired tab.');
    throw error;
  }
}

export function startTool(start, downloads) {
  return defineTool({
    name: 'jiggy_start',
    description: 'Open a NEW blank paired Jiggy browser studio if the local bridge is offline. '
      + 'Only for live composition and playback. Save the project before ending Peasant.'
      + (downloads ? ' Creates a workspace folder for downloads and opens a separate Chrome profile.' : ''),
    mutates: true,
    parameters: { type: 'object', properties: {}, additionalProperties: false },
    async run(_, { signal }) {
      const folder = await start(signal);
      return 'Paired the new studio. Inspect Jiggy status before editing.'
        + (folder ? ` Browser saves go into ${folder}/. Use project_save, wait for the file, then jiggy_export.` : '');
    },
  });
}
