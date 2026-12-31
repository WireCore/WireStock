import type { CsvLine, NumberFormat } from './csvImport';
import type { ImportRow, PreviewRow } from './imports';

/// An import that was started: enough to send its lines again after a reload.
/// The server knows which of them it has carried out.
export type ImportDraft = {
	importId: string;
	startedAt: number;
	fileName: string;
	header: string[];
	/// The lines being sent, each with its cells and what the overview said.
	rows: { row: ImportRow; cells: CsvLine['cells']; seen: PreviewRow }[];
	/// Lines the person or an error left out.
	skipped: number;
	createLocations: boolean;
	locationId: string | null;
	numberFormat: NumberFormat | null;
	/// Missing in one of an older version.
	trackNew?: boolean;
};

/// Far below the 90 days the server remembers lines for.
const MAX_AGE = 7 * 86_400_000;

/// IndexedDB, because a file may be larger than localStorage allows.
async function store<T>(
	mode: IDBTransactionMode,
	work: (drafts: IDBObjectStore) => IDBRequest<T>
): Promise<T> {
	const opening = indexedDB.open('wirestock-import', 1);
	const db = await new Promise<IDBDatabase>((resolve, reject) => {
		opening.onupgradeneeded = () =>
			opening.result.createObjectStore('drafts');
		opening.onsuccess = () => resolve(opening.result);
		opening.onerror = () => reject(opening.error!);
	});
	try {
		return await new Promise<T>((resolve, reject) => {
			const tx = db.transaction('drafts', mode);
			const request = work(tx.objectStore('drafts'));
			tx.oncomplete = () => resolve(request.result);
			tx.onabort = () => reject(tx.error!);
		});
	} finally {
		db.close();
	}
}

/// `key` names the person and the space.
export async function loadDraft(key: string): Promise<ImportDraft | undefined> {
	const draft = await store(
		'readonly',
		(s) => s.get(key) as IDBRequest<ImportDraft | undefined>
	);
	if (!draft || Date.now() - draft.startedAt < MAX_AGE) return draft;
	await dropDraft(key);
	return undefined;
}
export const saveDraft = (key: string, draft: ImportDraft) =>
	store('readwrite', (s) => s.put(draft, key));
export const dropDraft = (key: string) =>
	store('readwrite', (s) => s.delete(key));
/// When signing out: nothing of the files stays in the browser.
export const dropDrafts = () => store('readwrite', (s) => s.clear());
