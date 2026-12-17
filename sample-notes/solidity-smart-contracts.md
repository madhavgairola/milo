# Solidity & EVM Smart Contract Engineering

## 1. EVM Execution Model & Gas Economics
- The **Ethereum Virtual Machine (EVM)** is a deterministic, stack-based sandbox where every opcode consumes **Gas** to prevent infinite loops and Denial-of-Service attacks.
- **Storage vs. Memory vs. Calldata**:
  - `storage`: Persistent state written to the Merkle Patricia Trie on-chain (most expensive: `SSTORE` costs up to 20,000 gas).
  - `memory`: Temporary mutable byte array wiped after a function call.
  - `calldata`: Read-only, cheapest location for external function arguments—avoids copying arrays into memory.

## 2. Reentrancy & Checks-Effects-Interactions (CEI)
- **Reentrancy Attack**: Occurs when a contract sends ETH (via `.call{value: ...}("")`) *before* updating internal balances. A malicious recipient's `fallback()` / `receive()` function recursively re-enters `withdraw()` and drains the contract.
- **Defense 1 — CEI Pattern**: Always perform **Checks** (`require`), then **Effects** (update state balances to 0), and only last **Interactions** (external calls).
- **Defense 2 — ReentrancyGuard**: Use a mutex lock (`nonReentrant` modifier) to block nested calls across functions.

## 3. Proxy Upgradeability & Storage Collisions
- Smart contracts are immutable by default. **Proxy patterns (UUPS / Transparent Proxy)** separate state (Proxy) from logic (Implementation) using `delegatecall`.
- `delegatecall` executes the Implementation's code in the **Proxy's storage context**. If an upgraded implementation reorders or inserts state variables above existing ones, **storage slot collisions** corrupt critical state (like `owner` addresses).
- Always append new state variables at the end or use **ERC-7201 namespaced storage slots**.

## 4. Access Control & Events
- Never use `tx.origin` for authentication (vulnerable to phishing relay attacks); always verify `msg.sender` with OpenZeppelin `Ownable` or Role-Based Access Control (`AccessControl`).
- Emit `indexed` **Events** for off-chain indexers (The Graph) instead of storing historical logs in expensive on-chain arrays.
