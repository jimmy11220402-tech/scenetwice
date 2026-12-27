// Runs many comparisons, a few at a time where the browser allows it.
(function (root) {
  "use strict";

  const { compare } = root.SceneTwice;

  // jobs: [{ a, b }] with prints. Calls onResult(job number, result) for each one.
  // onResult may throw to stop.
  async function compareAll(jobs, sensitivity, shortest, onResult) {
    const waiting = jobs.map((_, n) => n);
    const size = Math.min(4, (navigator.hardwareConcurrency || 2) - 1, jobs.length);
    const workers = [];
    let problem = null;

    const ask = (worker, job) =>
      new Promise((resolve, reject) => {
        worker.onmessage = ({ data }) => resolve(data);
        worker.onerror = (event) => { event.preventDefault(); reject(new Error("no worker")); };
        worker.postMessage({ ...job, sensitivity, shortest });
      });

    async function run(worker) {
      while (waiting.length && !problem) {
        const n = waiting.shift();
        let result;
        try {
          result = await ask(worker, jobs[n]);
        } catch {
          waiting.unshift(n); // done below, on the page itself
          return;
        }
        if (problem) return;
        try {
          onResult(n, result);
        } catch (error) {
          problem = error;
        }
      }
    }

    try {
      // A page opened from a folder isn't allowed to start workers
      for (let k = 0; k < size; k++) workers.push(new Worker("worker.js"));
    } catch { /* compare on the page instead */ }
    try {
      await Promise.all(workers.map(run));
      if (problem) throw problem;
      while (waiting.length) {
        const n = waiting.shift();
        onResult(n, await compare(jobs[n].a, jobs[n].b, sensitivity, shortest));
      }
    } finally {
      for (const worker of workers) worker.terminate();
    }
  }

  root.SceneTwicePool = { compareAll };
})(globalThis);
