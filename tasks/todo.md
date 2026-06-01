# sui-ledger-signer — plan

## Goal
A TypeScript library that lets any TS CLI / tool sign Sui transactions with a Ledger:
prompt the user to approve on-device, wait for the signature, then execute.

## Key findings (research)
- Mysten ships an **official, transport-agnostic** Ledger signer: `@mysten/ledger-signer`
  (re-exported as `@mysten/signers/ledger`). `LedgerSigner extends Signer`, does the
  intent-message + blake2b + Ed25519 + serialized-signature work, supports personal messages.
  - `LedgerSigner.fromDerivationPath(path, ledgerClient, suiClient)`
    - `ledgerClient` = `new Sui(transport)` from `@mysten/ledgerjs-hw-app-sui` (any `@ledgerhq/hw-transport`)
    - `suiClient` = `ClientWithCoreApi`
- Low-level APDU bindings: `@mysten/ledgerjs-hw-app-sui` (`getPublicKey`, `signTransaction`, `getVersion`).
- The Rust `sui` CLI "external signers" (`sui external-keys …`, >=1.66.2) speak JSON-RPC 2.0 over
  stdin/stdout (rust-signers repo). Out of scope for v1 (TS tools use the Signer directly).
- SDK "extension pattern": `client.$extend(factory())` where factory = `{ name, register(client) }`.
  Right fit for the **execute workflow** (needs the client); the signer itself stays standalone.

## Decisions
- Wrap `@mysten/ledger-signer` (don't reimplement crypto).
- Transport-agnostic core (caller supplies an `@ledgerhq/hw-transport`).
- Ship: connect/discover helpers + standalone signer factory + `$extend` workflow + node-hid example.

## Tasks
- [ ] Install deps (peer: `@mysten/sui`; deps: `@mysten/ledger-signer`, `@mysten/ledgerjs-hw-app-sui`;
      example dev: `@ledgerhq/hw-transport`, `@ledgerhq/hw-transport-node-hid`)
- [ ] Verify installed types: `ClientWithCoreApi` core execute method, `SuiLedgerClient.signTransaction`,
      derivation-path format accepted by ledgerjs
- [ ] `src/paths.ts` — derivation-path helpers (`DEFAULT_DERIVATION_PATH`, `suiDerivationPath(account)`, normalize)
- [ ] `src/errors.ts` — typed errors (not connected, app not open, user rejected, locked)
- [ ] `src/connect.ts` — `connectLedger({ transport })`: wrap `Sui`, check app via `getVersion`, map errors
- [ ] `src/signer.ts` — re-export `LedgerSigner`; `getLedgerSigner(connection, { derivationPath, client })`
- [ ] `src/discover.ts` — `discoverAccounts(connection, { count })` → `{ derivationPath, address }[]`
- [ ] `src/extension.ts` — `ledgerExtension()` → `client.ledger.{connect,getSigner,getAddress,
      discoverAccounts,signTransaction,signAndExecuteTransaction}` with `onApprove` prompt hook
- [ ] `src/index.ts` — public re-exports
- [ ] `examples/cli.ts` — node-hid: connect → pick account → build tx → prompt → sign → execute
- [ ] Unit test for path helpers (`bun test`)
- [ ] `tsc --noEmit` clean; update README
- [ ] (deferred / optional follow-up) external-signer Bun binary for the Rust `sui` CLI

## Review
Built and shipped:
- `src/` — `paths`, `errors`, `connect`, `signer`, `discover`, `extension`, `index`.
- Wraps `@mysten/ledger-signer`; transport-agnostic (caller supplies `@ledgerhq/hw-transport`).
- `client.$extend(ledgerExtension({ transport }))` → `client.ledger.signAndExecuteTransaction(...)`.
- `examples/cli.ts`, `scripts/transfer-coin.ts`, `scripts/inspect-object.ts`, `scripts/inspect-tx.ts`.
- `bun test` (5 pass) + `tsc --noEmit` clean.

Verified live on **mainnet**: signed a 750.00 USDC transfer with a Ledger
(account `m/44'/784'/7'/0'/0'`, Sui app v0.2.0) and executed it.
Digest `Ap4MQA5ojxCXWyYv2wNCLkao4cFxVvrbyi7VWgb2e9mz`, status success.

Notes / follow-ups:
- The Sui Ledger app requires **Blind signing** enabled for these transfers; when
  disabled the app returns a CLA/INS-class status. Error messaging now mentions this.
- node-hid transport works under Bun on this machine.
- Deferred: TS port of the rust-signers stdio JSON-RPC protocol (to plug into the Rust `sui` CLI).
