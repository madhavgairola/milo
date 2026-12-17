# Transformers & Self-Attention Architecture

## 1. Why Self-Attention Replaced RNNs
- Recurrent Neural Networks (RNNs/LSTMs) process tokens sequentially in `O(n)` time steps, blocking GPU parallelization during training and suffering from vanishing gradients over long-range dependencies.
- **Self-Attention** connects every token directly to every other token in `O(1)` path length, allowing full sequence parallelization via matrix multiplications.

## 2. Scaled Dot-Product Attention (Q, K, V)
- Each token embedding is linearly projected into three vectors: **Query (Q)** (what I am looking for), **Key (K)** (what I offer), and **Value (V)** (the information I pass forward).
- Formula: `Attention(Q, K, V) = softmax((Q * K^T) / sqrt(d_k)) * V`.
- **Why divide by `sqrt(d_k)`?** As head dimension `d_k` grows, the variance of dot products `Q · K^T` grows proportionally to `d_k`. Large magnitudes push `softmax` into flat saturation regions where gradients approach zero, stalling training. Dividing by `sqrt(d_k)` restores unit variance.

## 3. Quadratic Scaling & KV Caching
- Computing the full attention matrix `Q * K^T` requires **`O(n^2)` time and memory** relative to sequence length `n`—the primary bottleneck limiting LLM context window lengths.
- During autoregressive inference, **KV Caching** stores previously computed Key and Value tensors so generating token `t` only computes `Q_t` against cached `K, V` rather than recomputing the entire prefix.

## 4. Multi-Head Attention, Positional Encoding & Masking
- **Multi-Head Attention** runs `h` independent projection heads in parallel so separate subspaces can simultaneously track syntax, coreference, and long-range semantics.
- Because self-attention is permutation-invariant, **Positional Encoding** (sinusoidal or Rotary Positional Embeddings / **RoPE**) injects relative and absolute token order.
- **Causal Masking**: Decoder-only models (GPT/Gemini) mask upper-triangular entries of `Q * K^T` with `-infinity` before softmax so token `t` cannot attend to future tokens `t+1`.
