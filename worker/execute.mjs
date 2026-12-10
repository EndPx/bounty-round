// Only inputs enter the sandbox. Expected outputs and scoring stay in the host checker.
import { readFileSync } from 'node:fs';
const { inputs } = JSON.parse(readFileSync(0, 'utf8'));
const { solve } = await import('/solution.mjs');
if (typeof solve !== 'function') throw new Error('solve export required');
const outputs = [];
for (const input of inputs) outputs.push(await solve(input));
process.stdout.write(JSON.stringify({ outputs }));
