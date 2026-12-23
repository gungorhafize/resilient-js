# resilient-js

[![CI](https://github.com/gungorhafize/resilient-js/actions/workflows/ci.yml/badge.svg)](https://github.com/gungorhafize/resilient-js/actions/workflows/ci.yml)
[![npm](https://img.shields.io/npm/v/@resilient-js/core)](https://www.npmjs.com/package/@resilient-js/core)

Timeouts, retries, a circuit breaker, concurrency limiting and fallbacks for async operations in
TypeScript, behind one `execute` call. No runtime dependencies.

```ts
import { createResilient } from "@resilient-js/core";

const client = createResilient({
  timeout: 2_000,
  retry: { retries: 3, delay: 200, backoff: "exponential", jitter: true },
  circuitBreaker: { failureThreshold: 5, resetTimeout: 30_000 },
  concurrency: { limit: 10, queueLimit: 100 },
});

const user = await client.execute(async (signal) => {
  const response = await fetch("https://api.example.com/users/1", { signal });

  if (!response.ok) {
    throw new Error(`HTTP ${response.status}`);
  }

  return response.json();
});
```

Pass the `signal` on to your operation. A timeout rejects the call either way, but only the signal
stops the work behind it.

## Installation

```bash
npm install @resilient-js/core
```

The package is ESM only.

## Options

Every option is optional, and a feature you don't configure is off. Times are in milliseconds.
Invalid numbers throw a `ConfigurationError` when the client is created, not on the first call.

| Option | Default | Meaning |
|---|---|---|
| `timeout` | none | Time limit for each attempt |
| `retry.retries` | `0` | Extra attempts after the first one |
| `retry.delay` | `100` | Wait before a retry |
| `retry.backoff` | `"fixed"` | `"exponential"` doubles the wait each time |
| `retry.jitter` | `false` | Waits a random time between 0 and the calculated delay |
| `retry.shouldRetry` | always retry | Return `false` to stop retrying |
| `circuitBreaker.failureThreshold` | required | Failures in a row that open the circuit |
| `circuitBreaker.resetTimeout` | required | Time before an open circuit lets a trial call through |
| `concurrency.limit` | required | Calls that may run at once |
| `concurrency.queueLimit` | unlimited | Calls that may wait for a slot |
| `fallback` | none | Supplies a result when the call fails; receives the error |
| `onEvent` | none | Called on retries, timeouts, circuit changes and fallbacks |

"Required" means required once you configure that feature.

### Retrying only some errors

```ts
const client = createResilient({
  retry: {
    retries: 3,
    shouldRetry: ({ error }) => error instanceof TimeoutError,
  },
});
```

`shouldRetry` also receives `attempt`, `retries` and `elapsedTime`.

### Watching what happens

```ts
const client = createResilient({
  timeout: 1_000,
  retry: { retries: 2 },
  onEvent: (event) => console.log(event.type, event),
});
```

Event types: `retry`, `timeout`, `circuit-open`, `circuit-half-open`, `circuit-closed`, `fallback`.

## How the pieces fit together

```
fallback( concurrency( circuit breaker( retry( timeout( operation )))))
```

The order decides how the features affect each other:

- **The timeout applies to each attempt.** Time spent in the queue or between retries does not count.
- **The circuit breaker counts calls, not attempts.** A call that fails after three retries is one
  failure. A successful call resets the count.
- **An open circuit fails fast.** Calls reject with `CircuitOpenError` without running the operation.
  After `resetTimeout`, one trial call decides whether the circuit closes or opens again.
- **A full queue is not a failure of your operation.** The call is rejected at once, without retries
  and without counting towards the circuit breaker.
- **A call keeps its slot while it retries.** `limit` counts `execute` calls, including the waits
  between their attempts.
- **The fallback sees every error,** including timeouts, an open circuit and a full queue.

The circuit breaker and the queue belong to the client. Create one client per dependency and reuse it;
a new client for every call would never open its circuit or limit anything.

## Errors

| Error | When |
|---|---|
| `TimeoutError` | An attempt took longer than `timeout` |
| `CircuitOpenError` | The circuit is open, or a trial call is already running |
| `ConfigurationError` | An option is invalid |
| `Error` ("Concurrency queue limit exceeded") | The queue is full |

Otherwise you get the error your operation threw on its last attempt.

## Limitations

- State lives in memory, so each process has its own circuit and queue.
- A queued call cannot be cancelled, and time in the queue has no limit of its own.
- There is no event for calls that are queued or rejected by a full queue.

## Development

```bash
npm test
npm run typecheck
npm run build
```

## License

[MIT](LICENSE)
