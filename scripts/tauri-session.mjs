import { chromium } from 'playwright';
import { spawn, execFile } from 'node:child_process';
import { createServer } from 'node:net';
import { promisify } from 'node:util';
import path from 'node:path';

const execute = promisify(execFile);
export async function launchTauri({ executable, base, folders }) {
  const server = createServer(); await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const port = server.address().port; await new Promise(resolve => server.close(resolve));
  const child = spawn(path.resolve(executable), [], { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'], env: {
    ...process.env, TRANSPLATE_SMOKE: '1', TRANSPLATE_PROJECT: '', TRANSPLATE_TEST_FOLDERS: JSON.stringify(folders),
    TRANSPLATE_PROFILE: path.join(base, 'profile'),
    WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: `--remote-debugging-port=${port} --disable-features=CalculateNativeWinOcclusion --disable-background-timer-throttling --disable-renderer-backgrounding --disable-backgrounding-occluded-windows`,
  } });
  let logs = ''; child.stderr.on('data', chunk => logs = (logs + chunk).slice(-10000));
  let browser;
  try {
    for (let i = 0; i < 200; i++) {
      if (child.exitCode !== null) throw new Error(`Tauri exited: ${child.exitCode} ${logs}`);
      try { await fetch(`http://127.0.0.1:${port}/json/version`).then(r => r.json()); break; } catch {}
      await new Promise(resolve => setTimeout(resolve, 100));
    }
    browser = await chromium.connectOverCDP(`http://127.0.0.1:${port}`);
    let window;
    for (let i = 0; i < 100; i++) {
      window = browser.contexts().flatMap(c => c.pages()).find(p => p.url().includes('tauri.localhost'));
      if (window) break; await new Promise(resolve => setTimeout(resolve, 100));
    }
    if (!window) throw new Error('No Tauri WebView');
    return {
      window,
      async metrics() {
        const script = `$items = @(Get-CimInstance Win32_Process); $ids = [System.Collections.Generic.HashSet[int]]::new(); [void]$ids.Add(${child.pid}); do { $added = $false; foreach ($item in $items) { if ($ids.Contains([int]$item.ParentProcessId) -and $ids.Add([int]$item.ProcessId)) { $added = $true } } } while ($added); @(Get-Process -Id @($ids) -ErrorAction SilentlyContinue | ForEach-Object { [pscustomobject]@{type=$_.ProcessName;privateMiB=$_.PrivateMemorySize64 / 1MB;workingSetMiB=$_.WorkingSet64 / 1MB} }) | ConvertTo-Json -Compress`;
        const { stdout } = await execute('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], { windowsHide: true });
        return JSON.parse(stdout.trim());
      },
      async close() { await browser.close(); await execute('taskkill', ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true }).catch(() => {}); child.kill(); },
    };
  } catch (error) { child.kill(); await browser?.close(); throw error; }
}
