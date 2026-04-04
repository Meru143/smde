# Top-Level Summary

This endpoint proves the basic upload-to-LLM path, but I would request changes before merging it. The main issues are not style problems; they are production risks around secrets handling, cost control, state management, timeout behavior, prompt quality, PII retention, logging, and unsafe response parsing. The good news is that the shape is salvageable because the request flow is already linear and easy to refactor into separate extraction, persistence, and error-handling concerns.

## Inline Comments

`src/routes/extract.ts:6`

Hardcoding the Anthropic API key in source is a blocking security issue. Even if the visible value is redacted here, this pattern guarantees that real credentials eventually end up in git history, local screenshots, or copied snippets. Please move the key to environment configuration and inject it from a typed config module so the runtime can swap providers without code changes.

`src/routes/extract.ts:22`

`claude-opus-4-6` is a poor default for this endpoint. Opus may give strong results, but it is the wrong tradeoff for a production extraction pipeline unless we have measured that Haiku-class or Flash-class models fail materially on our documents. Cost and latency matter here because extraction can happen in bursts and the async queue will amplify those economics quickly.

`src/routes/extract.ts:41`

`global.extractions` is the biggest architecture problem in the patch. This state disappears on restart, diverges across multiple instances, and grows unbounded in memory. The teaching point is that “it worked locally” state is often the fastest path to a demo and the fastest path to data loss in production. Once multiple processes or restarts enter the picture, global memory stops being storage and becomes a cache with no guarantees.

`src/routes/extract.ts:20`

There is no request timeout around the model call. If Anthropic stalls, this request can hang until the upstream socket gives up, which means callers do not get a deterministic failure and the server ties up resources waiting. Wrap the SDK call in an explicit timeout and convert that failure into a retryable job or a controlled API error.

`src/routes/extract.ts:34`

The extraction prompt is too broad: “Extract all information from this maritime document and return as JSON.” That gives the model no schema, no taxonomy, no role-detection guidance, and no instruction about confidence or compliance flags. For an extraction system, prompt precision is part of the interface contract, not just an implementation detail.

`src/routes/extract.ts:17`

Saving the uploaded file permanently to `./uploads` is a PII retention problem. These documents can contain passport numbers, birth dates, medical findings, and photographs. We should keep temp files only as long as processing requires, then delete them. If long-term storage is needed later, it needs an explicit data-retention design, not an incidental copy.

`src/routes/extract.ts:52`

`console.log('Error:', error)` is too weak for production diagnostics. It drops structure, makes correlation difficult, and risks inconsistent behavior between environments. Use structured logging and include stable metadata such as request id, file name, provider, and failure code.

`src/routes/extract.ts:31`

`JSON.parse(response.content[0].text)` assumes the model always returns clean JSON in the first text block. In practice, LLMs add preamble text, code fences, or malformed output. This needs a boundary-extraction step and a repair fallback, otherwise one formatting drift turns into a 500 for the caller.

## Teaching Moment

The `global.extractions` pattern is worth calling out because it is a common junior-engineer trap. In a single local process, it feels like a simple way to “store data for now,” but the semantics are completely different from real persistence. A restart wipes it. A second server instance gets a different copy. A traffic spike turns it into an unbounded memory sink. The practical lesson is this: if the user expects data to exist after the request ends, it belongs in a durable store or a deliberately designed cache with explicit invalidation rules, not on `global`.

## What You Got Right

The basic upload flow is understandable, and the base64 conversion step is the correct shape for a vision-capable model call. The handler also uses `async` and `await` cleanly, which will make the next refactor into provider and service layers much easier.
