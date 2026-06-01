import { Ed25519PublicKey } from '@mysten/sui/keypairs/ed25519';

import type { LedgerConnection } from './connect';
import { mapLedgerError } from './errors';
import { suiDerivationPath } from './paths';

export interface DiscoveredAccount {
	derivationPath: string;
	address: string;
	publicKey: Ed25519PublicKey;
}

export interface DiscoverAccountsOptions {
	/** First account index to read (default 0). */
	startAccountIndex?: number;
	/** How many sequential accounts to read (default 5). */
	count?: number;
}

/**
 * Read a range of accounts from the device so a CLI can present a picker.
 *
 * This only reads public keys (no on-device approval required) and never
 * touches the network.
 */
export async function discoverAccounts(
	connection: LedgerConnection,
	options: DiscoverAccountsOptions = {},
): Promise<DiscoveredAccount[]> {
	const start = options.startAccountIndex ?? 0;
	const count = options.count ?? 5;

	const accounts: DiscoveredAccount[] = [];
	for (let index = start; index < start + count; index++) {
		const derivationPath = suiDerivationPath(index);
		try {
			const { publicKey } = await connection.ledgerClient.getPublicKey(derivationPath);
			const ed25519 = new Ed25519PublicKey(publicKey);
			accounts.push({ derivationPath, address: ed25519.toSuiAddress(), publicKey: ed25519 });
		} catch (error) {
			throw mapLedgerError(error);
		}
	}
	return accounts;
}
