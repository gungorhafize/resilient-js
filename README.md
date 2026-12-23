# resilient-js

[![CI](https://github.com/gungorhafize/resilient-js/actions/workflows/ci.yml/badge.svg)](https://github.com/gungorhafize/resilient-js/actions/workflows/ci.yml)
[![npm](https://img.shields.io/npm/v/@resilient-js/core)](https://www.npmjs.com/package/@resilient-js/core)

**Keep one slow or failing dependency from taking your application down with it.**

`resilient-js` wraps any async operation with a timeout, retries, a circuit breaker, a concurrency limit
and a fallback, behind one `execute` call. Written in TypeScript, with no runtime dependencies.
[Türkçe özet aşağıda](#türkçe).

```bash
npm install @resilient-js/core
```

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

The package is ESM only and ships its own types. CI runs on Node.js 22 and 24.

## What each part is for

| Problem | Use |
|---|---|
| A request hangs | `timeout` |
| A request fails now and then | `retry` |
| A service is down, and more calls only make it worse | `circuitBreaker` |
| Too many calls run at the same time | `concurrency` |
| You can live with an older or simpler answer | `fallback` |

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

## Recipes

### Retry only what can succeed next time

A `404` stays a `404`. Retry timeouts and server errors, and give up on the rest at once:

```ts
import { createResilient, TimeoutError } from "@resilient-js/core";

class HttpError extends Error {
  constructor(readonly status: number) {
    super(`HTTP ${status}`);
  }
}

const client = createResilient({
  timeout: 2_000,
  retry: {
    retries: 3,
    delay: 200,
    backoff: "exponential",
    jitter: true,
    shouldRetry: ({ error }) =>
      error instanceof TimeoutError ||
      (error instanceof HttpError && error.status >= 500),
  },
});
```

`shouldRetry` also receives `attempt`, `retries` and `elapsedTime`.

Be careful with operations that change something, such as a payment. A timed-out request may still have
reached the server, so retry it only if repeating it is safe.

### Serve the last known value when a service is down

```ts
let lastRates = { USD: 1 };

const client = createResilient({
  timeout: 1_000,
  circuitBreaker: { failureThreshold: 3, resetTimeout: 10_000 },
  fallback: () => lastRates,
});

const rates = await client.execute(async (signal) => {
  const response = await fetch("https://api.example.com/rates", { signal });

  if (!response.ok) {
    throw new Error(`HTTP ${response.status}`);
  }

  lastRates = await response.json();
  return lastRates;
});
```

TypeScript does not check that the fallback returns the same type as the operation, so keep the two in
step yourself.

### Log what happens

```ts
const client = createResilient({
  timeout: 1_000,
  retry: { retries: 2 },
  onEvent: (event) => console.log(event.type, event),
});
```

| Event | Extra fields |
|---|---|
| `retry` | `attempt`, `retries`, `delay`, `error` |
| `timeout` | `timeout` |
| `circuit-open` | `failureCount` |
| `circuit-half-open`, `circuit-closed` | none |
| `fallback` | `error` |

Every event also has a `timestamp`.

## How the pieces fit together

```text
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

The circuit breaker and the queue belong to the client. Create one client per dependency and reuse it:

```ts
// Good: every call shares the same circuit and queue.
const payments = createResilient({ concurrency: { limit: 5 } });
export const pay = (id: string) => payments.execute(() => charge(id));

// Wrong: each call gets its own, so nothing is ever limited.
export const payWrong = (id: string) =>
  createResilient({ concurrency: { limit: 5 } }).execute(() => charge(id));
```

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
npm ci
npm test
npm run typecheck
npm run build
```

## License

[MIT](LICENSE)

## Türkçe

`resilient-js`, yavaşlayan veya hata veren bir servisin bütün uygulamanızı etkilemesini önlemeye yardımcı
olur. Asenkron işlemlerinizi tek bir `execute` çağrısıyla sarar:

- **`timeout`:** Her denemeye süre sınırı koyar.
- **`retry`:** Geçici hatalarda, araya bekleme koyarak yeniden dener.
- **`circuitBreaker`:** Art arda hata veren servise bir süre istek göndermez.
- **`concurrency`:** Aynı anda çalışan çağrı sayısını sınırlar, fazlasını kuyruğa alır.
- **`fallback`:** Çağrı başarısız olursa yedek bir sonuç döndürür.

```bash
npm install @resilient-js/core
```

Her servis için bir istemci oluşturup onu yeniden kullanın; devre kesicinin durumu ve kuyruk istemcide
tutulur. Bütün ayarlar için [Options](#options), birlikte nasıl çalıştıkları için
[How the pieces fit together](#how-the-pieces-fit-together) bölümüne bakın.
