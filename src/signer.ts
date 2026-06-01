import { LedgerSigner } from '@mysten/ledger-signer';
import type { ClientWithCoreApi } from '@mysten/sui/client';

import type { LedgerConnection } from './connect';
import { mapLedgerError } from './errors';
import { assertValidSuiDerivationPath, DEFAULT_DERIVATION_PATH } from './paths';

// `LedgerSigner` (from the official @mysten/ledger-signer) implements the Sui
// SDK `Signer` interface: it builds the intent message, has the device produce
// the Ed25519 signature, and returns a serialized signature ready for execution.
// Re-export it so consumers can `instanceof`-check and type against it.
export { LedgerSigner };

export interface GetLedgerSignerOptions {
	/** A Sui client used by the signer to resolve transaction inputs for clear-signing. */
	client: ClientWithCoreApi;
	/** Defaults to {@link DEFAULT_DERIVATION_PATH}. */
	derivationPath?: string;
}

/**
 * Create a standalone {@link LedgerSigner} from a {@link LedgerConnection}.
 *
 * The returned signer is a drop-in Sui `Signer`, so it works directly with
 * `client.signAndExecuteTransaction({ signer, transaction })`.
 */
export async function getLedgerSigner(
	connection: LedgerConnection,
	options: GetLedgerSignerOptions,
): Promise<LedgerSigner> {
	const derivationPath = options.derivationPath ?? DEFAULT_DERIVATION_PATH;
	assertValidSuiDerivationPath(derivationPath);
	try {
		return await LedgerSigner.fromDerivationPath(
			derivationPath,
			connection.ledgerClient,
			options.client,
		);
	} catch (error) {
		throw mapLedgerError(error);
	}
}
