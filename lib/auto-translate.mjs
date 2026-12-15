import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { createInterface } from 'node:readline';
import { lookupTranslation } from './farm-glossary.mjs';

// Share the CPU models between requests. Only field values go over stdin.
// Queue batches by language pair so concurrent requests cannot swap responses.
let worker, idle;
let queue = Promise.resolve();
function stop(child) {
  if (worker === child) worker = undefined;
  child.kill();
}
function infer(from, to, texts) {
  const python = path.resolve(
    '.translation',
    'venv',
    process.platform === 'win32' ? 'Scripts/python.exe' : 'bin/python',
  );
  if (!existsSync(python)) return [];
  clearTimeout(idle);
  if (!worker) {
    const child = spawn(python, [path.resolve('scripts', 'translate.py')], {
      stdio: ['pipe', 'pipe', 'ignore'],
      env: { PATH: process.env.PATH, PYTHONUTF8: '1', OPENBLAS_NUM_THREADS: '1' },
    });
    child.lines = createInterface({ input: child.stdout });
    // In-flight translation has its own timer. An idle worker should not
    // prevent a preview server or tests from exiting.
    child.unref();
    child.stdin.unref?.();
    child.stdout.unref?.();
    child.on('error', () => stop(child));
    child.stdin.on('error', () => stop(child));
    child.once('exit', () => {
      if (worker === child) worker = undefined;
    });
    worker = child;
  }
  const child = worker;
  return new Promise((resolve) => {
    const timeout = setTimeout(() => finish(), 12000);
    function finish(line) {
      clearTimeout(timeout);
      child.lines.off('line', finish);
      child.lines.off('close', finish);
      let result;
      try {
        if (line) result = JSON.parse(line);
      } catch {
        /* Restart a worker that returned malformed data. */
      }
      if (!Array.isArray(result) || result.length !== texts.length) {
        stop(child);
        return resolve([]);
      }
      idle = setTimeout(() => stop(child), 60000);
      idle.unref();
      resolve(result);
    }
    child.lines.once('line', finish);
    child.lines.once('close', finish);
    child.stdin.write(JSON.stringify({ from, to, texts }) + '\n');
  });
}

// Old records did not store a site language. Ignore digits, spaces and codes
// when looking for the predominant writing system of their display text.
export function inputLanguage(text, fallback) {
  const counts = [
    ['ar', (text.match(/[\p{Script=Arabic}&&\p{Letter}]/gv) ?? []).length],
    ['hi', (text.match(/[\p{Script=Devanagari}&&\p{Letter}]/gv) ?? []).length],
    ['en', (text.match(/[\p{Script=Latin}&&\p{Letter}]/gv) ?? []).length],
  ].sort((a, b) => b[1] - a[1]);
  if (counts[1][1] && fallback) return fallback;
  return counts[0][1] ? counts[0][0] : (fallback ?? 'ar');
}

export async function translateFields(jobs) {
  const batches = new Map();
  for (const job of jobs) {
    const { to, text } = job;
    // Keep the selected site language as the source record. For pasted text
    // written entirely in another script, route inference to the right model.
    const from = inputLanguage(text, job.from);
    job.result = lookupTranslation(text, from, to, job.kind);
    if (job.result || process.env.FARM_TRANSLATION === 'glossary') continue;
    const pair = from + '_' + to;
    if (!batches.has(pair)) batches.set(pair, { from, to, batch: [] });
    batches.get(pair).batch.push(job);
  }
  for (const { from, to, batch } of batches.values()) {
    const texts = batch.map((job) => job.text);
    const inference = queue.then(() => infer(from, to, texts));
    queue = inference.catch(() => []);
    const results = await queue;
    batch.forEach((job, i) => {
      job.result = results[i];
    });
  }
}
