# ADR

## Question 1: Sync vs Async

The production default should be async. The sync path is useful for demos, small files, and internal tooling, but it couples user-facing latency directly to LLM latency, JSON repair retries, database persistence, and any provider variance. That is acceptable when a client is prepared to wait a few seconds and the file is small, but it degrades quickly once multiple users upload concurrently. Async gives the system a stable admission path, keeps the API responsive under load, and gives the service a single place to recover from timeouts or parse failures through the job state machine.

I would force async for any file larger than roughly 3 MB, and I would also force async once the queue already contains more than a few pending jobs or the observed p95 extraction latency rises above the timeout budget margin. The exact thresholds should be tuned with production metrics, but the decision rule is simple: if the service cannot return comfortably within one request cycle without turning the API into a long-poll bottleneck, it should enqueue.

## Question 2: Queue Choice

I used a SQLite-backed polling table plus an in-process worker. That choice fits the assignment constraints because it keeps the system single-binary, restart-safe enough for development, and easy to explain. The worker claims a job atomically with `UPDATE ... RETURNING`, writes state transitions into the `jobs` table, and recovers `PROCESSING` jobs back to `QUEUED` during startup migrations. That is enough to demonstrate the lifecycle and failure modes without introducing Redis or a second service.

If this service needed to handle 500 concurrent extractions per minute, I would migrate to a dedicated durable queue such as `pg-boss` on PostgreSQL or BullMQ on Redis. At that point I would want backpressure controls, per-job retry policy, dead-letter handling, better concurrency tuning, and stronger visibility into stuck jobs. The current approach fails in a few predictable ways: worker throughput is bound to one process unless we run multiple instances carefully, long-running jobs still compete with the web process for CPU and memory, and SQLite is a poor fit for high write concurrency compared with a queue built for that workload.

## Question 3: LLM Provider Abstraction

I built a provider interface. The interface is intentionally small: `extractDocument`, `validateDocuments`, and `isHealthy`. That keeps the application layer focused on document workflows instead of vendor SDK shapes. The concrete providers translate the same request contract into Anthropic, Gemini, Groq, or Mistral calls, so switching vendors is an environment change instead of a route-handler rewrite.

The tradeoff is a slightly higher upfront cost in types and adapters, but it pays for itself quickly. Extraction and validation share the same failure handling, timeout policy, and JSON repair flow regardless of provider. That also makes testing easier because the app and worker accept an `LLMProvider` instance directly, which let me run integration tests with a fixture-backed mock instead of a real API.

I also persisted a `promptVersion` alongside each extraction. That matters for three operational reasons: it explains why two runs of the same document may differ after prompt changes, it makes bulk re-extraction possible when the prompt improves, and it gives the team a clean dimension for A/B testing prompt quality without guessing which instructions produced a given result.

## Question 4: Schema Design

The JSON/TEXT columns for dynamic extraction payloads are acceptable for v1, but they carry obvious risks at scale. They make the ingestion path fast because the service can store heterogeneous documents without re-migrating the schema for every field variant, but they push query complexity into application code and make operational analytics weaker. “Find all sessions where any document has an expired COC” is still possible because I materialized `document_type`, `is_expired`, and `days_until_expiry` as first-class columns, but a broader search like “find every document where any extracted field mentions radar” becomes awkward and slow if everything lives inside opaque JSON text.

If this system needed real search and operational reporting, I would keep JSON for the raw flexible payload but normalize the queryable parts. The first step would be a child table for extracted fields with columns like `extraction_id`, `field_key`, `field_label`, `field_value`, `status`, and `importance`, indexed for both lookup and text search. I would also keep the materialized top-level columns that already matter operationally: document type, role, holder identifiers, expiry status, and confidence. That hybrid approach avoids turning JSON into a dumping ground while still letting the LLM schema evolve.

## Question 5: What I Skipped

I deliberately skipped authentication and authorization. The assignment focuses on pipeline reliability and backend judgment, so I left the API open instead of half-implementing a token scheme with weak threat modeling.

I also skipped production deployment concerns such as container orchestration, secrets management, metrics dashboards, and distributed tracing. Those matter in a real rollout, but they do not change the core extraction architecture and would have diluted the time available for the LLM, queue, and validation behavior.

I also skipped provider benchmarking across multiple vendors. The abstraction is in place, but collecting meaningful accuracy, latency, and cost data would require time with real documents and live quotas that was better spent making the single-provider path reliable first.
