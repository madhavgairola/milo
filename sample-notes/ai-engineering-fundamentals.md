# AI Engineering Fundamentals

## 1. Tokens, Context Windows & Embeddings
- Large Language Models operate on **subword tokens** (Byte-Pair Encoding / SentencePiece) rather than raw characters or full words. Rare words split into multiple tokens, increasing latency and cost.
- Every token ID is mapped into a dense **embedding vector** in high-dimensional space where cosine similarity captures semantic closeness.
- **Context Window** defines the maximum input + output token budget an LLM can attend to in a single forward pass. Filling a context window degrades recall in the middle ("Lost in the Middle" phenomenon) and increases time-to-first-token (TTFT).

## 2. Retrieval-Augmented Generation (RAG)
- Instead of retraining weights for new or private facts, **RAG** retrieves relevant document chunks at query time and injects them into the prompt context.
- **Chunking Strategy**: Fixed-size overlapping chunks (e.g., 512 tokens with 15% overlap) vs. semantic/heading-aware chunking. Chunks that are too small lose context; chunks that are too large dilute embedding precision.
- **Hybrid Search & Reranking**: Combining dense vector search (semantic meaning) with sparse BM25 keyword search (exact identifiers, error codes), followed by a cross-encoder reranker, dramatically improves top-k precision.

## 3. Decoding, Structured Outputs & Guardrails
- **Temperature (T)** rescales raw logits before softmax: `T -> 0` yields deterministic greedy decoding (ideal for JSON extraction and grading); higher `T` flattens probabilities for creative brainstorming.
- **Top-P (Nucleus Sampling)** dynamically restricts sampling to the smallest token set whose cumulative probability exceeds `p`.
- Production AI workflows enforce **strict JSON schemas** and validation retries so downstream UI state and scoring pipelines never break on conversational prose.

## 4. Evaluation & Reliability
- LLM systems fail silently unless measured across three axes: **Faithfulness** (does the answer stick to retrieved context without hallucinating?), **Answer Relevance**, and **Context Recall**.
- **LLM-as-a-Judge** paired with deterministic rubric checks catches regressions faster than manual spot checks.
