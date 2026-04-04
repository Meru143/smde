# Smart Maritime Document Extractor (SMDE)

`Node.js 22 | TypeScript 6 | Express 5 | SQLite`

SMDE is a production-oriented backend API that accepts maritime seafarer documents, runs them through a vision-capable LLM pipeline, stores structured extraction records, validates a session across multiple documents, and produces a hire/no-hire compliance report without making a second report-time LLM call.

## Setup in 3 Commands

```bash
cp .env.example .env
npm install
npm run dev
```

Fill `LLM_PROVIDER`, `LLM_MODEL`, and `LLM_API_KEY` in `.env` before starting the service.

## Endpoint Reference

| Method | Path | Description | Notes |
| --- | --- | --- | --- |
| `POST` | `/api/extract` | Upload a document for extraction | Supports `?mode=sync` and `?mode=async`; multipart field name is `document` |
| `GET` | `/api/jobs/:jobId` | Poll async extraction status | Returns `QUEUED`, `PROCESSING`, `COMPLETE`, or `FAILED` |
| `POST` | `/api/jobs/:jobId/retry` | Re-queue a failed async extraction | Rejects jobs that are not `FAILED` or not retryable |
| `GET` | `/api/sessions/:sessionId` | List extracted documents for a session | Includes detected role, overall health, and pending jobs |
| `GET` | `/api/sessions/:sessionId/expiring` | List expiring documents for a session | Uses `withinDays`, defaults to `90`, and sorts by urgency |
| `POST` | `/api/sessions/:sessionId/validate` | Run cross-document compliance validation | Requires at least 2 extracted documents |
| `GET` | `/api/sessions/:sessionId/report` | Build a structured compliance report | Derived from stored extraction and validation data only |
| `GET` | `/api/health` | Service health check | Reports database, LLM provider, and queue status |

## Environment Variables

| Variable | Required | Default | Purpose |
| --- | --- | --- | --- |
| `PORT` | No | `3000` | HTTP port for the API server |
| `LLM_PROVIDER` | Yes | `anthropic` | LLM vendor selector: `anthropic`, `gemini`, `groq`, or `mistral` |
| `LLM_MODEL` | Yes | `claude-haiku-4-5-20251001` | Model name used for extraction and validation |
| `LLM_API_KEY` | Yes | `""` | Provider API key |
| `WEBHOOK_SECRET` | No | `""` | HMAC secret used to sign optional async completion webhooks |
| `DATABASE_PATH` | No | `./data/smde.db` | SQLite database file path |
| `MAX_FILE_SIZE_MB` | No | `10` | Upload size limit for `/api/extract` |
| `WORKER_POLL_INTERVAL_MS` | No | `2000` | Poll interval for the async worker |
| `LLM_TIMEOUT_MS` | No | `30000` | Per-call timeout for LLM requests |
| `RATE_LIMIT_MAX` | No | `10` | Maximum extract requests per window per IP |
| `RATE_LIMIT_WINDOW_MS` | No | `60000` | Rate-limit window in milliseconds |
| `LOG_LEVEL` | No | `info` | Pino log level |
| `NODE_ENV` | No | `development` | Runtime environment |

## Running Tests

```bash
npm test
npm run test:unit
npm run test:integration
```

`npm test` currently runs the full unit plus integration Vitest suite. `npm run typecheck` and `npm run lint` both run `tsc --noEmit` because the assignment pinned the dependency set and does not include ESLint.

## Async vs Sync

Use `mode=sync` for small documents when the caller needs the extraction in a single round trip. Use `mode=async` when upload latency matters more than immediate results, when a caller can poll, or when concurrency starts to stack enough work that blocking the request thread is a poor fit. The async mode also accepts an optional `webhookUrl` form field and signs completion callbacks with `WEBHOOK_SECRET`. The implementation keeps both modes on the same extraction pipeline, so the difference is scheduling rather than extraction logic.

## LLM Provider Configuration

Set the provider triplet in `.env`:

```env
LLM_PROVIDER=anthropic
LLM_MODEL=claude-haiku-4-5-20251001
LLM_API_KEY=your-key
```

Anthropic works with `claude-haiku-4-5-20251001`. Gemini works with `gemini-2.0-flash`. Groq and Mistral are wired behind the same provider interface and can be selected through `LLM_PROVIDER`, although the current submission primarily exercises the Anthropic-compatible path in tests.
