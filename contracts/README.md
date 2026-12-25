# Orbit402 Soroban Smart Contract (`orbit402_escrow`)

`orbit402_escrow` is a production-grade Rust `soroban-sdk` (`30.1.0`) smart contract deployed live on **Stellar Testnet** (Protocol 30) powering on-chain x402 payment settlement, cryptographic replay protection, and autonomous AI agent micro-budget escrow for **Orbit402**.

## Live Stellar Testnet Deployment

| Field | Value |
| --- | --- |
| **Network** | Stellar Testnet (`stellar:testnet` / `Test SDF Network ; September 2015`) |
| **Contract ID** | [`CAJCLYT3BJ5JKZOKJBREAU4FNM7KJ4R7VXO2HYA6IOLHPUYSKOKJMWTE`](https://stellar.expert/explorer/testnet/contract/CAJCLYT3BJ5JKZOKJBREAU4FNM7KJ4R7VXO2HYA6IOLHPUYSKOKJMWTE) |
| **Stellar Lab Explorer** | [Inspect on Stellar Lab](https://lab.stellar.org/r/testnet/contract/CAJCLYT3BJ5JKZOKJBREAU4FNM7KJ4R7VXO2HYA6IOLHPUYSKOKJMWTE) |
| **WASM Hash (SHA-256)** | `1d692c02ba571d7a3df2e1142391b90eef753696ef63f1468aabce6795363b4d` (`12,467` bytes optimized) |
| **Settlement Token (Native XLM SAC)** | [`CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC`](https://stellar.expert/explorer/testnet/contract/CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC) |
| **Orbit402 Merchant Treasury** | [`GCBV7BJ5IP73OKKECKAIGXORS4QYCJJGHF5Z5SR3OVY2MWC3JIHNMQ63`](https://stellar.expert/explorer/testnet/account/GCBV7BJ5IP73OKKECKAIGXORS4QYCJJGHF5Z5SR3OVY2MWC3JIHNMQ63) |
| **Deployer Public Key (Testnet)** | `GA273OGGRFAO2VK3SQ37MN3H7H4KWC6FXTG5JBIJQSSAMWUPREN57CO4` |
| **Verification Agent Public Key** | `GCKJYHJWSXGUZRWVW4RI3ALNVCAYAS74G4QPWHSUS24M6SQNLBUIS2T3` |

All machine-readable deployment metadata is stored in [`DEPLOYED_TESTNET.json`](./DEPLOYED_TESTNET.json). **Zero Stellar secret keys (`S...`) are stored anywhere in this repository.**

> **v2.0.1 Source Hardening Note**: Following code review, [`orbit402_escrow/src/lib.rs`](./orbit402_escrow/src/lib.rs) was hardened to (1) refactor `pay_for_tool` to strict Checks-Effects-Interactions (persisting `Receipt`, updating `Stats`, and extending TTL *before* `token_client.transfer`, matching `spend_budget`), and (2) extend `Receipt` persistent TTL from ~29 days (`500_000` ledgers) to the Stellar Testnet Protocol 30 maximum archival window (~180 days / `3_110_400` ledgers, `RECEIPT_TTL_THRESHOLD = 1_555_200`). The live Testnet Contract ID `CAJCLYT3BJ5JKZOKJBREAU4FNM7KJ4R7VXO2HYA6IOLHPUYSKOKJMWTE` is intentionally kept unchanged so existing Stellar.Expert links, on-chain receipts, and hackathon references remain stable; the v2.0.1 source is verified by `cargo clippy --all-targets -- -D warnings` and `cargo test`.

## Verified On-Chain Testnet Transactions

| Step | Action | Ledger | Transaction Hash | Result |
| --- | --- | ---: | --- | --- |
| 1 | Upload optimized WASM | `6432177` | [`fb25c5d1...4f252b01`](https://stellar.expert/explorer/testnet/tx/fb25c5d147edd074ba60466745ea1ecc98eef504ecd87f7933dd22574f252b01) | Success |
| 2 | Deploy `orbit402_escrow` instance | `6432179` | [`8ff686f0...5df61895`](https://stellar.expert/explorer/testnet/tx/8ff686f0e24964f0863a92a24c26fde755c7e7e129295493594ffe4e5df61895) | Success |
| 3 | `initialize(admin, xlm_sac, treasury)` | `6432181` | [`11f3a28e...3299b6b4`](https://stellar.expert/explorer/testnet/tx/11f3a28ef2b4835e426a561a2758d0f1c9e00a28cd7cd299ae6519dd3299b6b4) | Success (`InitializedEvent`) |
| 4 | `pay_for_tool` (`dex_route_optimizer`, `0.05 XLM`) | `6432183` | [`9a468a01...6dfb171f`](https://stellar.expert/explorer/testnet/tx/9a468a017153090e78c43e8ec51dacc443faf26a76e856880217610f6dfb171f) | Success (`ToolPaidEvent`) |
| 5 | `deposit_budget` (`0.20 XLM` agent escrow) | `6432185` | [`0d9ee72e...fbff06b5`](https://stellar.expert/explorer/testnet/tx/0d9ee72ecac5cd08335bc0b8742b039682d07b4400b77626d642b001fbff06b5) | Success (`BudgetDepositedEvent`) |
| 6 | `spend_budget` (`account_soroban_inspector`, `0.03 XLM`) | `6432186` | [`436c1bb1...3d323321`](https://stellar.expert/explorer/testnet/tx/436c1bb1a2a52c55bb570fb5da21d266ecc3d366bda1032d5d9054253d323321) | Success (`BudgetSpentEvent`) |
| 7 | `withdraw_budget` (`0.02 XLM`, leaves `0.15 XLM` escrow) | `6432187` | [`929cd549...529eb45f`](https://stellar.expert/explorer/testnet/tx/929cd5498db3b93c2eaccfcb10835efc55c123e1aec404c562519e7d529eb45f) | Success (`BudgetWithdrawnEvent`) |
| 8 | Duplicate `challenge_hash` replay probe | — | Simulation rejected deterministically | `Error(Contract, #4)` (`DuplicateChallenge`) |
| 9 | Duplicate `initialize` probe | — | Simulation rejected deterministically | `Error(Contract, #1)` (`AlreadyInitialized`) |

## Contract ABI & Architecture

### Methods

- `initialize(admin: Address, token: Address, treasury: Address) -> Result<(), Orbit402Error>`
  Requires `admin.require_auth()`. Binds the contract once to the SEP-41 settlement token (native XLM SAC) and Orbit402 merchant treasury. Reverts with `AlreadyInitialized (#1)` if invoked again.
- `pay_for_tool(payer: Address, tool_id: Symbol, challenge_hash: BytesN<32>, amount: i128) -> Result<Receipt, Orbit402Error>`
  Requires `payer.require_auth()`, enforces `amount > 0` and on-chain cryptographic replay protection on `challenge_hash`, atomically transfers `amount` from `payer` to `treasury`, persists an immutable `Receipt` (with persistent TTL extension), increments `Stats`, and emits `ToolPaidEvent`.
- `deposit_budget(agent: Address, amount: i128) -> Result<i128, Orbit402Error>`
  Requires `agent.require_auth()`, transfers `amount` of SEP-41 token into contract escrow, credits persistent `Budget(agent)` storage, and returns the updated balance.
- `spend_budget(agent: Address, tool_id: Symbol, challenge_hash: BytesN<32>, amount: i128) -> Result<Receipt, Orbit402Error>`
  Requires `agent.require_auth()`, verifies `amount > 0`, replay protection on `challenge_hash`, and `budget >= amount`, deducts from escrow, atomically settles to `treasury`, records an immutable `Receipt`, increments `Stats`, and emits `BudgetSpentEvent`.
- `withdraw_budget(agent: Address, amount: i128) -> Result<i128, Orbit402Error>`
  Requires `agent.require_auth()`, deducts `amount` from `Budget(agent)` (removing storage key when drained to `0`), transfers `amount` back from contract escrow to `agent`, and returns remaining balance.
- `get_budget(agent: Address) -> i128` — Read-only escrowed balance query.
- `get_receipt(challenge_hash: BytesN<32>) -> Option<Receipt>` — Read-only immutable receipt lookup.
- `get_stats() -> Stats` — Read-only cumulative `{ total_calls, total_volume }` query.
- `get_config() -> Result<Config, Orbit402Error>` — Read-only `{ admin, token, treasury }` config query.

### Data Types & Errors

- `Receipt { payer: Address, tool_id: Symbol, amount: i128, ledger: u32, timestamp: u64 }`
- `Stats { total_calls: u64, total_volume: i128 }`
- `Config { admin: Address, token: Address, treasury: Address }`
- `Orbit402Error`:
  - `#1 AlreadyInitialized`
  - `#2 NotInitialized`
  - `#3 InvalidAmount`
  - `#4 DuplicateChallenge`
  - `#5 InsufficientBudget`
  - `#6 ArithmeticOverflow`

### Structured Contract Events

All events use `#[contractevent]` map payloads with top-level namespace topic `"orbit402"`:
- `("orbit402", "init")` → `InitializedEvent { admin, token, treasury }`
- `("orbit402", "pay", payer, tool_id)` → `ToolPaidEvent { challenge_hash, amount, ledger, timestamp }`
- `("orbit402", "deposit", agent)` → `BudgetDepositedEvent { amount, new_balance }`
- `("orbit402", "withdraw", agent)` → `BudgetWithdrawnEvent { amount, new_balance }`
- `("orbit402", "spend", agent, tool_id)` → `BudgetSpentEvent { challenge_hash, amount, remaining_budget, ledger, timestamp }`

## Build, Test & Verify Locally

### Prerequisites

- Rust toolchain (`rustup target add wasm32v1-none`)
- Stellar CLI (`stellar-cli` v30+)

### Run Full Unit Test Suite (15 Tests) & Clippy

```bash
cd contracts
cargo clippy --all-targets -- -D warnings
cargo test
```

### Build Optimized Soroban WASM

```bash
cd contracts
stellar contract build --package orbit402_escrow --optimize
```

The optimized WASM compiles to `target/wasm32v1-none/release/orbit402_escrow.wasm` (`12,467` bytes, SHA-256 `1d692c02ba571d7a3df2e1142391b90eef753696ef63f1468aabce6795363b4d`).

### Query Live Testnet State (Read-Only, Zero Keys Needed)

```bash
# Global cumulative settlement stats
stellar contract invoke \
  --id CAJCLYT3BJ5JKZOKJBREAU4FNM7KJ4R7VXO2HYA6IOLHPUYSKOKJMWTE \
  --source-account GCBV7BJ5IP73OKKECKAIGXORS4QYCJJGHF5Z5SR3OVY2MWC3JIHNMQ63 \
  --network testnet --send=no -- get_stats

# Verify live settled x402 receipt for dex_route_optimizer
stellar contract invoke \
  --id CAJCLYT3BJ5JKZOKJBREAU4FNM7KJ4R7VXO2HYA6IOLHPUYSKOKJMWTE \
  --source-account GCBV7BJ5IP73OKKECKAIGXORS4QYCJJGHF5Z5SR3OVY2MWC3JIHNMQ63 \
  --network testnet --send=no -- \
  get_receipt --challenge_hash fd34d87f01401a97ecd9cfc4be8ef9314a65d56d925334b08b42d00be1576265

# Query live AI agent escrowed micro-budget balance
stellar contract invoke \
  --id CAJCLYT3BJ5JKZOKJBREAU4FNM7KJ4R7VXO2HYA6IOLHPUYSKOKJMWTE \
  --source-account GCBV7BJ5IP73OKKECKAIGXORS4QYCJJGHF5Z5SR3OVY2MWC3JIHNMQ63 \
  --network testnet --send=no -- \
  get_budget --agent GCKJYHJWSXGUZRWVW4RI3ALNVCAYAS74G4QPWHSUS24M6SQNLBUIS2T3
```
