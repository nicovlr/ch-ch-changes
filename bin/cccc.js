#!/usr/bin/env node
import { main } from '../skills/ch-ch-changes/scripts/cccc.js';

main().then((code) => { process.exitCode = code; }, (err) => {
  console.error(`ch-ch-changes: ${err.message}`);
  process.exitCode = 1;
});
