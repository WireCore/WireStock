import { graphql } from '@wirestock/api-types';

export const mySettingsQuery = graphql(`
	query MySettings {
		mySettings {
			expiryDigest
			expiryDays
			overdueDevices
		}
	}
`);

export const updateMySettingsMutation = graphql(`
	mutation UpdateMySettings($input: UpdateMySettingsInput!) {
		updateMySettings(input: $input) {
			expiryDigest
			expiryDays
		}
	}
`);
