import { createHash } from 'node:crypto';
import { GraphQLError } from 'graphql';
import prisma from '../database.js';
import {
	type LotKind,
	Prisma,
	type ProductUnit,
} from '../generated/prisma/client.js';
import { createLoaders } from '../graphql/dataloader/index.js';
import { assertProjects } from '../graphql/policies/project.policy.js';
import { assertBookingRole } from '../graphql/policies/stock.policy.js';
import type { CallDetails, ChatCaller } from '../services/ChatClientService.js';
import { pathOf } from '../services/CountService.js';
import { onHand, OPEN } from '../services/MinStockService.js';
import { activeModules, assertModule } from '../services/modules.js';
import { idOrMerged, ownerWhere, toBase } from '../services/ProductService.js';
import { projectName, projectText } from '../services/projectName.js';
import * as ShoppingService from '../services/ShoppingService.js';
import * as StockService from '../services/StockService.js';
import { ErrorCodes, HttpError } from '../utils/ErrorCodes.js';
import { toolsFor } from './tools.js';

/// The write tools, as one person: the policies and services of the GraphQL
/// API decide. Nothing is guessed: what is missing or unclear is refused with
/// what there is to choose from.

/// Said to the chat as it is. `candidates` has names people typed, so it goes
/// out as JSON of its own, never inside the sentence.
export class Refusal extends Error {
	constructor(
		message: string,
		readonly candidates?: object,
		readonly kind: 'READ_ONLY' | 'REFUSED' = 'REFUSED'
	) {
		super(message);
	}
}

/// A booking has the id its key gives, so the same call again is the same
/// booking; other people and clients have other ids for the same key.
function idOf(caller: ChatCaller, tool: string, key: string) {
	const hex = createHash('sha256')
		.update(JSON.stringify([caller.user.id, caller.clientId, tool, key]))
		.digest('hex');
	return hex.replace(
		/^(.{8})(.{4}).(.{3}).(.{3})(.{12}).*$/,
		'$1-$2-8$3-8$4-$5'
	);
}

function assertDecimals(quantity: number) {
	if (Number(quantity.toFixed(3)) !== quantity)
		throw new Refusal('A quantity has at most three decimals.');
}

const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

/// The quantity in the base unit or a unit of the product, by its exact name.
function amountOf(
	product: { baseUnit: string; units: ProductUnit[] },
	units: boolean,
	quantity: number,
	unit: string | undefined
) {
	assertDecimals(quantity);
	const name = unit?.trim() ?? '';
	if (same(name, product.baseUnit)) return { unit: product.baseUnit };
	const known = units ? product.units : [];
	const found = known.find((u) => same(u.name, name));
	if (!found)
		throw new Refusal(
			'Name the unit of the quantity, one of these, as written here. Ask the person if it is not clear.',
			{
				units: [
					{ unit: product.baseUnit },
					...known.map((u) => ({
						unit: u.name,
						contains: Number(u.factor),
						of: product.baseUnit,
					})),
				],
			}
		);
	return { unit: found.name, unitId: found.id, factor: found.factor };
}

export type BookInput = {
	type: 'receive' | 'consume' | 'move';
	spaceId: string;
	productId: string;
	locationId?: string;
	toLocationId?: string;
	quantity: number;
	unit?: string;
	batch?: string;
	serialNumbers?: string[];
	bestBefore?: string;
	project?: string;
	note?: string;
	idempotencyKey: string;
};
export type ListInput = {
	spaceId: string;
	productId?: string;
	name?: string;
	quantity?: number;
	unit?: string;
	idempotencyKey: string;
};

/// Refusals of a booking that the stock of the product explains.
const ABOUT_STOCK = new Set([
	'NOT_ENOUGH',
	'SERIAL_COUNT',
	'SERIAL_NOT_IN_STOCK',
	'NOT_TRACKED',
]);

const KEY_USED =
	'This idempotencyKey was already used for what follows; nothing more was done now. For something else use a new key.';

export function writeToolsFor(caller: ChatCaller) {
	const { user, clientName } = caller;
	const ctx = { user, prisma };
	const loaders = createLoaders(prisma, user);

	/// Of a booking the caller may make.
	const productOf = (id: string) =>
		prisma.product.findFirstOrThrow({
			where: { ...idOrMerged(id), deletedAt: null },
			include: { units: true },
		});

	/// What was booked, and what is there now.
	async function booked(movement: StockService.BookedMovement) {
		const { spaceId, fromLocationId, toLocationId } = movement;
		const product = movement.product!;
		const places = await loaders.locationsBySpace.load(spaceId);
		const path = (id: string) => pathOf(places, id).join(' / ');
		const parts = StockService.partsOf(movement);
		const lots = new Map(
			(
				await prisma.lot.findMany({
					where: { id: { in: parts.flatMap((p) => p.lotId ?? []) } },
				})
			).map((l) => [l.id, l])
		);
		const { timezone } = await prisma.space.findUniqueOrThrow({
			where: { id: spaceId },
			select: { timezone: true },
		});
		const today = StockService.dayIn(timezone, new Date(), 0)
			.toISOString()
			.slice(0, 10);
		const at = [fromLocationId, toLocationId].filter((id) => id !== null);
		const sums = await prisma.stockItem.groupBy({
			by: ['locationId'],
			where: { productId: product.id, locationId: { in: at } },
			_sum: { quantity: true },
		});
		const [total] = await onHand(
			prisma,
			[{ spaceId, productId: product.id }],
			false
		);
		return {
			type: movement.type,
			bookedAt: movement.createdAt.toISOString(),
			productId: product.id,
			product: product.name,
			quantity: Math.abs(Number(movement.quantity)),
			unit: product.baseUnit,
			...(movement.unitName && {
				entered: {
					quantity: Number(movement.unitQuantity),
					unit: movement.unitName,
				},
			}),
			location: path(at[0]!),
			...(at[1] && { toLocation: path(at[1]) }),
			parts: parts.map((p) => {
				const lot = lots.get(p.lotId ?? '');
				const bestBefore =
					p.expiresOn ??
					lot?.expiresOn?.toISOString().slice(0, 10) ??
					null;
				return {
					quantity: Number(p.quantity),
					...(lot && {
						[lot.kind === 'batch' ? 'batch' : 'serialNumber']:
							lot.code,
					}),
					bestBefore,
					expired: bestBefore !== null && bestBefore < today,
					opened: p.openedOn !== null,
				};
			}),
			...(movement.project && { project: projectText(movement.project) }),
			stock: at.map((id) => ({
				location: path(id),
				quantity: Number(
					sums.find((s) => s.locationId === id)?._sum.quantity ?? 0
				),
			})),
			total: Number(total),
		};
	}

	/// The open project with exactly this id, name or number.
	async function projectOf(spaceId: string, text: string) {
		const ownerKey = await assertProjects(ctx, spaceId, 'member');
		const open: Prisma.ProjectWhereInput = {
			...ownerWhere(ownerKey),
			status: { not: 'closed' },
		};
		const wanted = text.trim();
		const found = await prisma.project.findMany({
			where: {
				...open,
				OR: [{ id: wanted }, { name: wanted }, { number: wanted }],
			},
			...projectName,
			take: 20,
		});
		if (found.length === 1) return found[0]!.id;
		throw new Refusal(
			found.length
				? 'Several open projects are called this. Ask which one, and give its id or number.'
				: 'No open project has exactly this id, name or number. Ask the person which one they mean; these are the newest.',
			{
				projects: found.length
					? found
					: await prisma.project.findMany({
							where: open,
							...projectName,
							orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
							take: 20,
						}),
			}
		);
	}

	async function prepared(
		input: BookInput,
		told: CallDetails
	): Promise<Omit<StockService.BookingInput, 'movementId'>> {
		const { type, spaceId, batch, serialNumbers, bestBefore } = input;
		const product = await productOf(input.productId);
		told.product = product.name;
		const modules = await activeModules(prisma, spaceId);
		const stock = (message: string) => stockRefusal(input, message);
		const places = await loaders.locationsBySpace.load(spaceId);
		const isPlace = (id?: string) => places.some((l) => l.id === id);
		const path = (id: string) => pathOf(places, id).join(' / ');
		const read = toolsFor(user);

		const { unitId, unit } = amountOf(
			product,
			modules.includes('units'),
			input.quantity,
			input.unit
		);
		told.unit = unit;
		if (!isPlace(input.locationId)) {
			if (type === 'receive')
				throw new Refusal(
					'Say with locationId where it goes, one of these places. Ask the person if they did not say it.',
					await read.list_locations({ spaceId })
				);
			throw await stock(
				'Say with locationId where it is taken from. It lies here; ask the person if there are several.'
			);
		}
		told.location = path(input.locationId!);
		if (type !== 'move' && input.toLocationId)
			throw new Refusal(
				'toLocationId is only for type move. Ask the person whether they want to move it.'
			);
		if (type === 'move') {
			if (
				!isPlace(input.toLocationId) ||
				input.toLocationId === input.locationId
			)
				throw new Refusal(
					'Say with toLocationId where it goes, another place of this space. Ask the person if they did not say it.',
					await read.list_locations({ spaceId })
				);
			told.toLocation = path(input.toLocationId!);
		}
		if (input.project && type !== 'consume')
			throw new Refusal(
				'Only type consume takes a project. What comes back from a project is booked in WireStock, on the page of the project.'
			);

		const kind: LotKind | null = serialNumbers
			? 'serial'
			: batch
				? 'batch'
				: null;
		const codes = (serialNumbers ?? [batch ?? '']).map((c) => c.trim());
		if (batch && serialNumbers)
			throw new Refusal('Give batch or serialNumbers, not both.');
		if (new Set(codes.map((c) => c.toLowerCase())).size < codes.length)
			throw await stock('A serial number is named twice.');
		let lots = {};
		if (type === 'receive') {
			const { tracking } = product;
			if (kind && kind !== tracking)
				throw await stock(
					tracking === 'none'
						? 'This product has no batches or serial numbers in WireStock. Leave them out, or the person switches them on in the catalog.'
						: `This product is tracked by ${tracking === 'batch' ? 'batch' : 'serial number'}.`
				);
			if (!kind && tracking === 'batch' && modules.includes('batches'))
				throw await stock(
					'This product is tracked by batch: ask the person for the batch number on the goods and their best-before date. Without one it can only be booked in WireStock.'
				);
			if (!kind && tracking === 'serial' && modules.includes('serials'))
				throw await stock(
					'Each device of this product has a serial number: ask the person for one number per device. Without them it can only be booked in WireStock.'
				);
			if (batch) lots = { lotCode: batch };
			if (serialNumbers) lots = { lotCodes: codes };
		} else if (kind) {
			const found = await prisma.lot.findMany({
				where: {
					productId: product.id,
					kind,
					code: { in: codes },
					stockItems: { some: { spaceId } },
				},
				select: { id: true },
				orderBy: { id: 'asc' },
			});
			if (found.length !== codes.length)
				throw await stock(
					kind === 'batch'
						? 'This space has no such batch of the product. This is what lies there.'
						: 'This space does not have all of these devices. This is what lies there.'
				);
			lots = batch
				? { lotId: found[0]!.id }
				: { lotIds: found.map((l) => l.id) };
		} else if (
			await prisma.stockItem.count({
				where: {
					productId: product.id,
					locationId: input.locationId,
					quantity: { gt: 0 },
					lot: { kind: 'serial' },
				},
			})
		)
			throw await stock(
				'Devices lie here: say with serialNumbers which ones. Ask the person.'
			);
		if (bestBefore && serialNumbers && type !== 'receive')
			throw new Refusal('With serialNumbers leave bestBefore out.');

		return {
			spaceId,
			type,
			productId: input.productId,
			locationId: input.locationId,
			toLocationId: input.toLocationId,
			quantity: String(input.quantity),
			unitId,
			...lots,
			expiresOn: bestBefore ? new Date(bestBefore) : null,
			projectId: input.project
				? await projectOf(spaceId, input.project)
				: null,
			note: input.note,
			clientName,
			onlyInStock: true,
		};
	}

	const stockRefusal = async (input: BookInput, message: string) => {
		const { items, more } = await toolsFor(user).get_stock({
			spaceId: input.spaceId,
			productId: (await productOf(input.productId)).id,
		});
		return new Refusal(message, { items, more });
	};

	return {
		async book_movement(input: BookInput, told: CallDetails) {
			const { spaceId } = input;
			told.type = input.type;
			told.quantity = input.quantity;
			await assertBookingRole(ctx, {
				spaceId,
				productId: input.productId,
			});
			const movementId = idOf(
				caller,
				'book_movement',
				input.idempotencyKey
			);
			try {
				const { movement, repeated } = await StockService.book(ctx, {
					movementId,
					...(await prepared(input, told)),
				});
				if (repeated) told.repeated = true;
				return { repeated, ...(await booked(movement)) };
			} catch (error) {
				const known = refusalOf(error);
				const before =
					known &&
					(await prisma.movement.findUnique({
						where: { id: movementId },
						include: StockService.movementInclude,
					}));
				// Booked then, whatever has changed since.
				if (before)
					throw new Refusal(
						KEY_USED,
						before.spaceId === spaceId
							? await booked(before)
							: undefined
					);
				if (
					error instanceof HttpError &&
					ABOUT_STOCK.has(error.reason ?? '')
				)
					throw await stockRefusal(input, known!.message);
				throw error;
			}
		},

		async add_to_shopping_list(input: ListInput, told: CallDetails) {
			const { spaceId, productId, quantity } = input;
			const text = input.name?.trim();
			told.quantity = quantity;
			await assertBookingRole(ctx, { spaceId, productId });
			await assertModule(prisma, spaceId, 'shopping');
			if (!productId === !text)
				throw new Refusal(
					'Give either productId, for a product of the catalog, or name, for anything else.'
				);
			const product = productId ? await productOf(productId) : null;
			told.product = product?.name ?? text!;
			if (quantity !== undefined) assertDecimals(quantity);
			let unit: string | null = null;
			let amount = quantity === undefined ? null : String(quantity);
			if (product && quantity !== undefined) {
				const entered = amountOf(
					product,
					(await activeModules(prisma, spaceId)).includes('units'),
					quantity,
					input.unit
				);
				told.unit = entered.unit;
				if (entered.factor)
					amount = toBase(
						new Prisma.Decimal(quantity),
						entered.factor
					).toString();
			} else if (input.unit) {
				if (product)
					throw new Refusal('Say how much: a unit needs a quantity.');
				unit =
					ShoppingService.KNOWN_UNITS.find((u) =>
						same(u, input.unit!.trim())
					) ?? null;
				if (!unit)
					throw new Refusal(
						'This unit is not known here. Use one of these, or none and say it in the name.',
						{ units: ShoppingService.KNOWN_UNITS }
					);
				told.unit = unit;
			}

			type Line = NonNullable<
				Awaited<ReturnType<typeof ShoppingService.findItem>>
			>;
			const shown = (line: Line) => ({
				name: line.name,
				quantity: line.quantity && Number(line.quantity),
				unit: line.productId ? (product?.baseUnit ?? null) : line.unit,
				automatic: line.source !== 'manual',
			});
			const id = idOf(
				caller,
				'add_to_shopping_list',
				input.idempotencyKey
			);
			/// The answer to a call whose key has added `before`.
			const again = (before: Line) => {
				const differs =
					before.spaceId !== spaceId ||
					before.productId !== (product?.id ?? null) ||
					(!product && before.name !== text) ||
					// A person may have changed it since.
					(before.revision === 1 &&
						(before.unit !== unit ||
							String(before.quantity) !== String(amount)));
				if (differs)
					throw new Refusal(
						KEY_USED,
						before.spaceId === spaceId
							? {
									name: before.name,
									quantity:
										before.quantity &&
										Number(before.quantity),
								}
							: undefined
					);
				told.repeated = true;
				return { added: true, repeated: true, ...shown(before) };
			};
			const before = await ShoppingService.findItem(id);
			if (before) return again(before);
			// shortcut: looks before it adds, so two different calls at the same
			// moment may both add, as two people in the web do.
			const there = await prisma.shoppingItem.findFirst({
				where: {
					spaceId,
					...OPEN,
					OR: [
						...(product ? [{ productId: product.id }] : []),
						{
							name: product?.name ?? text,
							...(product && { productId: null }),
						},
					],
				},
				orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
				include: { product: { select: { baseUnit: true } } },
			});
			// By the same call, a moment ago.
			if (there?.id === id) return again(there);
			if (there) {
				told.exists = true;
				return {
					added: false,
					repeated: false,
					...shown(there),
					unit: there.product?.baseUnit ?? there.unit,
				};
			}
			try {
				const line = await ShoppingService.add(ctx, {
					id,
					spaceId,
					productId: product?.id,
					name: product ? undefined : text,
					quantity: amount,
					unit,
					clientName,
					onlyNew: true,
				});
				return { added: true, repeated: false, ...shown(line) };
			} catch (error) {
				const winner = await ShoppingService.findItem(id);
				if (winner) return again(winner);
				throw error;
			}
		},
	};
}

const WORDS: Record<string, string> = {
	'A-FORBIDDEN':
		'The person may only look at this space, not book in it. Somebody who manages it can change that.',
	NOT_FOUND:
		'There is no such space or product, or the person has no access to it. Look it up again with the read tools; a new product is created in WireStock.',
	RATE_LIMIT:
		'Too many changes within a minute. Wait a minute, then repeat the call with the same idempotencyKey.',
	'WC-SUS':
		'This space is read-only at the moment, because of its WireCloud plan or organization. Its owner can change that in WireCloud.',
	MODULE_OFF:
		'The module this needs is switched off in this space (batches, serial numbers, projects or the shopping list). A manager can switch it on in the settings of the space.',
	NOT_ENOUGH:
		'There is not that much at this place. Ask the person what is right; wrong stock is corrected in WireStock.',
	NOT_TRACKED:
		'The batch or the serial numbers do not fit how this product is tracked.',
	WHOLE_NUMBER: 'Devices with serial numbers only come in whole numbers.',
	SERIAL_COUNT:
		'Quantity and serial numbers do not fit: each device needs exactly one number.',
	SERIAL_NOT_IN_STOCK: 'A named device does not lie at this place.',
	SERIAL_IN_STOCK:
		'A device with this serial number is in stock already, here or in another space. If it only lies elsewhere now, move it.',
	SERIAL_ISSUED:
		'A named device is handed out to a person. Its return is booked in WireStock first.',
	LOT_DATE:
		'This batch already has another best-before date. Ask the person which one is right; leave bestBefore out to take the known one.',
	PROJECT_CLOSED: 'This project is closed and takes no more goods.',
	PROJECT_GONE: 'This project does not exist any more.',
	[StockService.ID_TAKEN]: KEY_USED,
};

/// The refusal of a tool, policy or service in words for the chat, with the next
/// step; null for an error that is none.
export function refusalOf(error: unknown): Refusal | null {
	if (error instanceof Refusal) return error;
	const { code, reason, extra } = (
		error instanceof GraphQLError ? error.extensions : error
	) as { code?: unknown; reason?: unknown; extra?: object };
	if (!(error instanceof GraphQLError || error instanceof HttpError))
		return null;
	if (!code) return null;
	const key = [reason, (error as Error).message, code].find(
		(k): k is string => typeof k === 'string' && Object.hasOwn(WORDS, k)
	);
	// eslint-disable-next-line security/detect-object-injection -- own keys
	if (key) return new Refusal(WORDS[key]!, extra);
	return code === ErrorCodes.VALIDATION
		? new Refusal(
				'WireStock does not accept this. Check the values, or the person does it in WireStock.'
			)
		: null;
}
