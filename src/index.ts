// @unconfirmed/sui-ledger-signer — sign Sui transactions with a Ledger from any TypeScript tool.
//
// Two layers, pick what fits:
//   1. Standalone signer — `connectLedger` + `getLedgerSigner` give you a Sui
//      `Signer` for `client.signAndExecuteTransaction({ signer, transaction })`.
//   2. Client extension — `client.$extend(ledgerExtension({ transport }))` adds a
//      `client.ledger` namespace with the connect → prompt → sign → execute flow.

export {
	connectLedger,
	type AppVersion,
	type ConnectLedgerOptions,
	type LedgerConnection,
} from './connect';

export {
	getLedgerSigner,
	LedgerSigner,
	type GetLedgerSignerOptions,
} from './signer';

export {
	discoverAccounts,
	type DiscoverAccountsOptions,
	type DiscoveredAccount,
} from './discover';

export {
	ledgerExtension,
	LedgerClientExtension,
	type LedgerApproval,
	type LedgerExtensionOptions,
	type SignWithLedgerOptions,
	type SignAndExecuteWithLedgerOptions,
} from './extension';

export {
	assertValidSuiDerivationPath,
	DEFAULT_DERIVATION_PATH,
	isValidSuiDerivationPath,
	suiDerivationPath,
	SUI_BIP44_COIN_TYPE,
} from './paths';

export {
	isUserRejection,
	LedgerSignerError,
	mapLedgerError,
	type LedgerSignerErrorCode,
} from './errors';
