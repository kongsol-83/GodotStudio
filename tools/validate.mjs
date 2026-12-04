#!/usr/bin/env node
import { emit, log } from './lib/cli.mjs';
import { loadConfig } from './lib/config.mjs';
import { ROOT } from './lib/env.mjs';
import { validateStudio } from './lib/validate.mjs';

const { errors, report } = validateStudio(ROOT, loadConfig());
for (const e of errors) log(e);
emit({ ok: errors.length === 0, errors, unusedRoles: report.unusedRoles, devTools: report.devTools });
process.exit(errors.length ? 1 : 0);
