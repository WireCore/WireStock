import { DatabaseSync, type SQLInputValue } from 'node:sqlite';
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

// expo-sqlite over Node's SQLite: the real SQL runs, files live in memory.
const databases = new Map<string, DatabaseSync>();

vi.mock('expo-sqlite', () => ({
	defaultDatabaseDirectory: '/SQLite',
	openDatabaseSync: (name: string) => {
		const db = databases.get(name) ?? new DatabaseSync(':memory:');
		databases.set(name, db);
		files.set(`file:///SQLite/${name}`, 1);
		let open = true;
		const use = () => {
			if (!open) throw new Error('Access to closed resource');
			return db;
		};
		const file = {
			execSync: (sql: string) => use().exec(sql),
			runSync: (sql: string, ...params: SQLInputValue[]) =>
				use()
					.prepare(sql)
					.run(...params),
			getAllSync: (sql: string, ...params: SQLInputValue[]) =>
				use()
					.prepare(sql)
					.all(...params),
			getFirstSync: (sql: string, ...params: SQLInputValue[]) =>
				use()
					.prepare(sql)
					.get(...params) ?? null,
			withTransactionSync: (task: () => void) => {
				file.execSync('BEGIN');
				try {
					task();
					file.execSync('COMMIT');
				} catch (error) {
					file.execSync('ROLLBACK');
					throw error;
				}
			},
			closeSync: () => {
				open = false;
			},
		};
		return file;
	},
	deleteDatabaseSync: (name: string) => {
		if (!files.delete(`file:///SQLite/${name}`))
			throw new Error('Database not found');
		databases.delete(name);
	},
}));

// In-memory stand-in for expo-file-system: sizes by URI.
const files = new Map<string, number>();

vi.mock('expo-file-system', () => {
	const join = (parts: (string | { uri: string })[]) =>
		parts.map((p) => (typeof p === 'string' ? p : p.uri)).join('/');
	class File {
		uri: string;
		constructor(...parts: (string | { uri: string })[]) {
			this.uri = join(parts);
		}
		get name() {
			return this.uri.split('/').at(-1)!;
		}
		get exists() {
			// As on Android: the databases lie where it may not look.
			return (
				!this.uri.startsWith('file:///SQLite/') && files.has(this.uri)
			);
		}
		get size() {
			return files.get(this.uri) ?? 0;
		}
		delete() {
			if (!files.delete(this.uri)) throw new Error('No such file');
		}
		static async downloadFileAsync(
			url: string,
			to: File,
			{ headers }: { headers: Record<string, string> }
		) {
			const res = await fetch(url, { headers });
			if (!res.ok) throw new Error(`UnableToDownload ${res.status}`);
			files.set(to.uri, (await res.arrayBuffer()).byteLength);
			return to;
		}
	}
	class Directory {
		uri: string;
		constructor(...parts: (string | { uri: string })[]) {
			this.uri = join(parts);
		}
		create() {
			files.set(this.uri, 0);
		}
		get exists() {
			return files.has(this.uri);
		}
		delete() {
			for (const uri of files.keys())
				if (uri === this.uri || uri.startsWith(`${this.uri}/`))
					files.delete(uri);
		}
		list() {
			return [...files.keys()]
				.filter((uri) => uri.startsWith(`${this.uri}/`))
				.map((uri) => new File(uri));
		}
	}
	return { File, Directory, Paths: { cache: { uri: 'file:///cache' } } };
});

/// Test hook: the files on the fake device.
(globalThis as { deviceFiles?: Map<string, number> }).deviceFiles = files;
/// Test hook: what the fake kv-store holds.
(globalThis as { deviceStore?: Map<string, string> }).deviceStore = kv;

// A build of its own with an Expo project; tests change it with vi.spyOn.
vi.mock('expo', () => ({ isRunningInExpoGo: () => false }));
vi.mock('expo-constants', () => ({
	default: { expoConfig: { extra: { eas: { projectId: 'p1' } } } },
}));

// In-memory stand-in for expo-notifications.
const scheduled = new Map<string, unknown>();
let permission = 'undetermined';

vi.mock('expo-notifications', () => ({
	PermissionStatus: { GRANTED: 'granted' },
	SchedulableTriggerInputTypes: {
		DATE: 'date',
		TIME_INTERVAL: 'timeInterval',
	},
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
	getExpoPushTokenAsync: async () => ({ data: 'ExponentPushToken[x]' }),
	setAutoServerRegistrationEnabledAsync: async () => undefined,
	unregisterForNotificationsAsync: async () => undefined,
	getPresentedNotificationsAsync: async () => [],
	dismissNotificationAsync: async () => undefined,
	getLastNotificationResponse: () => null,
	clearLastNotificationResponse: () => undefined,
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
	databases.clear();
	files.clear();
	scheduled.clear();
	permission = 'undetermined';
});
