import test from "node:test";
import assert from "node:assert/strict";
import { Semaphore } from "../extensions/pi-harness/src/semaphore.ts";

test("semaphore runs at most max tasks and queues extras FIFO", async () => {
  const sem = new Semaphore(2);
  const events = [];
  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  const tasks = [1, 2, 3, 4].map((id) =>
    sem.run(async () => {
      events.push(`start-${id}`);
      await sleep(30);
      events.push(`end-${id}`);
      return id;
    }),
  );
  const results = await Promise.all(tasks);
  assert.deepEqual(results, [1, 2, 3, 4]);
  assert.deepEqual(events.slice(0, 2), ["start-1", "start-2"]);
  assert.ok(events.indexOf("start-3") > events.indexOf("end-1"));
  assert.ok(events.indexOf("start-4") > events.indexOf("end-2"));
  assert.equal(sem.stats.active, 0);
  assert.equal(sem.stats.queued, 0);
});

test("aborting a queued waiter removes it from the queue", async () => {
  const sem = new Semaphore(1);
  const release = await sem.acquire();
  const controller = new AbortController();
  const waiting = sem.acquire(controller.signal);
  assert.equal(sem.stats.queued, 1);
  controller.abort();
  await assert.rejects(waiting, /Aborted/);
  assert.equal(sem.stats.queued, 0);
  release();
  assert.equal(sem.stats.active, 0);
});
