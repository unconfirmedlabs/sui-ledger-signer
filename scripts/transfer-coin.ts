/**
 * Transfer a single coin object to a recipient, signing with a Ledger.
 *
 *   bun run scripts/transfer-coin.ts <coinId> <recipient>            # DRY RUN
 *   bun run scripts/transfer-coin.ts <coinId> <recipient> --execute  # broadcast
 *
 * The script reads the coin's current owner on-chain, finds the matching account
 * on your Ledger, prints exactly what will happen, and only signs/broadcasts when
 * --execute is passed. Network defaults to mainnet (SUI_NETWORK / SUI_GRPC_URL to override).
 */
import TransportNodeHid from '@ledgerhq/hw-transport-node-hid';
import { SuiGrpcClient } from '@mysten/sui/grpc';
import { Transaction } from '@mysten/sui/transactions';
import { normalizeSuiAddress, normalizeSuiObjectId } from '@mysten/sui/utils';

import { isUserRejection, ledgerExtension } from '../src/index';

const coinId = normalizeSuiObjectId(process.argv[2] ?? '');
const recipient = normalizeSuiAddress(process.argv[3] ?? '');
const execute = process.argv.includes('--execute');

const NETWORK = (process.env.SUI_NETWORK ?? 'mainnet') as 'mainnet' | 'testnet';
const GRPC_URL = process.env.SUI_GRPC_URL ?? `https://fullnode.${NETWORK}.sui.io:443`;
const MAX_ACCOUNTS = Number(process.env.MAX_ACCOUNTS ?? '15');

if (!process.argv[2] || !process.argv[3]) {
	throw new Error('Usage: transfer-coin.ts <coinId> <recipient> [--execute]');
}

function coinValueFromContent(content: Uint8Array | undefined): bigint | null {
	// Coin<T> BCS layout: id (32 bytes) followed by balance value (u64 LE).
	if (!content || content.length < 40) return null;
	const view = new DataView(content.buffer, content.byteOffset + 32, 8);
	return view.getBigUint64(0, true);
}

async function main() {
	const baseClient = new SuiGrpcClient({ network: NETWORK, baseUrl: GRPC_URL });

	// 1. Inspect the coin: owner, type, amount.
	const { object } = await baseClient.core.getObject({ objectId: coinId, include: { content: true } });
	const owner = object.owner;
	if (owner.$kind !== 'AddressOwner') {
		throw new Error(`Coin is not address-owned (owner kind: ${owner.$kind}). Cannot transfer this way.`);
	}
	const ownerAddress = normalizeSuiAddress(owner.AddressOwner);
	const coinType = object.type ?? 'unknown';
	const amount = coinValueFromContent(object.content as Uint8Array | undefined);

	console.log(`Network  : ${NETWORK}`);
	console.log(`Coin     : ${coinId}`);
	console.log(`Type     : ${coinType}`);
	console.log(`Amount   : ${amount === null ? 'unknown' : amount.toString()} (base units)`);
	console.log(`Owner    : ${ownerAddress}`);
	console.log(`Recipient: ${recipient}`);

	// 2. Connect Ledger and find the account that owns this coin.
	console.log('\nConnect + unlock your Ledger and open the Sui app…');
	const client = baseClient.$extend(
		ledgerExtension({
			transport: await TransportNodeHid.create(),
			onApprove: ({ address, derivationPath }) =>
				console.log(`\n👉 Approve on your Ledger — ${derivationPath}\n   sender: ${address}\n`),
		}),
	);

	try {
		const version = await client.ledger.getVersion();
		console.log(`Sui app v${version.major}.${version.minor}.${version.patch}`);

		const accounts = await client.ledger.discoverAccounts({ count: MAX_ACCOUNTS });
		const match = accounts.find((a) => normalizeSuiAddress(a.address) === ownerAddress);
		if (!match) {
			console.error(`\n❌ None of the first ${MAX_ACCOUNTS} Ledger accounts own this coin.`);
			console.error('   Discovered addresses:');
			for (const a of accounts) console.error(`     ${a.derivationPath}  ${a.address}`);
			console.error(`   Expected owner: ${ownerAddress}`);
			console.error('   (Increase MAX_ACCOUNTS if your account index is higher.)');
			process.exitCode = 1;
			return;
		}
		console.log(`\nMatched Ledger account: ${match.derivationPath}`);

		// 3. Gas check.
		const { balance: gas } = await client.core.getBalance({ owner: ownerAddress });
		console.log(`Gas (SUI): ${gas.balance} MIST`);
		if (BigInt(gas.balance) === 0n) {
			console.error('\n❌ Sender has 0 SUI for gas. Fund it with a little SUI and retry.');
			process.exitCode = 1;
			return;
		}

		// 4. Build the transfer.
		const tx = new Transaction();
		tx.transferObjects([tx.object(coinId)], recipient);

		if (!execute) {
			console.log('\n— DRY RUN — nothing signed or broadcast.');
			console.log('Re-run with --execute to sign on your Ledger and broadcast.');
			return;
		}

		const result = await client.ledger.signAndExecuteTransaction({
			transaction: tx,
			derivationPath: match.derivationPath,
		});
		const executed = result.Transaction ?? result.FailedTransaction;
		console.log(`\n✅ ${result.$kind}. Digest: ${executed?.digest}`);
		if (result.$kind === 'FailedTransaction') process.exitCode = 1;
	} catch (error) {
		if (isUserRejection(error)) console.error('\n❌ Rejected on the device.');
		else console.error(`\n❌ ${error instanceof Error ? error.message : String(error)}`);
		const cause = (error as { cause?: unknown }).cause;
		if (cause) {
			const c = cause as { name?: string; statusCode?: number; statusText?: string; message?: string };
			console.error('   raw:', {
				name: c.name,
				statusCode: c.statusCode ? '0x' + c.statusCode.toString(16) : undefined,
				statusText: c.statusText,
				message: c.message,
			});
		}
		process.exitCode = 1;
	} finally {
		await client.ledger.disconnect().catch(() => {});
	}
}

main();
