/**
 * Read-only: find which network a Sui object lives on, its type, and its owner.
 * Usage: bun run scripts/inspect-object.ts <objectId>
 */
import { SuiGrpcClient } from '@mysten/sui/grpc';

const objectId = process.argv[2];
if (!objectId) throw new Error('Pass an object id');

const NETWORKS: Record<string, string> = {
	mainnet: 'https://fullnode.mainnet.sui.io:443',
	testnet: 'https://fullnode.testnet.sui.io:443',
};

for (const [network, baseUrl] of Object.entries(NETWORKS)) {
	const client = new SuiGrpcClient({ network: network as 'mainnet', baseUrl });
	try {
		const res = await client.core.getObject({ objectId });
		const obj = res.object;
		console.log(`\n=== ${network} ===`);
		console.log('type   :', obj.type);
		console.log('owner  :', JSON.stringify(obj.owner));
		console.log('version:', obj.version);
		const content = obj.content as unknown;
		console.log('content:', JSON.stringify(content));
	} catch (error) {
		console.log(`\n=== ${network} ===  (not found / error: ${error instanceof Error ? error.message : String(error)})`);
	}
}
