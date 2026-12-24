export interface SemaphoreStats {
  max: number;
  active: number;
  queued: number;
}

interface Waiter {
  resolve: (release: () => void) => void;
  reject: (error: Error) => void;
  signal?: AbortSignal;
  onAbort?: () => void;
}

/**
 * FIFO semaphore with abort support. Used to keep at most N subagents running
 * at once; extra tasks wait in the queue and are reported as queued.
 */
export class Semaphore {
  private readonly max: number;
  private active = 0;
  private readonly queue: Waiter[] = [];

  constructor(max: number) {
    this.max = Math.max(1, Math.floor(max));
  }

  get stats(): SemaphoreStats {
    return { max: this.max, active: this.active, queued: this.queue.length };
  }

  acquire(signal?: AbortSignal): Promise<() => void> {
    if (signal?.aborted) return Promise.reject(new Error("Aborted before acquiring a slot"));

    if (this.active < this.max) {
      this.active += 1;
      return Promise.resolve(this.makeRelease());
    }

    return new Promise<() => void>((resolve, reject) => {
      const waiter: Waiter = { resolve, reject, signal };
      if (signal) {
        waiter.onAbort = () => {
          const index = this.queue.indexOf(waiter);
          if (index >= 0) this.queue.splice(index, 1);
          reject(new Error("Aborted while waiting for a slot"));
        };
        signal.addEventListener("abort", waiter.onAbort, { once: true });
      }
      this.queue.push(waiter);
    });
  }

  private makeRelease(): () => void {
    let released = false;
    return () => {
      if (released) return;
      released = true;
      const next = this.queue.shift();
      if (next) {
        if (next.signal && next.onAbort) next.signal.removeEventListener("abort", next.onAbort);
        if (next.signal?.aborted) {
          // The waiter was aborted between dequeue and resolution.
          next.reject(new Error("Aborted while waiting for a slot"));
          this.makeRelease()();
          return;
        }
        next.resolve(this.makeRelease());
      } else {
        this.active -= 1;
      }
    };
  }

  async run<T>(fn: () => Promise<T>, signal?: AbortSignal): Promise<T> {
    const release = await this.acquire(signal);
    try {
      return await fn();
    } finally {
      release();
    }
  }
}
