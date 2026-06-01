// Friendly, typed errors for the failure modes a Ledger user actually hits.
//
// The Sui Ledger app surfaces APDU status codes through @ledgerhq/hw-transport
// (as `TransportStatusError` with a numeric `statusCode`). We translate the
// common ones into actionable messages so CLI authors don't have to.

export type LedgerSignerErrorCode =
	| 'DEVICE_NOT_CONNECTED'
	| 'APP_NOT_OPEN'
	| 'DEVICE_LOCKED'
	| 'USER_REJECTED'
	| 'BLIND_SIGNING_DISABLED'
	| 'UNKNOWN';

export class LedgerSignerError extends Error {
	readonly code: LedgerSignerErrorCode;
	override readonly cause?: unknown;

	constructor(code: LedgerSignerErrorCode, message: string, cause?: unknown) {
		super(message);
		this.name = 'LedgerSignerError';
		this.code = code;
		this.cause = cause;
	}
}

/** True when the user pressed "Reject" on the device. */
export function isUserRejection(error: unknown): boolean {
	return error instanceof LedgerSignerError && error.code === 'USER_REJECTED';
}

function statusCodeOf(error: unknown): number | undefined {
	if (typeof error !== 'object' || error === null) return undefined;
	const code = (error as { statusCode?: unknown }).statusCode;
	return typeof code === 'number' ? code : undefined;
}

function messageOf(error: unknown): string {
	if (error instanceof Error) return error.message;
	return String(error);
}

/**
 * Map a raw transport/APDU error into a {@link LedgerSignerError}. Already-mapped
 * errors pass through unchanged.
 */
export function mapLedgerError(error: unknown): LedgerSignerError {
	if (error instanceof LedgerSignerError) return error;

	const status = statusCodeOf(error);
	const raw = messageOf(error);

	// 0x6985: CONDITIONS_OF_USE_NOT_SATISFIED — user declined on device.
	if (status === 0x6985) {
		return new LedgerSignerError('USER_REJECTED', 'Transaction was rejected on the Ledger device.', error);
	}

	// Device locked / PIN not entered.
	if (status === 0x5515 || status === 0x6b0c || status === 0x6982) {
		return new LedgerSignerError(
			'DEVICE_LOCKED',
			'Your Ledger appears to be locked. Unlock it and try again.',
			error,
		);
	}

	// Blind signing must be enabled in the Sui app settings for some payloads.
	// The Sui app returns a "security status not satisfied"-class code here; in
	// practice this is the most common cause once the app is confirmed open.
	if (status === 0x6808 || status === 0x6982 || /blind/i.test(raw)) {
		return new LedgerSignerError(
			'BLIND_SIGNING_DISABLED',
			'The Sui app rejected the request. Enable "Blind signing" in the Sui app settings on your Ledger, then try again.',
			error,
		);
	}

	// App not open or wrong app selected. (If the app IS open and this fires on a
	// sign, it usually means blind signing is disabled — see message above.)
	if (status === 0x6e00 || status === 0x6e01 || status === 0x6d00 || status === 0x6511) {
		return new LedgerSignerError(
			'APP_NOT_OPEN',
			'The Sui app rejected the request. Make sure the Sui app is open and "Blind signing" is enabled in its settings, then try again.',
			error,
		);
	}

	// No device / cannot open transport.
	if (
		/no device|cannot open|access denied|failed to open|TransportOpenUserCancelled|disconnected|InterfaceList/i.test(
			raw,
		)
	) {
		return new LedgerSignerError(
			'DEVICE_NOT_CONNECTED',
			'No Ledger device found. Connect and unlock your Ledger, then open the Sui app.',
			error,
		);
	}

	return new LedgerSignerError('UNKNOWN', `Ledger error: ${raw}`, error);
}
