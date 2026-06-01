# The Ledger client extension

A complete guide to `ledgerExtension` — the Sui SDK client extension that adds a
`client.ledger` namespace for signing and executing transactions with a Ledger
hardware wallet.

- [Mental model](#mental-model)
- [Install](#install)
- [Register the extension](#register-the-extension)
- [The signing lifecycle](#the-signing-lifecycle)
- [API reference](#api-reference)
  - [`ledgerExtension(options)`](#ledgerextensionoptions)
  - [`client.ledger` methods](#clientledger-methods)
- [Recipes](#recipes)
- [Waiting for commit](#waiting-for-commit)
- [Error handling](#error-handling)
- [Transports](#transports)
- [Derivation paths & accounts](#derivation-paths--accounts)
- [Gotchas](#gotchas)
- [Type reference](#type-reference)

---

## Mental model

The extension wraps the official, transport-agnostic `@mysten/ledger-signer`
behind a single object hung off your Sui client:

```
SuiGrpcClient ──$extend(ledgerExtension({ transport }))──▶ client.ledger
                                                              │
                                                              ├─ connect()                  open + verify the device
                                                              ├─ getAddress() / discoverAccounts()   read public keys
                                                              ├─ getSigner()                a standalone Sui Signer
                                                              ├─ signTransaction()          build + sign (no broadcast)
                                                              ├─ signAndExecuteTransaction() build + sign + execute + wait
                                                              └─ disconnect()               close the transport
```

Two design points worth knowing up front:

- **You supply the transport.** The library never imports a USB/HID backend, so
  the same code runs in a CLI (`node-hid`), a browser (`WebHID`), or against an
  emulator (`speculos`). You pass an opened `@ledgerhq/hw-transport`.
- **It's a Sui `Signer` underneath.** `getSigner()` returns a real Sui `Signer`,
  so anything in the SDK that takes a `signer` works. The extension just adds the
  device lifecycle and the connect → prompt → sign → execute → wait orchestration
  on top.

---

## Install

```bash
bun add sui-ledger-signer @mysten/sui @ledgerhq/hw-transport
# + a transport backend for your environment:
bun add @ledgerhq/hw-transport-node-hid     # CLIs / Node / Bun
# or
bun add @ledgerhq/hw-transport-webhid       # browsers
```

`@mysten/sui` and `@ledgerhq/hw-transport` are **peer dependencies**.

---

## Register the extension

```ts
import TransportNodeHid from '@ledgerhq/hw-transport-node-hid';
import { SuiGrpcClient } from '@mysten/sui/grpc';
import { ledgerExtension } from 'sui-ledger-signer';

const client = new SuiGrpcClient({
  network: 'mainnet',
  baseUrl: 'https://fullnode.mainnet.sui.io:443',
}).$extend(
  ledgerExtension({
    transport: await TransportNodeHid.create(),
    // optional defaults:
    defaultDerivationPath: "m/44'/784'/0'/0'/0'",
    onApprove: ({ address }) => console.log(`Approve on your Ledger (${address})…`),
  }),
);

// `client` is your normal Sui client *plus* a `client.ledger` namespace.
```

`$extend` returns a new client typed with the added namespace — `client.ledger`
is fully typed. Everything else on the client (`client.core.getObject`, etc.) is
unchanged.

> The extension works with any client exposing the core API (`ClientWithCoreApi`),
> i.e. `SuiGrpcClient` and the other v2 clients.

---

## The signing lifecycle

A call to `signAndExecuteTransaction` runs these steps in order:

| # | Step | Device? | Network? | Notes |
|---|------|:------:|:-------:|-------|
| 1 | **connect** | yes (first call only) | no | Opens the transport, reads the app version to confirm the Sui app is open. Memoized. |
| 2 | **getSigner** | yes (first per path) | no | Reads the public key for the derivation path. Cached per path. |
| 3 | **build** | no | yes | Resolves gas/inputs and serializes the transaction (skipped if you pass raw `Uint8Array`). |
| 4 | **onApprove** | no | no | Your hook fires here — right before the device blocks. |
| 5 | **sign** | **yes (blocks)** | no | The device displays the tx and waits for you to approve/reject. The promise stays pending until you act. |
| 6 | **execute** | no | yes | Broadcasts the signed transaction. |
| 7 | **wait** | no | yes | Polls until the tx is committed/queryable (default on — see [Waiting for commit](#waiting-for-commit)). |

There is **no polling for the signature** — step 5 is a single blocking USB
round-trip, so you just `await` and it resolves when the user acts.

---

## API reference

### `ledgerExtension(options)`

Returns a registration object for `client.$extend(...)`.

```ts
function ledgerExtension(options: LedgerExtensionOptions): {
  name: 'ledger';
  register: (client: ClientWithCoreApi) => LedgerClientExtension;
};
```

**`LedgerExtensionOptions`**

| Option | Type | Default | Description |
|--------|------|---------|-------------|
| `transport` | `Transport` | — (required) | An opened `@ledgerhq/hw-transport`. |
| `defaultDerivationPath` | `string` | `m/44'/784'/0'/0'/0'` | Account used when a call omits `derivationPath`. |
| `scrambleKey` | `string` | `"Sui"` | Forwarded to the APDU client. Rarely needed. |
| `verifyApp` | `boolean` | `true` | Read the app version on first connect to confirm the Sui app is open. |
| `onApprove` | `(approval) => void` | — | Default hook fired before each signature. |
| `waitForTransaction` | `boolean` | `true` | Wait until the tx is committed/queryable after execute. |
| `waitTimeout` | `number` | SDK default (~60s) | Timeout (ms) for the wait step. |

### `client.ledger` methods

#### `connect()`

```ts
connect(): Promise<LedgerConnection>
```

Open (and memoize) the device connection, verifying the Sui app is open (unless
`verifyApp: false`). Called automatically by the other methods, but you can call
it explicitly to surface connection errors early. Returns a `LedgerConnection`
(`{ ledgerClient, transport, getVersion(), close() }`).

#### `getVersion()`

```ts
getVersion(): Promise<{ major: number; minor: number; patch: number }>
```

The installed Sui app version.

#### `getAddress(derivationPath?)`

```ts
getAddress(derivationPath?: string): Promise<string>
```

The Sui address for an account. Defaults to `defaultDerivationPath`.

#### `discoverAccounts(options?)`

```ts
discoverAccounts(options?: {
  startAccountIndex?: number; // default 0
  count?: number;             // default 5
}): Promise<DiscoveredAccount[]>
```

Reads a sequential range of accounts (`m/44'/784'/{i}'/0'/0'`) for an account
picker. Public-key reads only — **no on-device approval, no network**.
`DiscoveredAccount` is `{ derivationPath, address, publicKey: Ed25519PublicKey }`.

#### `getSigner(derivationPath?)`

```ts
getSigner(derivationPath?: string): Promise<LedgerSigner>
```

A standalone Sui `Signer` for the account, cached per path. Use it with any SDK
method that takes a `signer`, or to sign personal messages
(`signer.signPersonalMessage(bytes)`).

#### `signTransaction(options)`

```ts
signTransaction(options: {
  transaction: Transaction | Uint8Array;
  derivationPath?: string;
  onApprove?: (approval: LedgerApproval) => void;
}): Promise<SignatureWithBytes> // { bytes: string; signature: string }
```

Build (if a `Transaction`) and sign on the device, **without** broadcasting.
Useful for offline signing, multisig contributions, or inspecting the signature.

#### `signAndExecuteTransaction(options)`

```ts
signAndExecuteTransaction(options: {
  transaction: Transaction | Uint8Array;
  derivationPath?: string;
  onApprove?: (approval: LedgerApproval) => void;
  // execution passthrough:
  additionalSignatures?: string[];
  include?: { effects?: boolean; balanceChanges?: boolean; /* … */ };
  signal?: AbortSignal;
  // wait control:
  waitForTransaction?: boolean;
  waitTimeout?: number;
}): Promise<TransactionResult>
```

The full workflow: build → prompt → sign → execute → wait. The result is a
`TransactionResult`:

```ts
const result = await client.ledger.signAndExecuteTransaction({ transaction });
const tx = result.Transaction ?? result.FailedTransaction;
console.log(result.$kind, tx?.digest, tx?.status);
```

Pass `include` to get richer data back (the wait step preserves it):

```ts
const result = await client.ledger.signAndExecuteTransaction({
  transaction,
  include: { effects: true, balanceChanges: true },
});
console.log(result.Transaction?.balanceChanges);
```

#### `disconnect()`

```ts
disconnect(): Promise<void>
```

Close the transport and clear cached signers. Call it when you're done (e.g. in a
`finally`).

#### `defaultDerivationPath` (getter)

```ts
get defaultDerivationPath(): string
```

The effective default path.

---

## Recipes

### 1. Simplest execute

```ts
import { Transaction } from '@mysten/sui/transactions';

const address = await client.ledger.getAddress();

const tx = new Transaction();
const [coin] = tx.splitCoins(tx.gas, [1_000_000]); // 0.001 SUI
tx.transferObjects([coin], '0xRECIPIENT');

const result = await client.ledger.signAndExecuteTransaction({ transaction: tx });
console.log('Digest:', (result.Transaction ?? result.FailedTransaction)?.digest);
```

### 2. Let the user pick an account

```ts
const accounts = await client.ledger.discoverAccounts({ count: 10 });
accounts.forEach((a, i) => console.log(`${i}: ${a.derivationPath}  ${a.address}`));

const chosen = accounts[/* user's selection */ 0];

await client.ledger.signAndExecuteTransaction({
  transaction: tx,
  derivationPath: chosen.derivationPath,
});
```

### 3. Find the account that owns a specific object

```ts
import { normalizeSuiAddress } from '@mysten/sui/utils';

const { object } = await client.core.getObject({ objectId });
const owner = object.owner.$kind === 'AddressOwner' ? object.owner.AddressOwner : null;

const accounts = await client.ledger.discoverAccounts({ count: 20 });
const sender = accounts.find((a) => normalizeSuiAddress(a.address) === normalizeSuiAddress(owner!));
if (!sender) throw new Error('Object owner is not on this Ledger (within 20 accounts).');

await client.ledger.signAndExecuteTransaction({ transaction: tx, derivationPath: sender.derivationPath });
```

### 4. Sign without broadcasting (offline / multisig)

```ts
const { bytes, signature } = await client.ledger.signTransaction({ transaction: tx });
// `bytes` and `signature` are base64 strings you can store, transport, or
// combine into a multisig later.
```

### 5. Sign a personal message

```ts
const signer = await client.ledger.getSigner();
const message = new TextEncoder().encode('Sign in to Example @ 2026-06-01');
const { signature } = await signer.signPersonalMessage(message);
```

### 6. Reuse one connection for many transactions

The connection and per-account signer are cached, so a loop only touches the
device for each signature — not for reconnects:

```ts
await client.ledger.connect(); // optional: front-load the connect/app check
for (const tx of transactions) {
  await client.ledger.signAndExecuteTransaction({ transaction: tx });
}
await client.ledger.disconnect();
```

### 7. Cancel / time-box a flow

```ts
const controller = new AbortController();
setTimeout(() => controller.abort(), 30_000); // give up on the network steps after 30s

await client.ledger.signAndExecuteTransaction({
  transaction: tx,
  signal: controller.signal,
});
```

> `signal` covers the network steps (execute + wait). The on-device signature
> wait itself can't be aborted programmatically — the user must approve or reject
> on the device.

### 8. Rich prompts with `onApprove`

```ts
ledgerExtension({
  transport,
  onApprove: ({ address, derivationPath }) => {
    ui.show(`Confirm on your Ledger\nAccount ${derivationPath}\n${address}`);
  },
});
```

`onApprove` passed to a specific call overrides the extension-level hook for that
call.

---

## Waiting for commit

By default `signAndExecuteTransaction` does not resolve until the transaction is
committed and queryable (it runs the SDK's `waitForTransaction` after execute).
This prevents the classic race where a read immediately after a successful
execute returns "not found" because the fullnode/indexer hasn't caught up.

Because Ledger signing is manual, the extra poll is negligible relative to the
human approval step, so it's on by default.

```ts
// opt out for one call (returns as soon as the tx is accepted):
await client.ledger.signAndExecuteTransaction({ transaction, waitForTransaction: false });

// or globally:
ledgerExtension({ transport, waitForTransaction: false });

// tune the timeout (ms):
ledgerExtension({ transport, waitTimeout: 120_000 });
```

---

## Error handling

All device/transport failures are normalized to `LedgerSignerError` with a
machine-readable `code` (the original error is on `.cause`):

| `code` | Meaning / fix |
|--------|----------------|
| `DEVICE_NOT_CONNECTED` | No device found. Connect + unlock the Ledger. |
| `APP_NOT_OPEN` | The Sui app isn't open (or blind signing is off — see [Gotchas](#gotchas)). |
| `DEVICE_LOCKED` | Unlock the device (enter PIN). |
| `USER_REJECTED` | The user pressed "Reject" on the device. |
| `BLIND_SIGNING_DISABLED` | Enable "Blind signing" in the Sui app settings. |
| `UNKNOWN` | Anything else; check `error.cause`. |

```ts
import { isUserRejection, LedgerSignerError } from 'sui-ledger-signer';

try {
  await client.ledger.signAndExecuteTransaction({ transaction: tx });
} catch (error) {
  if (isUserRejection(error)) {
    ui.info('You rejected the transaction.');
  } else if (error instanceof LedgerSignerError) {
    ui.error(`${error.code}: ${error.message}`);
  } else {
    throw error;
  }
}
```

A failed `getSigner`/`connect` is **not** cached, so after the user fixes the
issue (unlocks, opens the app, enables blind signing) you can simply retry the
same call.

---

## Transports

You provide an opened `@ledgerhq/hw-transport`. Common choices:

**CLI / Node / Bun — USB HID**

```ts
import TransportNodeHid from '@ledgerhq/hw-transport-node-hid';
const transport = await TransportNodeHid.create();
```

**Browser — WebHID** (must be created from a user gesture, e.g. a click)

```ts
import TransportWebHID from '@ledgerhq/hw-transport-webhid';
button.onclick = async () => {
  const transport = await TransportWebHID.create();
  const client = base.$extend(ledgerExtension({ transport }));
  // …
};
```

**Emulator — Speculos** (for tests/CI)

```ts
import SpeculosTransport from '@ledgerhq/hw-transport-node-speculos-http';
const transport = await SpeculosTransport.open({ /* host/port */ });
```

The extension code is identical across all of these — only the transport import
changes.

---

## Derivation paths & accounts

Sui uses SLIP-44 coin type `784` with the layout `m/44'/784'/{account}'/0'/0'`.
Ledger Live and the Sui CLI vary the **account** index.

```ts
import { suiDerivationPath, DEFAULT_DERIVATION_PATH, isValidSuiDerivationPath } from 'sui-ledger-signer';

DEFAULT_DERIVATION_PATH;        // "m/44'/784'/0'/0'/0'"
suiDerivationPath(7);           // "m/44'/784'/7'/0'/0'"
isValidSuiDerivationPath("44'/784'/0'/0'/0'"); // true (leading m/ optional)
```

`discoverAccounts` is the easy way to map indices to addresses for a picker.

---

## Gotchas

- **Blind signing.** The Sui Ledger app requires "Blind signing" enabled for
  transactions it can't fully decode on-device. When it's off, signing is
  rejected (surfaced as `BLIND_SIGNING_DISABLED`, or `APP_NOT_OPEN` on older app
  versions). Enable it in the Sui app's settings on the device. Treat blind
  signing as a security tradeoff: verify the transaction on a trusted surface
  before approving (the example scripts print network/amount/recipient first).
- **One device, one connection.** The extension memoizes a single connection and
  caches one signer per derivation path. Create separate clients if you need to
  drive multiple devices.
- **Bun + `node-hid`.** The native HID addon is most reliable under Node. It does
  work under Bun on many setups (this repo's examples run under Bun), but if Bun
  can't open the device, run under Node or use WebHID in a browser.
- **Gas.** Executing needs SUI for gas on the sending account, even when moving
  another coin type (like USDC).
- **`include` for effects.** The bare result has `digest`/`status`; pass
  `include: { effects: true, balanceChanges: true }` to get more back.

---

## Type reference

Exported from `sui-ledger-signer`:

```ts
// extension
function ledgerExtension(options: LedgerExtensionOptions): { name: 'ledger'; register: … };
class LedgerClientExtension { /* methods documented above */ }
interface LedgerExtensionOptions { transport; defaultDerivationPath?; scrambleKey?; verifyApp?; onApprove?; waitForTransaction?; waitTimeout?; }
interface LedgerApproval { address: string; derivationPath: string; }
interface SignWithLedgerOptions { transaction; derivationPath?; onApprove?; }
type SignAndExecuteWithLedgerOptions = SignWithLedgerOptions & { additionalSignatures?; include?; signal?; waitForTransaction?; waitTimeout?; };

// connection / signer / discovery
function connectLedger(options: ConnectLedgerOptions): Promise<LedgerConnection>;
function getLedgerSigner(connection: LedgerConnection, options: { client; derivationPath? }): Promise<LedgerSigner>;
function discoverAccounts(connection: LedgerConnection, options?: DiscoverAccountsOptions): Promise<DiscoveredAccount[]>;
class LedgerSigner extends Signer { /* @mysten/ledger-signer */ }
interface DiscoveredAccount { derivationPath: string; address: string; publicKey: Ed25519PublicKey; }

// paths
const DEFAULT_DERIVATION_PATH: string;
const SUI_BIP44_COIN_TYPE: number;
function suiDerivationPath(accountIndex?, change?, addressIndex?): string;
function isValidSuiDerivationPath(path: string): boolean;
function assertValidSuiDerivationPath(path: string): void;

// errors
class LedgerSignerError extends Error { code: LedgerSignerErrorCode; cause?: unknown; }
type LedgerSignerErrorCode = 'DEVICE_NOT_CONNECTED' | 'APP_NOT_OPEN' | 'DEVICE_LOCKED' | 'USER_REJECTED' | 'BLIND_SIGNING_DISABLED' | 'UNKNOWN';
function isUserRejection(error: unknown): boolean;
function mapLedgerError(error: unknown): LedgerSignerError;
```

See also: [`examples/cli.ts`](../examples/cli.ts) and
[`scripts/transfer-coin.ts`](../scripts/transfer-coin.ts) for runnable end-to-end flows.
