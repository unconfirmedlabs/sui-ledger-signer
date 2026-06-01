import SuiLedgerClient from '@mysten/ledgerjs-hw-app-sui';
import type Transport from '@ledgerhq/hw-transport';

import { mapLedgerError } from './errors';

export interface AppVersion {
	major: number;
	minor: number;
	patch: number;
}

/**
 * A live connection to the Sui app on a Ledger device. Transport-agnostic: it
 * wraps whatever `@ledgerhq/hw-transport` you pass in (node-hid, WebHID, WebUSB,
 * speculos, …).
 */
export interface LedgerConnection {
	/** The low-level Sui APDU client (`@mysten/ledgerjs-hw-app-sui`). */
	readonly ledgerClient: SuiLedgerClient;
	/** The underlying transport, so callers can manage its lifecycle. */
	readonly transport: Transport;
	/** Read the installed Sui app version (also serves as an "is it open?" probe). */
	getVersion(): Promise<AppVersion>;
	/** Close the underlying transport. Safe to call more than once. */
	close(): Promise<void>;
}

export interface ConnectLedgerOptions {
	/**
	 * An opened `@ledgerhq/hw-transport`. You supply this so the library stays
	 * transport-agnostic — e.g. `await TransportNodeHid.create()` in a CLI or
	 * `await TransportWebHID.create()` in a browser.
	 */
	transport: Transport;
	/** Optional scramble key forwarded to the APDU client (default `"Sui"`). */
	scrambleKey?: string;
	/**
	 * When true (default), verify the Sui app is open by reading its version
	 * during connect, surfacing a friendly error if it isn't.
	 */
	verifyApp?: boolean;
}

/**
 * Wrap an opened transport into a {@link LedgerConnection}. By default this
 * verifies the Sui app is open before returning.
 */
export async function connectLedger(options: ConnectLedgerOptions): Promise<LedgerConnection> {
	const { transport, scrambleKey, verifyApp = true } = options;
	const ledgerClient = new SuiLedgerClient(transport, scrambleKey);

	const connection: LedgerConnection = {
		ledgerClient,
		transport,
		async getVersion() {
			try {
				return await ledgerClient.getVersion();
			} catch (error) {
				throw mapLedgerError(error);
			}
		},
		async close() {
			try {
				await transport.close();
			} catch {
				// Closing an already-closed transport is not an error worth surfacing.
			}
		},
	};

	if (verifyApp) {
		// Throws a friendly APP_NOT_OPEN / DEVICE_LOCKED error if not ready.
		await connection.getVersion();
	}

	return connection;
}
