import path from 'node:path';
import { pathToFileURL } from 'node:url';

export function parseArgs(argv = process.argv.slice(2)) {
  const positional = [];
  const flags = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (!a.startsWith('--')) {
      positional.push(a);
      continue;
    }
    const eq = a.indexOf('=');
    if (eq > 0) flags[a.slice(2, eq)] = a.slice(eq + 1);
    else if (argv[i + 1] !== undefined && !argv[i + 1].startsWith('--')) flags[a.slice(2)] = argv[++i];
    else flags[a.slice(2)] = true;
  }
  return { positional, flags };
}

export function isMain(metaUrl) {
  return Boolean(process.argv[1]) && pathToFileURL(path.resolve(process.argv[1])).href.toLowerCase() === metaUrl.toLowerCase();
}

export class CliError extends Error {}

export function fail(message) {
  throw new CliError(message);
}

export const log = (...args) => console.error(...args);

export function emit(value) {
  process.stdout.write(JSON.stringify(value, null, 2) + '\n');
}

export async function main(handlers, usage) {
  const { positional, flags } = parseArgs();
  const [command, ...rest] = positional;
  const handler = handlers[command];
  if (!handler) {
    console.error(usage);
    process.exit(command ? 2 : 0);
  }
  try {
    const code = await handler(rest, flags);
    process.exit(typeof code === 'number' ? code : 0);
  } catch (e) {
    if (e instanceof CliError) {
      console.error(`오류: ${e.message}`);
      process.exit(1);
    }
    throw e;
  }
}
