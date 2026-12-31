import type { ResultOf } from '@graphql-typed-document-node/core';
import { graphql } from '@wirestock/api-types';
import { i18n } from '../i18n';
import type { AssignmentRow } from './assignments';
import { gql } from './graphql';

/// Serial numbers in one booking, as the server has it.
export const MAX_SERIALS = 200;

export const devicesQuery = graphql(`
	query Devices(
		$spaceId: ID!
		$productId: ID
		$search: String
		$codes: [String!]
		$take: Int
	) {
		devices(
			spaceId: $spaceId
			productId: $productId
			search: $search
			codes: $codes
			take: $take
		) {
			devices {
				lot {
					id
					code
					kind
					expiresOn
				}
				product {
					id
					name
				}
				status
				assignment {
					...AssignmentFields
				}
				stockItem {
					id
					spaceId
					location {
						id
						name
						path {
							id
							name
						}
					}
				}
			}
			hasMore
			spaces {
				id
				name
			}
			total
			available
			elsewhere
			unnamed {
				id
				spaceId
				expiresOn
				quantity
				lot {
					id
					code
					kind
					expiresOn
				}
				location {
					id
					name
					path {
						id
						name
					}
				}
			}
		}
	}
`);
export type DeviceList = ResultOf<typeof devicesQuery>['devices'];
export type DeviceRow = DeviceList['devices'][number];

/// With all a booking dialog needs of the row.
export const deviceQuery = graphql(`
	query Device($spaceId: ID!, $lotId: ID!) {
		device(spaceId: $spaceId, lotId: $lotId) {
			lot {
				id
				code
				kind
				expiresOn
			}
			product {
				id
				name
				tracking
				imageUrl
			}
			status
			assignment {
				...AssignmentFields
			}
			stockItem {
				id
				spaceId
				expiresOn
				openedOn
				quantity
				needsReview
				updatedAt
				lot {
					id
					code
					kind
					expiresOn
				}
				product {
					id
					name
					category
					baseUnit
					tracking
					shelfLifeDays
					openedLifeDays
					units {
						id
						name
						factor
					}
				}
				location {
					id
					name
					path {
						id
						name
					}
				}
			}
		}
	}
`);

export const renameDeviceMutation = graphql(`
	mutation RenameDevice($spaceId: ID!, $lotId: ID!, $code: String!) {
		renameDevice(spaceId: $spaceId, lotId: $lotId, code: $code) {
			lot {
				id
				code
			}
		}
	}
`);

type Place = {
	spaceId: string;
	location: { name: string; path: readonly { name: string }[] };
};
type Spaces = readonly { id: string; name: string }[];

/// "Halle / Regal 1", in another space with its name before.
export function placeText(row: Place, spaceId: string, spaces: Spaces = []) {
	const other =
		row.spaceId !== spaceId && spaces.find((s) => s.id === row.spaceId);
	return [
		...(other ? [other.name] : []),
		...row.location.path.map((p) => p.name),
		row.location.name,
	].join(' / ');
}

type Whereabouts = {
	status: string;
	stockItem?: Place | null;
	assignment?: Pick<AssignmentRow, 'spaceId' | 'person'> | null;
};

/// Where a device is, as far as the person may know.
export function whereText(
	{ status, stockItem, assignment }: Whereabouts,
	spaceId: string,
	spaces: Spaces
): string {
	const { t } = i18n.global;
	if (stockItem) return placeText(stockItem, spaceId, spaces);
	if (status !== 'issued')
		return t(status === 'elsewhere' ? 'devices.elsewhere' : 'devices.gone');
	if (!assignment) return t('devices.issued');
	const other =
		assignment.spaceId !== spaceId &&
		spaces.find((s) => s.id === assignment.spaceId);
	const text = t('assignments.outTo', { name: assignment.person.name });
	return other ? `${text} (${other.name})` : text;
}

/// "SN 1 ist ausgegeben an Sophie Lange.", a sentence for any status.
export const isText = (
	device: Whereabouts & { lot: { code: string } },
	spaceId: string,
	spaces: Spaces
) =>
	i18n.global.t(`devices.is.${device.status}`, {
		code: device.lot.code,
		place: whereText(device, spaceId, spaces),
	});

export const sameCode = (a: string, b: string) =>
	a.trim().toLowerCase() === b.trim().toLowerCase();

/// Several numbers in one paste or code: one per line or comma.
export const splitCodes = (text: string) =>
	text
		.split(/[\r\n\t,;]+/)
		.map((c) => c.trim())
		.filter(Boolean);

/// What is wrong with the numbers of one booking.
export function codesProblem(list: string[]): string {
	const { t } = i18n.global;
	if (list.length > MAX_SERIALS)
		return t('devices.tooMany', { max: MAX_SERIALS });
	if (list.some((c, i) => list.findIndex((o) => sameCode(o, c)) !== i))
		return t('devices.twiceError');
	return list.some((c) => c.length > 64) ? t('devices.tooLong') : '';
}

/// What is wrong with a field for one number.
export function oneCodeProblem(text: string): string {
	const { t } = i18n.global;
	const list = splitCodes(text);
	if (!list.length) return t('devices.enterOne');
	return list.length > 1
		? t('devices.more', { n: list.length, all: 1 })
		: codesProblem(list);
}

/// Why numbers were refused: "SN 1 (Halle / Regal 1)" for each that is in stock
/// or handed out already, and those handed out, to offer their return.
export async function refusedText(
	reason: string | undefined,
	spaceId: string,
	productId: string | undefined,
	codes: string[]
): Promise<{ text: string; issued: AssignmentRow[] }> {
	const found =
		productId &&
		(await gql(devicesQuery, {
			spaceId,
			productId,
			codes: codes.slice(0, MAX_SERIALS),
			take: MAX_SERIALS,
		}).catch(() => null));
	const list = codes
		.map((code) => {
			const device =
				found &&
				found.devices.devices.find((d) => sameCode(d.lot.code, code));
			return device
				? `${device.lot.code} (${whereText(device, spaceId, found.devices.spaces)})`
				: code;
		})
		.join(', ');
	return {
		text: i18n.global.t(
			reason === 'SERIAL_ISSUED'
				? 'devices.areIssued'
				: 'devices.inStock',
			{ list }
		),
		issued: found
			? found.devices.devices.flatMap((d) => d.assignment ?? [])
			: [],
	};
}

/// What is left of such a refusal once one of the devices came back. `text` is
/// empty when that was the last one.
export async function stillRefused(
	back: AssignmentRow,
	codes: string[],
	issued: readonly AssignmentRow[],
	spaceId: string,
	productId: string | undefined
) {
	const left = codes.filter((c) => !sameCode(c, back.lot.code));
	return {
		codes: left,
		issued: issued.filter((a) => a.id !== back.id),
		text: left.length
			? (await refusedText('SERIAL_ISSUED', spaceId, productId, left))
					.text
			: '',
	};
}
