import { spawn } from 'node:child_process';

export function run(command, args = [], { cwd, env, timeoutMs = 0, input, onLine } = {}) {
  return new Promise((resolve) => {
    const child = spawn(command, args, { cwd, env: env ?? process.env, windowsHide: true });
    let stdout = '';
    let stderr = '';
    let timedOut = false;
    let timer;
    if (timeoutMs > 0) {
      timer = setTimeout(() => {
        timedOut = true;
        child.kill();
      }, timeoutMs);
    }
    const pipe = (stream, append) => {
      stream.setEncoding('utf8');
      let buf = '';
      stream.on('data', (chunk) => {
        append(chunk);
        if (!onLine) return;
        buf += chunk;
        const lines = buf.split(/\r?\n/);
        buf = lines.pop();
        lines.forEach(onLine);
      });
    };
    pipe(child.stdout, (c) => (stdout += c));
    pipe(child.stderr, (c) => (stderr += c));
    child.on('error', (err) => {
      clearTimeout(timer);
      resolve({ code: -1, stdout, stderr: stderr + String(err), timedOut });
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      resolve({ code: code ?? -1, stdout, stderr, timedOut });
    });
    if (input !== undefined) child.stdin.end(input);
    else child.stdin.end();
  });
}

export function launchDetached(command, args = [], { cwd, env } = {}) {
  const child = spawn(command, args, { cwd, env: env ?? process.env, detached: true, stdio: 'ignore' });
  child.unref();
  return child.pid;
}
