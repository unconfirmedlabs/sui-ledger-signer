// BIP-32 derivation path helpers for Sui Ledger accounts.
//
// Sui uses SLIP-44 coin type 784 and the path layout
//   m/44'/784'/{account}'/{change}'/{address}'
// (Ledger Live and the Sui CLI vary the account index, keeping change/address at 0.)

export const SUI_BIP44_COIN_TYPE = 784;

/** The account most tools use by default: `m/44'/784'/0'/0'/0'`. */
export const DEFAULT_DERIVATION_PATH = "m/44'/784'/0'/0'/0'";

const PATH_RE = /^m?\/?44'\/784'\/(\d+)'\/(\d+)'\/(\d+)'$/;

/**
 * Build a Sui derivation path. Defaults select the first account, matching
 * {@link DEFAULT_DERIVATION_PATH}.
 */
export function suiDerivationPath(accountIndex = 0, change = 0, addressIndex = 0): string {
	for (const [name, value] of [
		['accountIndex', accountIndex],
		['change', change],
		['addressIndex', addressIndex],
	] as const) {
		if (!Number.isInteger(value) || value < 0) {
			throw new RangeError(`${name} must be a non-negative integer, got ${value}`);
		}
	}
	return `m/44'/${SUI_BIP44_COIN_TYPE}'/${accountIndex}'/${change}'/${addressIndex}'`;
}

/** Returns true for a well-formed Sui BIP-32 path (with or without the leading `m/`). */
export function isValidSuiDerivationPath(path: string): boolean {
	return PATH_RE.test(path.trim());
}

/** Throws a descriptive error if `path` is not a valid Sui derivation path. */
export function assertValidSuiDerivationPath(path: string): void {
	if (!isValidSuiDerivationPath(path)) {
		throw new RangeError(
			`Invalid Sui derivation path: "${path}". Expected e.g. ${DEFAULT_DERIVATION_PATH}`,
		);
	}
}
