import { describe, expect, it, vi } from "vitest";
import { createResilient } from "../src/index.js";

const wait = (ms: number) =>
  new Promise<void>((resolve) => setTimeout(resolve, ms));

function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>((r) => {
    resolve = r;
  });

  return { promise, resolve };
}

describe("concurrency option", () => {
  it("should not run more operations at once than the limit", async () => {
    const client = createResilient({ concurrency: { limit: 2 } });

    let active = 0;
    let maxActive = 0;

    const operation = async () => {
      active++;
      maxActive = Math.max(maxActive, active);
      await wait(10);
      active--;
    };

    await Promise.all(
      Array.from({ length: 6 }, () => client.execute(operation))
    );

    expect(maxActive).toBe(2);
  });

  it("should reject without running the operation when the queue is full", async () => {
    const client = createResilient({
      concurrency: { limit: 1, queueLimit: 0 },
    });
    const gate = deferred();
    const rejected = vi.fn(async () => "second");

    const first = client.execute(() => gate.promise);

    await expect(client.execute(rejected)).rejects.toThrow(
      "Concurrency queue limit exceeded"
    );
    expect(rejected).not.toHaveBeenCalled();

    gate.resolve();
    await first;
  });

  it("should use the fallback when the queue is full", async () => {
    const client = createResilient({
      concurrency: { limit: 1, queueLimit: 0 },
      fallback: () => "fallback",
    });
    const gate = deferred();

    const first = client.execute(() => gate.promise);

    await expect(client.execute(async () => "second")).resolves.toBe(
      "fallback"
    );

    gate.resolve();
    await first;
  });

  it("should not retry or open the circuit when the queue is full", async () => {
    const onEvent = vi.fn();
    const client = createResilient({
      concurrency: { limit: 1, queueLimit: 0 },
      retry: { retries: 2, delay: 1 },
      circuitBreaker: { failureThreshold: 1, resetTimeout: 10_000 },
      onEvent,
    });
    const gate = deferred();

    const first = client.execute(() => gate.promise);

    await expect(client.execute(async () => "second")).rejects.toThrow(
      "Concurrency queue limit exceeded"
    );

    gate.resolve();
    await first;

    expect(onEvent).not.toHaveBeenCalled();
    await expect(client.execute(async () => "third")).resolves.toBe("third");
  });

  it("should not count time spent in the queue towards the timeout", async () => {
    const client = createResilient({
      concurrency: { limit: 1 },
      timeout: 60,
    });

    const operation = () => wait(40);

    await expect(
      Promise.all([
        client.execute(operation),
        client.execute(operation),
        client.execute(operation),
      ])
    ).resolves.toHaveLength(3);
  });

  it("should keep the slot while an operation is being retried", async () => {
    const client = createResilient({
      concurrency: { limit: 1 },
      retry: { retries: 1, delay: 10 },
    });
    const order: string[] = [];
    let attempts = 0;

    await Promise.all([
      client.execute(async () => {
        attempts++;
        order.push(`first-${attempts}`);

        if (attempts === 1) {
          throw new Error("failure");
        }
      }),
      client.execute(async () => {
        order.push("second");
      }),
    ]);

    expect(order).toEqual(["first-1", "first-2", "second"]);
  });
});
