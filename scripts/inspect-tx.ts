/** Read-only: show a transaction's status, balance changes, and object changes. */
import { SuiGrpcClient } from '@mysten/sui/grpc';

const digest = process.argv[2];
if (!digest) throw new Error('Pass a transaction digest');
const NETWORK = (process.env.SUI_NETWORK ?? 'mainnet') as 'mainnet';
const client = new SuiGrpcClient({ network: NETWORK, baseUrl: `https://fullnode.${NETWORK}.sui.io:443` });

const res = await client.core.getTransaction({
	digest,
	include: { effects: true, balanceChanges: true, objectChanges: true },
});
const tx = res.Transaction ?? res.FailedTransaction;
console.log('kind   :', res.$kind);
console.log('digest :', tx?.digest);
console.log('status :', JSON.stringify(tx?.status));
console.log('balanceChanges:', JSON.stringify(tx?.balanceChanges, null, 2));
const effects = tx?.effects as unknown;
console.log('objectChanges :', JSON.stringify((tx as { objectChanges?: unknown })?.objectChanges, null, 2));
console.log('effects(keys) :', effects && typeof effects === 'object' ? Object.keys(effects) : effects);
