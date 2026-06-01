/**
 * End-to-end CLI example: sign a Sui transaction with a Ledger and execute it.
 *
 * Prerequisites:
 *   - Ledger connected + unlocked, with the Sui app OPEN.
 *   - The selected account funded on testnet (https://faucet.sui.io) if you execute.
 *
 * Run:
 *   bun run examples/cli.ts                 # build + sign (no funds needed)
 *   bun run examples/cli.ts --execute       # build + sign + execute (needs gas)
 *
 * Env:
 *   SUI_GRPC_URL   gRPC endpoint (default testnet)
 *   ACCOUNT        account index to use (default 0)
 *
 * Note: the @ledgerhq/hw-transport-node-hid native addon is most reliable under
 * Node. If Bun can't open the HID device, run this example with `node` (after
 * compiling) or use a WebHID transport in a browser context instead. The library
 * itself is transport-agnostic and has no opinion here.
 */
import TransportNodeHid from '@ledgerhq/hw-transport-node-hid';
import { SuiGrpcClient } from '@mysten/sui/grpc';
import { Transaction } from '@mysten/sui/transactions';

import { isUserRejection, ledgerExtension, suiDerivationPath } from '../src/index';

const GRPC_URL = process.env.SUI_GRPC_URL ?? 'https://fullnode.testnet.sui.io:443';
const ACCOUNT_INDEX = Number(process.env.ACCOUNT ?? '0');
const SHOULD_EXECUTE = process.argv.includes('--execute');

async function main() {
	console.log('Connect and unlock your Ledger, and open the Sui app…');

	const transport = await TransportNodeHid.create();
	const client = new SuiGrpcClient({ network: 'testnet', baseUrl: GRPC_URL }).$extend(
		ledgerExtension({
			transport,
			defaultDerivationPath: suiDerivationPath(ACCOUNT_INDEX),
			onApprove: ({ address, derivationPath }) => {
				console.log(`\n👉 Review and approve on your Ledger`);
				console.log(`   account: ${derivationPath}`);
				console.log(`   address: ${address}\n`);
			},
		}),
	);

	try {
		const version = await client.ledger.getVersion();
		console.log(`Sui app v${version.major}.${version.minor}.${version.patch}`);

		const address = await client.ledger.getAddress();
		console.log(`Signing as: ${address}`);

		// A minimal transaction: send 1 MIST back to yourself.
		const tx = new Transaction();
		const [coin] = tx.splitCoins(tx.gas, [1]);
		tx.transferObjects([coin], address);

		if (!SHOULD_EXECUTE) {
			const { signature } = await client.ledger.signTransaction({ transaction: tx });
			console.log(`\n✅ Signed. Serialized signature:\n${signature}`);
			console.log('\nRe-run with --execute to broadcast (requires testnet gas).');
			return;
		}

		const result = await client.ledger.signAndExecuteTransaction({ transaction: tx });
		const executed = result.Transaction ?? result.FailedTransaction;
		console.log(`\n✅ Executed (${result.$kind}). Digest: ${executed?.digest}`);
	} catch (error) {
		if (isUserRejection(error)) {
			console.error('\n❌ You rejected the transaction on the device.');
		} else {
			console.error(`\n❌ ${error instanceof Error ? error.message : String(error)}`);
		}
		process.exitCode = 1;
	} finally {
		await client.ledger.disconnect().catch(() => {});
	}
}

main();
