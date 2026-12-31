import type { ResultOf } from '@graphql-typed-document-node/core';
import { graphql } from '@wirestock/api-types';
import { i18n } from '../i18n';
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

/// Where a device is, as far as the person may know.
export const whereText = (
	device: { status: string; stockItem?: Place | null },
	spaceId: string,
	spaces: Spaces
) =>
	device.stockItem
		? placeText(device.stockItem, spaceId, spaces)
		: i18n.global.t(
				device.status === 'elsewhere'
					? 'devices.elsewhere'
					: 'devices.gone'
			);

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

/// "SN 1 (Halle / Regal 1)" for each number that is in stock already.
export async function takenText(
	spaceId: string,
	productId: string | undefined,
	codes: string[]
): Promise<string> {
	const found =
		productId &&
		(await gql(devicesQuery, {
			spaceId,
			productId,
			codes: codes.slice(0, MAX_SERIALS),
			take: MAX_SERIALS,
		}).catch(() => null));
	return codes
		.map((code) => {
			const device =
				found &&
				found.devices.devices.find((d) => sameCode(d.lot.code, code));
			return device
				? `${device.lot.code} (${whereText(device, spaceId, found.devices.spaces)})`
				: code;
		})
		.join(', ');
}
