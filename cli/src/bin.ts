#!/usr/bin/env node

import { main, defaultHandlers } from './main.js';
import { realDeps } from './deps.js';

process.exitCode = await main(process.argv.slice(2), realDeps(), defaultHandlers);
