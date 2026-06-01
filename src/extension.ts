import type { ClientWithCoreApi, CoreClient } from '@mysten/sui/client';
import type { SignatureWithBytes } from '@mysten/sui/cryptography';
import type { Transaction } from '@mysten/sui/transactions';
import type Transport from '@ledgerhq/hw-transport';
import { LedgerSigner } from '@mysten/ledger-signer';

import { connectLedger, type LedgerConnection } from './connect';
import { discoverAccounts, type DiscoverAccountsOptions, type DiscoveredAccount } from './discover';
import { mapLedgerError } from './errors';
import { assertValidSuiDerivationPath, DEFAULT_DERIVATION_PATH } from './paths';

/** Context passed to the `onApprove` hook right before the device blocks for approval. */
export interface LedgerApproval {
	address: string;
	derivationPath: string;
}

type ApproveHook = (approval: LedgerApproval) => void;

// The execute options the underlying client accepts, minus the parts we own
// (`transaction` and `signer` are supplied for you). `signAndExecuteTransaction`
// lives on `client.core` (a CoreClient), not the top-level client.
type ClientExecuteOptions = Parameters<CoreClient['signAndExecuteTransaction']>[0];
type LedgerExecutePassthrough = Omit<ClientExecuteOptions, 'transaction' | 'signer'>;
type ExecuteResult = Awaited<ReturnType<CoreClient['signAndExecuteTransaction']>>;
type WaitOptions = Parameters<CoreClient['waitForTransaction']>[0];

export interface LedgerExtensionOptions {
	/**
	 * An opened `@ledgerhq/hw-transport`. Supplied by you so the extension is
	 * transport-agnostic (node-hid for CLIs, WebHID for browsers, …).
	 */
	transport: Transport;
	/** Account used when a call omits `derivationPath` (default {@link DEFAULT_DERIVATION_PATH}). */
	defaultDerivationPath?: string;
	/** Forwarded to the APDU client (default `"Sui"`). */
	scrambleKey?: string;
	/** Verify the Sui app is open on first connect (default true). */
	verifyApp?: boolean;
	/** Default approval hook, fired before each signature so you can prompt the user. */
	onApprove?: ApproveHook;
	/**
	 * After executing, wait until the transaction is committed and queryable
	 * before resolving (default true). Ledger signing is manual, so the wait adds
	 * negligible overhead and avoids "not found" read races right after execute.
	 */
	waitForTransaction?: boolean;
	/** Timeout (ms) for the wait step (default is the SDK's own, ~60s). */
	waitTimeout?: number;
}

export interface SignWithLedgerOptions {
	transaction: Transaction | Uint8Array;
	/** Overrides the extension's `defaultDerivationPath`. */
	derivationPath?: string;
	/** Overrides the extension's `onApprove` for this call. */
	onApprove?: ApproveHook;
}

export type SignAndExecuteWithLedgerOptions = SignWithLedgerOptions &
	LedgerExecutePassthrough & {
		/** Override the extension's `waitForTransaction` for this call. */
		waitForTransaction?: boolean;
		/** Override the extension's `waitTimeout` for this call. */
		waitTimeout?: number;
	};

/**
 * The `client.ledger` namespace added by {@link ledgerExtension}. Manages a single
 * device connection, caches signers per derivation path, and exposes the
 * connect → prompt → sign → execute workflow.
 */
export class LedgerClientExtension {
	#client: ClientWithCoreApi;
	#options: LedgerExtensionOptions;
	#connection: LedgerConnection | null = null;
	#signers = new Map<string, Promise<LedgerSigner>>();

	constructor(client: ClientWithCoreApi, options: LedgerExtensionOptions) {
		this.#client = client;
		this.#options = options;
	}

	get defaultDerivationPath(): string {
		return this.#options.defaultDerivationPath ?? DEFAULT_DERIVATION_PATH;
	}

	/** Open (and memoize) the device connection, verifying the Sui app is open. */
	async connect(): Promise<LedgerConnection> {
		if (!this.#connection) {
			this.#connection = await connectLedger({
				transport: this.#options.transport,
				scrambleKey: this.#options.scrambleKey,
				verifyApp: this.#options.verifyApp ?? true,
			});
		}
		return this.#connection;
	}

	/** Read the installed Sui app version. */
	async getVersion() {
		return (await this.connect()).getVersion();
	}

	/** Resolve a {@link LedgerSigner} for a derivation path (cached after first read). */
	async getSigner(derivationPath: string = this.defaultDerivationPath): Promise<LedgerSigner> {
		assertValidSuiDerivationPath(derivationPath);

		let pending = this.#signers.get(derivationPath);
		if (!pending) {
			pending = this.#createSigner(derivationPath);
			this.#signers.set(derivationPath, pending);
			// Don't cache a rejected attempt — allow a clean retry after the user fixes things.
			pending.catch(() => this.#signers.delete(derivationPath));
		}
		return pending;
	}

	async #createSigner(derivationPath: string): Promise<LedgerSigner> {
		const connection = await this.connect();
		try {
			return await LedgerSigner.fromDerivationPath(
				derivationPath,
				connection.ledgerClient,
				this.#client,
			);
		} catch (error) {
			throw mapLedgerError(error);
		}
	}

	/** The Sui address for a derivation path. */
	async getAddress(derivationPath: string = this.defaultDerivationPath): Promise<string> {
		return (await this.getSigner(derivationPath)).toSuiAddress();
	}

	/** Read a range of accounts for an account picker. */
	async discoverAccounts(options?: DiscoverAccountsOptions): Promise<DiscoveredAccount[]> {
		return discoverAccounts(await this.connect(), options);
	}

	/** Build (if needed), prompt, and sign — without executing. */
	async signTransaction(options: SignWithLedgerOptions): Promise<SignatureWithBytes> {
		const derivationPath = options.derivationPath ?? this.defaultDerivationPath;
		const signer = await this.getSigner(derivationPath);

		const bytes =
			options.transaction instanceof Uint8Array
				? options.transaction
				: await this.#build(options.transaction, signer.toSuiAddress());

		this.#approve(signer.toSuiAddress(), derivationPath, options.onApprove);
		try {
			return await signer.signTransaction(bytes);
		} catch (error) {
			throw mapLedgerError(error);
		}
	}

	/**
	 * Build, prompt the user, wait for the on-device signature, execute, then
	 * (by default) wait until the transaction is committed and queryable. This is
	 * the typical CLI entry point.
	 */
	async signAndExecuteTransaction(
		options: SignAndExecuteWithLedgerOptions,
	): Promise<ExecuteResult> {
		const {
			transaction,
			derivationPath: pathOverride,
			onApprove,
			waitForTransaction,
			waitTimeout,
			...executeInput
		} = options;
		const derivationPath = pathOverride ?? this.defaultDerivationPath;
		const signer = await this.getSigner(derivationPath);

		// Build before prompting so the device lights up right when we ask the
		// user to approve, rather than mid network round-trip.
		const built =
			transaction instanceof Uint8Array
				? transaction
				: await this.#build(transaction, signer.toSuiAddress());

		this.#approve(signer.toSuiAddress(), derivationPath, onApprove);

		let result: ExecuteResult;
		try {
			result = await this.#client.core.signAndExecuteTransaction({
				transaction: built,
				signer,
				...executeInput,
			} as ClientExecuteOptions);
		} catch (error) {
			throw mapLedgerError(error);
		}

		const shouldWait = waitForTransaction ?? this.#options.waitForTransaction ?? true;
		if (!shouldWait) return result;

		// Wait until committed/queryable. `waitForTransaction` reads the digest
		// from the result and polls, so a subsequent read won't race the indexer.
		const waited = await this.#client.core.waitForTransaction({
			result,
			include: (executeInput as { include?: unknown }).include,
			signal: (executeInput as { signal?: AbortSignal }).signal,
			timeout: waitTimeout ?? this.#options.waitTimeout,
		} as WaitOptions);
		return waited as ExecuteResult;
	}

	/** Close the device connection and clear cached signers. */
	async disconnect(): Promise<void> {
		const connection = this.#connection;
		this.#connection = null;
		this.#signers.clear();
		if (connection) await connection.close();
	}

	#approve(address: string, derivationPath: string, override?: ApproveHook): void {
		const hook = override ?? this.#options.onApprove;
		hook?.({ address, derivationPath });
	}

	async #build(transaction: Transaction, sender: string): Promise<Uint8Array> {
		transaction.setSenderIfNotSet(sender);
		return transaction.build({ client: this.#client });
	}
}

/**
 * A Sui client extension that adds a `ledger` namespace for hardware-wallet signing.
 *
 * @example
 * ```ts
 * const client = new SuiGrpcClient({ network: 'testnet', baseUrl }).$extend(
 *   ledgerExtension({ transport: await TransportNodeHid.create() }),
 * );
 * await client.ledger.signAndExecuteTransaction({ transaction });
 * ```
 */
export function ledgerExtension(options: LedgerExtensionOptions) {
	return {
		name: 'ledger' as const,
		register: (client: ClientWithCoreApi) => new LedgerClientExtension(client, options),
	};
}
