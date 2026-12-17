# Distributed Systems & Consensus Fundamentals

## 1. CAP Theorem & PACELC
- **CAP Theorem**: In the presence of a network **Partition (P)**, a distributed data store must choose between **Consistency (C)** (every read receives the most recent write or an error) and **Availability (A)** (every non-failing node returns a non-error response, possibly stale).
- **PACELC** extends CAP to normal operation: even when there is **Else (E)** no partition, systems still trade off **Latency (L)** vs. **Consistency (C)** (e.g., synchronous replication increases write latency).

## 2. Consensus & Raft Leader Election
- **Raft** achieves fault-tolerant consensus across replicated state machines by decomposing the problem into **Leader Election**, **Log Replication**, and **Safety**.
- Nodes operate in numbered **Terms**. If a Follower's randomized election timeout expires without receiving a Leader heartbeat, it becomes a Candidate, increments its term, and requests votes.
- **Quorum (`N/2 + 1`)** prevents **Split-Brain**: at most one leader can be elected per term, and a minority partition cannot commit writes.

## 3. Caching Strategies & Failure Modes
- **Cache-Aside (Lazy Loading)**: Application checks Redis first; on a miss, reads from the database and populates the cache with a TTL.
- **Cache Stampede (Thundering Herd)**: When a hot key expires simultaneously under heavy traffic, thousands of concurrent requests miss the cache and overwhelm the database. Mitigations include **request coalescing (singleflight locks)**, **probabilistic early expiration**, and **jittered TTLs**.
- **Write-Through vs. Write-Behind**: Write-through keeps cache and DB synchronous at higher write latency; write-behind batches DB writes asynchronously for throughput at the risk of data loss on crash.
