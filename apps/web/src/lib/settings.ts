import { graphql } from '@wirestock/api-types';

export const mySettingsQuery = graphql(`
	query MySettings {
		mySettings {
			expiryDigest
			expiryDays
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
