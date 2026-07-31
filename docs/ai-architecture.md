# AI Architecture

**Status:** Authoritative · **Phase:** 1 (spec) → implemented in **Phase 8** · **Last reviewed:** 2026-07-31

**Premise: the model is a dependency, not the product.**

Providers ship new frontier models every few months, change pricing, deprecate
endpoints and have outages. The AI layer is designed so none of that reaches a
use case.

Prompt content and safety are in [`prompts.md`](./prompts.md).

---

## 1. Layering

```mermaid
graph TB
    UC[Use case<br/>e.g. GenerateContentBrief]
    ORCH[AI Orchestrator<br/>routing · budget · cache · fallback]
    PORT[AiProviderPort]
    ANTH[AnthropicAdapter]
    OAI[OpenAiAdapter]
    GEM[GeminiAdapter]

    UC -->|depends on| ORCH
    ORCH --> PORT
    ANTH -.->|implements| PORT
    OAI -.->|implements| PORT
    GEM -.->|implements| PORT
```

A use case says _"summarise this traffic drop"_ and never names a vendor, a model
or a token limit. The orchestrator owns those decisions, which is what makes a
provider swap a configuration change.

---

## 2. The port

```ts
export interface AiProviderPort {
  readonly provider: AiProvider;
  readonly capabilities: (model: string) => ModelCapabilities;

  readonly complete: (request: CompletionRequest) => Promise<Result<Completion, AiError>>;
  readonly stream: (request: CompletionRequest) => AsyncIterable<Result<CompletionChunk, AiError>>;
  readonly countTokens: (request: CompletionRequest) => Promise<number>;
}

export interface ModelCapabilities {
  readonly contextWindowTokens: number;
  readonly maxOutputTokens: number;
  readonly supportsToolUse: boolean;
  readonly supportsStructuredOutput: boolean;
  readonly supportsVision: boolean;
  readonly supportsPromptCaching: boolean;
  readonly costPerMillionInputTokens: number;
  readonly costPerMillionOutputTokens: number;
}
```

Capabilities are queried, never assumed. Sending a tool-use request to a model
that does not support it should be impossible at the point of routing, not a
runtime error from the vendor.

### Normalised request

```ts
export interface CompletionRequest {
  readonly task: AiTask; // what this is for — drives routing
  readonly system: string; // rendered from a versioned template
  readonly messages: readonly AiMessage[];
  readonly maxOutputTokens: number;
  readonly temperature: number;
  readonly outputSchema?: JsonSchema; // structured output
  readonly tools?: readonly ToolDefinition[];
  readonly tenantId: OrganisationId; // for budget accounting
  readonly requestId: string; // for correlation
}
```

`tenantId` and `requestId` are mandatory. Without them, per-tenant cost control
and cross-service tracing are impossible after the fact.

---

## 3. Provider comparison

Model names and prices change; **the table records the decision criteria, and the
implementation reads live values from configuration.**

|                   | Anthropic Claude                                                                                      | OpenAI                                           | Google Gemini                                           |
| ----------------- | ----------------------------------------------------------------------------------------------------- | ------------------------------------------------ | ------------------------------------------------------- |
| Identifier        | `anthropic`                                                                                           | `openai`                                         | `gemini`                                                |
| Default role      | **Primary** — long-context reasoning, content analysis, tool use                                      | Secondary — structured extraction, embeddings    | Cost-efficient bulk work, very long context, multimodal |
| Strengths for us  | Strong instruction-following on long documents; prompt caching suits our large, stable system prompts | Mature structured-output and embedding ecosystem | Large context at low cost; useful for whole-site passes |
| Prompt caching    | Yes                                                                                                   | Yes                                              | Yes                                                     |
| Structured output | Yes                                                                                                   | Yes                                              | Yes                                                     |
| Tool use          | Yes                                                                                                   | Yes                                              | Yes                                                     |

**Why Claude is the default:** our dominant workload is reasoning over long,
messy documents — crawled HTML, months of Search Console rows, competitor
content — with a large, stable system prompt that caches well. That is
specifically where it performs best on our evaluations. `AI_DEFAULT_PROVIDER`
makes this configurable rather than hard-coded.

---

## 4. Task-based routing

Routing is by **task**, not by caller preference. A caller asking for a specific
model is a design smell.

```ts
export type AiTask =
  | 'content-brief'
  | 'page-optimisation'
  | 'traffic-anomaly-explanation'
  | 'keyword-clustering'
  | 'executive-summary'
  | 'technical-issue-triage'
  | 'commit-message-generation';
```

```ts
interface TaskRoutingPolicy {
  readonly requiredCapabilities: Partial<ModelCapabilities>;
  readonly preference: readonly { provider: AiProvider; model: string }[];
  readonly maxCostPerCall: number;
  readonly cacheTtlSeconds: number | null;
}
```

The orchestrator picks the first preference that: supports the required
capabilities, is configured, is inside budget, and is not circuit-broken.

```mermaid
flowchart TD
    A[Request with task] --> B{Cached?}
    B -->|hit| Z[Return cached]
    B -->|miss| C{Tenant budget OK?}
    C -->|no| Y[BudgetExceededError]
    C -->|yes| D[Select provider by policy]
    D --> E{Capabilities met?}
    E -->|no| D2[Next preference]
    E -->|yes| F[Invoke]
    F --> G{Success?}
    G -->|yes| H[Record tokens + cost] --> I[Cache] --> Z
    G -->|retryable| J{Preferences left?}
    J -->|yes| D2
    J -->|no| K[AiUnavailableError]
    G -->|fatal| K
```

---

## 5. Cost control

LLM spend is the one operational cost that can run away in minutes. It is
therefore a first-class architectural concern, not an afterthought.

| Control             | Mechanism                                                                                |
| ------------------- | ---------------------------------------------------------------------------------------- |
| Pre-flight estimate | `countTokens` before sending; reject if the estimate exceeds the task's `maxCostPerCall` |
| Per-tenant budget   | Monthly token and currency cap. **Hard stop**, not a warning                             |
| Per-task cap        | Prevents one runaway prompt consuming a tenant's month                                   |
| Accounting          | Every call records input tokens, output tokens, cached tokens, model and computed cost   |
| Attribution         | Per tenant, per task, per model — so "which feature costs the most?" is answerable       |
| Alerting            | 80% of budget warns, 100% blocks                                                         |
| Cache               | Response cache keyed on prompt + model + inputs                                          |
| Prompt caching      | Large stable system prompts marked cacheable — a substantial saving on our workload      |

```ts
// Deny before spending, never after. A post-hoc check has already cost the money.
const estimate = await provider.countTokens(request);
const projected = estimateCost(estimate, request.maxOutputTokens, model);
if (!(await budget.canSpend(request.tenantId, projected))) {
  return { ok: false, error: new BudgetExceededError(request.tenantId, projected) };
}
```

Denial of wallet is a real attack: an endpoint that invokes a model on untrusted
input, without a cap, is a way to bill us arbitrarily.

---

## 6. Streaming

Analyses take 10–60 seconds. Streaming is a correctness requirement for the UX,
not a nicety — a 45-second spinner reads as a broken product.

| Concern         | Decision                                                                                          |
| --------------- | ------------------------------------------------------------------------------------------------- |
| Transport       | Server-Sent Events (or the Next streaming response). Not WebSockets — the flow is one-directional |
| Cancellation    | Client disconnect aborts the upstream call. **Otherwise we pay for tokens nobody reads**          |
| Partial failure | A mid-stream error is delivered as a terminal error event, not a silent truncation                |
| Persistence     | The full response is stored after completion; a reload must not re-invoke the model               |
| Rendering       | Progressive markdown; never `dangerouslySetInnerHTML` on model output                             |

Model output is **untrusted content** for rendering purposes. It can contain
anything, including an injection attempt originating from a crawled page.

---

## 7. Structured output

Free-text parsing is the single largest source of AI-feature flakiness.

```ts
const result = await ai.complete({
  task: 'keyword-clustering',
  outputSchema: keywordClusterSchema, // JSON Schema
  // …
});
```

| Rule                                                    | Reason                                            |
| ------------------------------------------------------- | ------------------------------------------------- |
| Use native structured output where available            | Constrained decoding beats "please reply in JSON" |
| **Always validate the result** against the schema       | Native support is not a guarantee                 |
| Bounded repair: max 2 re-asks with the validation error | Then fail. Unbounded repair loops burn budget     |
| Never `eval` or trust output shape                      | It is untrusted input                             |
| Schema is versioned with the prompt                     | Changing either changes the contract              |

---

## 8. Tool use and agents

Phase 17 introduces multi-step agent workflows. The guardrails are decided now,
because retrofitting them is how automation causes an incident.

| Guardrail                                  | Rule                                                                           |
| ------------------------------------------ | ------------------------------------------------------------------------------ |
| Tools are explicitly allow-listed per task | A model never has access to the full API                                       |
| **Read and write tools are separated**     | Analysis tasks get read-only tools                                             |
| **Every write requires human approval**    | The model proposes; a person approves. The model cannot approve its own action |
| Blast radius caps                          | Max items per run (e.g. 20 pages), enforced by the orchestrator                |
| Dry-run mode                               | Must accurately show what _would_ happen                                       |
| Full audit trail                           | Every tool call recorded: inputs, outputs, who approved                        |
| Kill switch                                | Stops all agent execution immediately                                          |
| Step limit                                 | Prevents infinite reasoning loops                                              |

This is architecture decision **A12** ([`architecture.md`](./architecture.md#9-architectural-decisions))
applied to the AI layer: the platform writes to customer systems, so no write is
autonomous.

---

## 9. Grounding and retrieval

Our advantage is the customer's own data. Hallucination is the corresponding risk.

| Principle                                 | Implementation                                                                 |
| ----------------------------------------- | ------------------------------------------------------------------------------ |
| Ground every claim                        | Analyses cite the underlying metric or page they used                          |
| Retrieve, then reason                     | Pull the relevant rows and pass them in; never ask the model to recall figures |
| **Never ask a model to compute a metric** | Compute in SQL, pass the result. Models are for interpretation, not arithmetic |
| Traceability                              | A recommendation links to the data that produced it                            |
| Embeddings (Phase 15)                     | Content similarity, cannibalisation detection, gap analysis                    |

"Never ask a model to do arithmetic" is the rule that most improves output
reliability in an analytics product.

---

## 10. Failure and degradation

| Failure                       | Behaviour                                                         |
| ----------------------------- | ----------------------------------------------------------------- |
| Provider 429                  | Retry with backoff, honouring `Retry-After`; then fail over       |
| Provider 5xx / timeout        | Fail over to the next preference                                  |
| All providers unavailable     | `AiUnavailableError`; the feature degrades, the platform does not |
| Budget exhausted              | `BudgetExceededError` with a clear message and the reset date     |
| Schema validation fails twice | Fail the task; log the raw output for diagnosis                   |
| Content filter refusal        | Surface honestly; do not silently retry with a weakened prompt    |

AI features are **additive**. A model outage must never break navigation,
reporting or connector syncs.

---

## 11. Evaluation

A prompt change is a code change without a compiler, so it needs a test suite.

| Element             | Detail                                                                              |
| ------------------- | ----------------------------------------------------------------------------------- |
| Golden set          | Curated inputs with expected properties per task                                    |
| Assertions          | Schema validity, required citations, no hallucinated URLs, latency and cost budgets |
| Judge               | LLM-as-judge for subjective quality, with a fixed rubric and a fixed judge model    |
| Gate                | Prompt or model changes run the eval suite in CI                                    |
| Regression tracking | Scores stored over time; a drop blocks the change                                   |
| Drift monitoring    | Re-run periodically against unchanged prompts — the _model_ can change beneath you  |

That last row is specific to this class of dependency: a provider silently
updating a model version can regress quality with no change on our side.

---

## 12. Decisions and trade-offs

| Decision                         | Alternative rejected         | Why                                                                                  |
| -------------------------------- | ---------------------------- | ------------------------------------------------------------------------------------ |
| Provider behind a port           | Direct SDK calls in features | Vendors change quarterly; a swap must not touch use cases                            |
| Task-based routing               | Caller picks the model       | Callers would hard-code models and drift; task intent is stable                      |
| Claude as default                | Single-provider commitment   | Best fit for long-context reasoning today, with a configured fallback for resilience |
| Hard per-tenant budgets          | Soft warnings                | Denial of wallet is a real attack and a real accident                                |
| Structured output + validation   | Free-text parsing            | Parsing prose is the top source of flakiness                                         |
| Human approval on all writes     | Autonomous agents            | We modify live customer systems                                                      |
| Cache responses                  | Always fresh                 | Identical questions are common; caching is the cheapest win                          |
| Never compute metrics in a model | Let the model do arithmetic  | Models are unreliable at arithmetic and the errors are plausible                     |
| Eval suite gates prompt changes  | Manual review                | Prompt quality is not eyeball-verifiable at scale                                    |

---

## 13. Configuration

Already shaped in `@lookup-ai/config`:

```ts
export interface AiConfig {
  readonly defaultProvider: AiProvider;
  /** Partial by design: the platform must run with only one provider configured. */
  readonly providers: Partial<Record<AiProvider, AiProviderConfig>>;
}
```

Deployments differ — some customers will mandate a single provider for data
residency or procurement reasons. Requiring all three would make the platform
un-deployable for them.
