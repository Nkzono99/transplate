import { spawn } from 'node:child_process';

export async function run(command: string, args: string[], cwd: string, env: NodeJS.ProcessEnv = process.env, timeout = 120_000): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { cwd, env, windowsHide: true, shell: false, stdio: ['ignore', 'pipe', 'pipe'] });
    let output = '';
    let settled = false;
    const add = (chunk: Buffer) => { output = (output + chunk.toString('utf8')).slice(-2_000_000); };
    child.stdout.on('data', add); child.stderr.on('data', add);
    const timer = setTimeout(() => { child.kill(); settled = true; reject(new Error(`${command} がタイムアウトしました。\n${output.slice(-4000)}`)); }, timeout);
    child.on('error', error => { clearTimeout(timer); if (!settled) reject(new Error(`${command} を実行できません。インストールと PATH を確認してください。\n${error.message}`)); });
    child.on('close', code => { clearTimeout(timer); if (settled) return; if (code === 0) resolve(output); else reject(new Error(`${command} が終了コード ${code} を返しました。\n${output.slice(-10000)}`)); });
  });
}
