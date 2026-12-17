// A worker pool for the built-in minifiers, which are CPU-bound (Terser most
// of all) and would otherwise run one text at a time on the main thread
//
// This file is both the pool and the worker script it starts (see
// `isMainThread` at the bottom), so the two halves can’t drift apart

import { availableParallelism } from 'node:os';
import { Worker, isMainThread, parentPort } from 'node:worker_threads';
import { defaultMinifiers, minifyText } from './minify.js';

// Smaller texts minify faster than they’d travel to a worker and back
export const POOL_MIN_SIZE = 32 * 1024;

// `PERFYLACTIC_WORKERS` overrides the size; `0` or `1` minify on the main thread
export function poolSize() {
  const requested = Number.parseInt(process.env.PERFYLACTIC_WORKERS ?? '', 10);
  if (Number.isInteger(requested) && requested >= 0) return requested > 1 ? requested : 0;
  return Math.min(Math.max(availableParallelism() - 1, 0), 8);
}

// Workers start on first use, so runs without large texts never pay for them
export function createPool(size = poolSize()) {
  const workers = [];
  const idle = [];
  const queue = [];
  const jobs = new Map();
  let nextId = 0;

  function dispatch() {
    while (idle.length && queue.length) {
      const worker = idle.pop();
      const job = queue.shift();
      jobs.set(job.id, { ...job, worker });
      worker.postMessage({ id: job.id, key: job.key, text: job.text, context: job.context });
    }
  }

  function start() {
    const worker = new Worker(new URL(import.meta.url));
    worker.unref();
    worker.on('message', ({ id, result }) => {
      const job = jobs.get(id);
      jobs.delete(id);
      idle.push(worker);
      job.resolve(result);
      dispatch();
    });
    // A worker that dies fails its jobs, which then count as not minifiable
    worker.on('error', err => {
      workers.splice(workers.indexOf(worker), 1);
      if (idle.includes(worker)) idle.splice(idle.indexOf(worker), 1);
      for (const [id, job] of jobs) {
        if (job.worker !== worker) continue;
        jobs.delete(id);
        job.resolve({ error: err.message });
      }
    });
    workers.push(worker);
    idle.push(worker);
  }

  function run(key, text, context) {
    if (!workers.length) for (let i = 0; i < size; i++) start();
    return new Promise(resolve => {
      queue.push({ id: nextId++, key, text, context, resolve });
      dispatch();
    });
  }

  async function close() {
    await Promise.all(workers.map(worker => worker.terminate()));
  }

  return { size, run, close };
}

if (!isMainThread) {
  parentPort.on('message', async ({ id, key, text, context }) => {
    parentPort.postMessage({ id, result: await minifyText(text, defaultMinifiers[key], context) });
  });
}