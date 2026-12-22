import { beforeEach, vi } from 'vitest';

// In-memory stand-ins for expo-secure-store and the expo-sqlite kv-store.
const secure = new Map<string, string>();
const kv = new Map<string, string>();

vi.mock('expo-secure-store', () => ({
	getItemAsync: async (key: string) => secure.get(key) ?? null,
	setItemAsync: async (key: string, value: string) => {
		secure.set(key, value);
	},
	deleteItemAsync: async (key: string) => {
		secure.delete(key);
	},
}));

vi.mock('expo-sqlite/kv-store', () => ({
	default: {
		getItemSync: (key: string) => kv.get(key) ?? null,
		setItemSync: (key: string, value: string) => kv.set(key, value),
		removeItemSync: (key: string) => kv.delete(key),
		getItem: async (key: string) => kv.get(key) ?? null,
		setItem: async (key: string, value: string) => {
			kv.set(key, value);
		},
		removeItem: async (key: string) => {
			kv.delete(key);
		},
	},
}));

// In-memory stand-in for expo-notifications (local scheduling only).
const scheduled = new Map<string, unknown>();
let permission = 'undetermined';

vi.mock('expo-notifications', () => ({
	PermissionStatus: { GRANTED: 'granted' },
	SchedulableTriggerInputTypes: { DATE: 'date' },
	AndroidImportance: { DEFAULT: 3 },
	setNotificationChannelAsync: async () => null,
	getPermissionsAsync: async () => ({ status: permission }),
	requestPermissionsAsync: async () => ({
		status: permission === 'denied' ? 'denied' : 'granted',
	}),
	getAllScheduledNotificationsAsync: async () =>
		[...scheduled].map(([identifier, request]) => ({
			...(request as object),
			identifier,
		})),
	scheduleNotificationAsync: async (request: { identifier: string }) => {
		scheduled.set(request.identifier, request);
		return request.identifier;
	},
	cancelScheduledNotificationAsync: async (id: string) => {
		scheduled.delete(id);
	},
}));

/// Test hook: the permission the fake system reports.
(
	globalThis as { setNotificationPermission?: (s: string) => void }
).setNotificationPermission = (status) => {
	permission = status;
};

beforeEach(() => {
	secure.clear();
	kv.clear();
	scheduled.clear();
	permission = 'undetermined';
});
