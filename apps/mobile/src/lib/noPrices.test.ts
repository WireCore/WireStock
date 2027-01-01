import { onlineManager } from '@tanstack/react-query';
import { openDatabaseSync } from 'expo-sqlite';
import {
	buildASTSchema,
	graphql,
	isEnumType,
	isListType,
	isLeafType,
	getNamedType,
	getNullableType,
	parse,
	type GraphQLOutputType,
	type GraphQLResolveInfo,
	TypeInfo,
	validate,
	visit,
	visitWithTypeInfo,
	specifiedRules,
	NoUnusedFragmentsRule,
} from 'graphql';
import { readdirSync, readFileSync } from 'node:fs';
import { expect, it, vi } from 'vitest';
import { gql } from './api';
import { setAccount, setToken } from './auth';
import { book } from './booking';
import { confirmServer, setServerUrl } from './config';
import { shoppingKey } from './context';
import {
	copyAssignments,
	copyProduct,
	copyProjects,
	copySetting,
	copyStock,
	openCopy,
} from './copy';
import { keepAndSync } from './copySync';
import { countItem } from './counts';
import { assigneesQuery } from './deviceData';
import { issueDevice, returnDevice } from './devices';
import { meQuery } from './me';
import { orderDocument } from './orders';
import { saveProduct } from './products';
import { clearCache, PERSISTED, persistFor, queryClient } from './queryClient';
import { enqueue, MUTATIONS, queueState } from './queue';
import { draftOf, editDraft, inputOf, withAllRows } from './receipts';
import { addItem, checkItem, markAlmostEmpty } from './shopping';
import {
	expiryDaysQuery,
	shoppingDocument,
	spaceDocument,
	spaceKey,
	spacesQuery,
} from './spaces';

vi.mock('react-native', () => ({ AppState: {} }));

const store = (globalThis as unknown as { deviceStore: Map<string, string> })
	.deviceStore;

// The schema of the server, whose every price is this one: as if the person
// were a manager who may see them all.
const PRICE = '98765.4321';
const SDL = new URL('../../../server/src/graphql/schema/', import.meta.url);
const schema = buildASTSchema(
	parse(
		// eslint-disable-next-line security/detect-non-literal-fs-filename -- a fixed folder
		readdirSync(SDL)
			.filter((file) => file.endsWith('.graphql'))
			// eslint-disable-next-line security/detect-non-literal-fs-filename -- the files of it
			.map((file) => readFileSync(new URL(file, SDL), 'utf8'))
			.join('\n')
	)
);

const isPrice = (
	{
		fieldName,
		parentType,
	}: { fieldName: string; parentType: { name: string } },
	type: string
) =>
	type === 'Price' ||
	(type === 'Decimal' &&
		// That one counts devices.
		parentType.name !== 'DeviceList' &&
		/price|value|cost|amount|(sum|total)$/i.test(
			`${parentType.name}.${fieldName}`
		));

const VALUES: Record<string, unknown> = {
	Int: 4,
	Float: 4,
	Decimal: '4',
	DateTime: '2026-12-30T10:00:00.000Z',
	Date: '2031-01-01',
};

/// One of everything: each field has a value and each list one entry.
function answer(type: GraphQLOutputType, info: GraphQLResolveInfo): unknown {
	const bare = getNullableType(type);
	if (isListType(bare)) return [answer(bare.ofType, info)];
	if (!isLeafType(bare)) return {};
	if (isPrice(info, bare.name)) return PRICE;
	if (isEnumType(bare)) return bare.getValues()[0]!.value;
	// Else a sync would never end.
	if (bare.name === 'Boolean')
		return !['hasMore', 'reload'].includes(info.fieldName);
	if (bare.name === 'ID')
		return info.fieldName === 'id'
			? info.parentType.name
			: info.fieldName.replace(/^(.)(.*)Id$/, (_, a: string, b) =>
					[a.toUpperCase(), b].join('')
				);
	return VALUES[bare.name] ?? info.fieldName;
}

const ask = (source: string, variableValues?: Record<string, unknown>) =>
	graphql({
		schema,
		source,
		variableValues,
		fieldResolver: (_source, _args, _context, info) =>
			answer(info.returnType, info),
	});

/// Every query and mutation of the app, also those whose answers are not kept.
const SRC = new URL('../', import.meta.url);
const documents = () =>
	// eslint-disable-next-line security/detect-non-literal-fs-filename -- a fixed folder
	(readdirSync(SRC, { recursive: true }) as string[])
		.filter((file) => /\.tsx?$/.test(file) && !file.includes('.test.'))
		.flatMap((file) => [
			// eslint-disable-next-line security/detect-non-literal-fs-filename -- the files of it
			...readFileSync(new URL(file, SRC), 'utf8').matchAll(
				/graphql\(`([^`]*)`\)/g
			),
		])
		.map(([, text]) => text!)
		.join('\n');

/// The price fields a document asks for.
function pricesIn(source: string): string[] {
	const document = parse(source);
	expect(
		validate(
			schema,
			document,
			specifiedRules.filter((r) => r !== NoUnusedFragmentsRule)
		)
	).toEqual([]);
	const found: string[] = [];
	const info = new TypeInfo(schema);
	visit(
		document,
		visitWithTypeInfo(info, {
			Field: ({ name }) => {
				const parentType = info.getParentType();
				const type = info.getType();
				if (!parentType || !type) return;
				if (
					isPrice(
						{ fieldName: name.value, parentType },
						getNamedType(type).name
					)
				)
					found.push(`${parentType.name}.${name.value}`);
			},
		})
	);
	return found;
}

it('no query of the app asks for a price', () => {
	const all = documents();
	// The pages of the modules are in it.
	for (const name of [
		'AppProjectMaterial',
		'AppProjectParts',
		'AppBook',
		'AppOrders',
		'AppOrder',
		'AppOrderFields',
		'AppReceiveOrder',
	])
		expect(all).toContain(name);
	expect(pricesIn(all)).toEqual([]);
	expect(
		pricesIn(
			'{ projectMaterial(spaceId: "s", id: "j") { material { averagePrice value } } }'
		)
	).toHaveLength(2);
	expect(
		pricesIn(
			'{ order(spaceId: "s", id: "o") { total lines { price sum } } }'
		)
	).toHaveLength(3);
});

/// All that lies on the device: the tables of the copy and the kv-store with
/// the query cache and the queue.
function stored() {
	const db = openDatabaseSync('wirestock-copy.db');
	const tables = db.getAllSync<{ name: string }>(
		"SELECT name FROM sqlite_master WHERE type = 'table'"
	);
	return {
		copy: Object.fromEntries(
			tables.map(({ name }) => [
				name,
				db.getAllSync(`SELECT * FROM ${name}`),
			])
		),
		store: Object.fromEntries(store),
	};
}

it("no price is stored on the device, also not a manager's", async () => {
	setServerUrl('https://stock.example.com');
	confirmServer('https://stock.example.com');
	await setToken('t');
	setAccount('a');
	openCopy('a');
	await persistFor('a');
	vi.stubGlobal(
		'fetch',
		vi.fn<typeof globalThis.fetch>(async (_url, init) => {
			const { query, variables } = JSON.parse(init!.body as string) as {
				query: string;
				variables?: Record<string, unknown>;
			};
			const result = await ask(query, variables);
			expect(result.errors).toBeUndefined();
			return Response.json(result);
		})
	);

	// What the app loads and keeps.
	await keepAndSync('Space');
	await queryClient.fetchQuery(meQuery);
	await queryClient.fetchQuery(spacesQuery({ kind: 'personal' }));
	await queryClient.fetchQuery(expiryDaysQuery);
	await queryClient.fetchQuery({
		queryKey: spaceKey('Space'),
		queryFn: async () => (await gql(spaceDocument, { id: 'Space' })).space,
	});
	const lines = await queryClient.fetchQuery({
		queryKey: shoppingKey('Space'),
		queryFn: async () =>
			(await gql(shoppingDocument, { spaceId: 'Space' })).shoppingList,
	});
	await queryClient.fetchQuery(assigneesQuery('Space'));

	// A goods receipt that is not booked yet, with what was sent of it.
	const { order } = await gql(orderDocument, {
		spaceId: 'Space',
		id: 'PurchaseOrder',
	});
	const draft = withAllRows(draftOf('r1', order), order);
	expect(draft.rows).toHaveLength(1);
	editDraft('Space', {
		...draft,
		sent: { form: '', input: inputOf(draft, order, null, []) },
	});

	// What waits in the queue, one of each kind.
	onlineManager.setOnline(false);
	vi.stubGlobal('fetch', async () => {
		throw new TypeError('Network failed');
	});
	const [row] = copyStock('Space');
	const product = copyProduct('Space', 'Product')!;
	const { location } = row!;
	book(
		{
			movementId: 'm1',
			spaceId: 'Space',
			type: 'consume',
			product,
			location,
			row,
			quantity: '1',
		},
		'de'
	);
	// With a batch and a project.
	book(
		{
			movementId: 'm3',
			spaceId: 'Space',
			type: 'receive',
			product,
			location,
			quantity: '1',
			lotId: row!.lotId!,
			lot: row!.lot,
			project: copyProjects('Space')[0],
			takenFromSpaceId: 'Space',
		},
		'de'
	);
	addItem('Space', { name: 'Brot' });
	markAlmostEmpty('Space', product);
	// As taking a mark back leaves it.
	enqueue({
		id: 'u1',
		spaceId: 'Space',
		mutation: 'removeShopping',
		variables: { id: lines[0]!.id },
		label: lines[0]!.name,
	});
	checkItem('Space', lines[0]!, {
		movementId: 'm2',
		locationId: location.id,
		quantity: '1',
	});
	saveProduct(
		'Space',
		{ product, setting: copySetting('Space', 'Product') },
		{ name: 'Neu', minQuantity: '7' }
	);
	countItem(
		{
			id: 'c1',
			spaceId: 'Space',
			countId: 'k1',
			product,
			location,
			quantity: '3',
		},
		[row!],
		'de'
	);
	issueDevice({
		id: 'i1',
		spaceId: 'Space',
		device: {
			lot: { id: row!.lotId!, code: 'SN-1', expiresOn: null },
			product,
			row,
		},
		person: { userId: 'a', name: 'A' },
	});
	returnDevice({
		id: 'b1',
		spaceId: 'Space',
		assignment: copyAssignments('Space')[0]!,
		location,
	});

	const { copy } = stored();
	// Nothing was forgotten: each table has its row.
	expect(Object.entries(copy).filter(([, rows]) => !rows.length)).toEqual([
		['thumb', []],
	]);
	// Neither a query that is kept nor a mutation that can wait: a new one has
	// to be asked for above.
	const kept = queryClient.getQueryCache().getAll();
	expect(new Set(kept.map((q) => q.queryKey[0]))).toEqual(PERSISTED);
	expect(new Set(queueState().pending.map((e) => e.mutation))).toEqual(
		new Set(Object.keys(MUTATIONS))
	);
	// The cache is written at most once a second.
	await vi.waitFor(
		() => expect(store.get('wirestock.cache')).toContain('ShoppingItem'),
		3000
	);
	expect(
		[...store].find(([key]) => key.startsWith('wirestock.receipts'))?.[1]
	).toContain('PurchaseOrderLine');
	expect(JSON.stringify(stored())).not.toContain(PRICE);

	// The test sees one, also the sums of an order: with it in a query it would
	// fail.
	for (const query of [
		'changes(spaceId: "Space") { movements { unitPrice } }',
		'order(spaceId: "Space", id: "PurchaseOrder") { total }',
		'order(spaceId: "Space", id: "PurchaseOrder") { lines { sum } }',
	]) {
		const { data, errors } = await ask(`{ ${query} }`);
		expect(errors).toBeUndefined();
		expect(JSON.stringify(data)).toContain(PRICE);
		queryClient.setQueryData(shoppingKey('Space'), data);
	}
	await vi.waitFor(
		() => expect(JSON.stringify(stored())).toContain(PRICE),
		3000
	);
	await clearCache();
	vi.unstubAllGlobals();
	onlineManager.setOnline(true);
});
