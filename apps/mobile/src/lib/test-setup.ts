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

beforeEach(() => {
	secure.clear();
	kv.clear();
});
