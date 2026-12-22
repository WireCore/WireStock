import { createAuthClient } from 'better-auth/vue';
import {
	organizationClient,
	twoFactorClient,
} from 'better-auth/client/plugins';
import { passkeyClient } from '@better-auth/passkey/client';
import { ssoClient } from '@better-auth/sso/client';

// Same origin: Vite proxies `/api` in development, the server serves it later.
export const authClient = createAuthClient({
	plugins: [
		twoFactorClient(),
		passkeyClient(),
		ssoClient(),
		organizationClient({ teams: { enabled: true } }),
	],
});
