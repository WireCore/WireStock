import type { AuditEntry } from './AuditService.js';
import type { ExportLocale } from './ExportService.js';
import type { Module } from './modules.js';

type Fields = Record<string, unknown>;
type Words = Record<string, string>;
type Entry = Pick<
	AuditEntry,
	| 'personId'
	| 'personName'
	| 'hidden'
	| 'targetKind'
	| 'targetName'
	| 'action'
	| 'before'
	| 'after'
> & { inviterName?: string };

/// The change log in words. `{x}` is the name of the target, `{role}`, `{team}`
/// and `{merged}` are values of the change.
const TEXTS: Record<
	ExportLocale,
	{
		quotes: [string, string];
		yes: string;
		no: string;
		days: [string, string];
		top: string;
		allCategories: string;
		goneAccount: string;
		otherPerson: string;
		on: string;
		off: string;
		/// The column "changed" where it is not the name of the target.
		subjects: Words;
		areas: Words;
		/// By kind and action; without one the changed fields are listed.
		actions: Words;
		fields: Words;
		/// Of a field that comes or goes as a whole.
		added: Words;
		removed: Words;
		image: [added: string, replaced: string, removed: string];
		linked: [added: string, replaced: string, removed: string];
		codeUnit: string;
		lotSupplier: string;
		sublocations: [string, string];
		invitedBy: string;
		deliveryNote: string;
		over: string;
		counts: Record<string, [string, string]>;
		/// Values with a fixed set of words, by field.
		values: Record<string, Words>;
		modules: Record<Module, string>;
	}
> = {
	de: {
		quotes: ['„', '“'],
		yes: 'ja',
		no: 'nein',
		days: ['Tag', 'Tage'],
		top: 'oberste Ebene',
		allCategories: 'alle Kategorien',
		goneAccount: 'Gelöschtes Konto',
		otherPerson: 'Andere Person',
		on: '{x} eingeschaltet',
		off: '{x} ausgeschaltet',
		subjects: {
			access: 'Zugriff',
			import: 'CSV-Import',
			draft: 'Bestellung',
			modules: 'Module',
			space: 'Einstellungen',
		},
		areas: {
			catalog: 'Stammdaten',
			locations: 'Orte',
			access: 'Rechte',
			settings: 'Einstellungen',
		},
		actions: {
			'product.create': 'Artikel angelegt',
			'product.delete': 'Artikel gelöscht',
			'product.merge': 'Mit {merged} zusammengeführt',
			'supplier.create': 'Lieferant angelegt',
			'supplier.delete': 'Lieferant gelöscht',
			'supplier.assign': 'Artikel {product} zugeordnet',
			'supplier.entry': 'Artikel {product}',
			'supplier.unassign': 'Artikel {product} nicht mehr zugeordnet',
			'supplier.prefer': 'Bevorzugt für den Artikel {product}',
			'customField.create': 'Eigenes Feld angelegt',
			'customField.delete': 'Eigenes Feld gelöscht',
			'order.create': 'Entwurf für {supplier} angelegt',
			'order.order': 'Bestellt bei {supplier}',
			'order.receive': 'Wareneingang gebucht',
			'order.close': 'Rest nicht mehr erwartet: {lines}',
			'order.reopen': 'Rest wieder erwartet: {lines}',
			'order.cancel': 'Bestellung storniert',
			'order.delete': 'Entwurf für {supplier} gelöscht',
			'project.create': 'Projekt angelegt',
			'project.close': 'Projekt abgeschlossen',
			'project.reopen': 'Projekt wieder geöffnet',
			'project.delete': 'Projekt gelöscht',
			'price.start': 'Startpreis gesetzt: {price}',
			'location.create': 'Ort angelegt',
			'location.delete': 'Ort gelöscht',
			'count.start': 'Inventur gestartet',
			'count.reopen': 'Inventur wieder geöffnet',
			'count.close': 'Inventur abgeschlossen',
			'count.cancel': 'Inventur abgebrochen',
			'user.add': '{x} als {role} hinzugefügt',
			'user.join': '{x} hat die Einladung als {role} angenommen',
			'user.remove': '{x}: Zugriff entzogen',
			'team.add': 'Team {x} als {role} hinzugefügt',
			'team.remove': 'Team {x}: Zugriff entzogen',
			'invite.invite': '{x} als {role} eingeladen',
			'invite.revoke': 'Einladung für {x} zurückgezogen',
			'member.add': '{x} als {role} in die Organisation aufgenommen',
			'member.join':
				'{x} hat die Einladung in die Organisation als {role} angenommen',
			'member.remove': '{x} aus der Organisation entfernt',
			'teamMember.add': '{x} in das Team {team} aufgenommen',
			'teamMember.remove': '{x} aus dem Team {team} entfernt',
			'space.create': 'Bereich angelegt',
		},
		fields: {
			name: 'Name',
			category: 'Kategorie',
			tags: 'Tags',
			baseUnit: 'Basiseinheit',
			manufacturer: 'Hersteller',
			manufacturerNumber: 'Herstellernummer',
			shelfLifeDays: 'Haltbarkeit',
			openedLifeDays: 'Haltbarkeit nach dem Öffnen',
			choices: 'Auswahlwerte',
			appliesTo: 'Gilt für',
			required: 'Pflichtfeld',
			customerNumber: 'Kundennummer',
			number: 'Nummer',
			customer: 'Kunde',
			note: 'Notiz',
			email: 'E-Mail für Bestellungen',
			leadTimeDays: 'Übliche Lieferzeit',
			orderNumber: 'Bestellnummer',
			price: 'Preis',
			'price.price': 'Durchschnittspreis',
			entryLeadTimeDays: 'Lieferzeit',
			tracking: 'Verfolgung',
			serial: 'Seriennummer',
			unit: 'Einheit',
			code: 'Code',
			minQuantity: 'Mindestbestand',
			reorderQuantity: 'Bestellmenge',
			defaultLocation: 'Standard-Ort',
			type: 'Art',
			movable: 'Beweglich',
			parent: 'Liegt in',
			mode: 'Modus',
			timezone: 'Zeitzone',
			'user.role': '{x}',
			'team.role': 'Team {x}',
			'member.role': '{x} in der Organisation',
		},
		added: { code: 'Code hinzugefügt', unit: 'Einheit hinzugefügt' },
		removed: { code: 'Code entfernt', unit: 'Einheit entfernt' },
		image: ['Bild hinzugefügt', 'Bild ersetzt', 'Bild entfernt'],
		linked: [
			'Mit der Produktdatenbank verknüpft',
			'Mit einem anderen Eintrag der Produktdatenbank verknüpft',
			'Verknüpfung mit der Produktdatenbank entfernt',
		],
		codeUnit: 'Einheit des Codes {x}',
		lotSupplier: 'Lieferant von {x}',
		sublocations: ['mit 1 Unterort', 'mit {n} Unterorten'],
		invitedBy: 'eingeladen von {x}',
		deliveryNote: 'Lieferschein {x}',
		over: 'mehr als bestellt: {x}',
		counts: {
			created: ['1 Artikel angelegt', '{n} Artikel angelegt'],
			completed: ['1 Artikel ergänzt', '{n} Artikel ergänzt'],
			added: ['1 Zeile hinzugefügt', '{n} Zeilen hinzugefügt'],
			set: ['1 Bestand gesetzt', '{n} Bestände gesetzt'],
			filled: [
				'1 Zeile nur mit Stammdaten',
				'{n} Zeilen nur mit Stammdaten',
			],
			locations: ['1 Ort angelegt', '{n} Orte angelegt'],
		},
		values: {
			role: {
				viewer: 'Betrachter',
				member: 'Mitglied',
				manager: 'Verwalter',
				admin: 'Admin',
				owner: 'Eigentümer',
			},
			mode: { household: 'Haushalt', business: 'Betrieb' },
			tracking: {
				none: 'keine',
				batch: 'nach Charge',
				serial: 'nach Seriennummer',
			},
			type: {
				room: 'Raum',
				fridge: 'Kühlschrank',
				freezer: 'Gefrierschrank',
				shelf: 'Regal',
				bin: 'Kiste',
				vehicle: 'Fahrzeug',
				warehouse: 'Lager',
				container: 'Behälter',
				other: 'Sonstiges',
			},
		},
		modules: {
			expiry: 'MHD und Erinnerungen',
			shopping: 'Einkaufsliste',
			minStock: 'Mindestbestand',
			units: 'Einheiten mit Umrechnung',
			inventory: 'Inventur',
			batches: 'Chargen',
			serials: 'Seriennummern',
			orders: 'Lieferanten und Bestellungen',
			projects: 'Projekte',
			assignments: 'Ausgabe an Personen',
			valuation: 'Bewertung',
		},
	},
	en: {
		quotes: ['“', '”'],
		yes: 'yes',
		no: 'no',
		days: ['day', 'days'],
		top: 'top level',
		allCategories: 'all categories',
		goneAccount: 'Deleted account',
		otherPerson: 'Someone else',
		on: '{x} switched on',
		off: '{x} switched off',
		subjects: {
			access: 'Access',
			import: 'CSV import',
			draft: 'Order',
			modules: 'Modules',
			space: 'Settings',
		},
		areas: {
			catalog: 'Master data',
			locations: 'Locations',
			access: 'Permissions',
			settings: 'Settings',
		},
		actions: {
			'product.create': 'Product created',
			'product.delete': 'Product deleted',
			'product.merge': 'Merged with {merged}',
			'supplier.create': 'Supplier created',
			'supplier.delete': 'Supplier deleted',
			'supplier.assign': 'Product {product} assigned',
			'supplier.entry': 'Product {product}',
			'supplier.unassign': 'Product {product} no longer assigned',
			'supplier.prefer': 'Preferred for the product {product}',
			'customField.create': 'Custom field created',
			'customField.delete': 'Custom field deleted',
			'order.create': 'Draft for {supplier} created',
			'order.order': 'Ordered from {supplier}',
			'order.receive': 'Goods receipt booked',
			'order.close': 'Rest no longer expected: {lines}',
			'order.reopen': 'Rest expected again: {lines}',
			'order.cancel': 'Order cancelled',
			'order.delete': 'Draft for {supplier} deleted',
			'project.create': 'Project created',
			'project.close': 'Project closed',
			'project.reopen': 'Project opened again',
			'project.delete': 'Project deleted',
			'price.start': 'Starting price set: {price}',
			'location.create': 'Location created',
			'location.delete': 'Location deleted',
			'count.start': 'Stock count started',
			'count.reopen': 'Stock count reopened',
			'count.close': 'Stock count closed',
			'count.cancel': 'Stock count cancelled',
			'user.add': '{x} added as {role}',
			'user.join': '{x} accepted the invitation as {role}',
			'user.remove': '{x}: access removed',
			'team.add': 'Team {x} added as {role}',
			'team.remove': 'Team {x}: access removed',
			'invite.invite': '{x} invited as {role}',
			'invite.revoke': 'Invitation for {x} withdrawn',
			'member.add': '{x} added to the organization as {role}',
			'member.join':
				'{x} accepted the invitation to the organization as {role}',
			'member.remove': '{x} removed from the organization',
			'teamMember.add': '{x} added to the team {team}',
			'teamMember.remove': '{x} removed from the team {team}',
			'space.create': 'Space created',
		},
		fields: {
			name: 'Name',
			category: 'Category',
			tags: 'Tags',
			baseUnit: 'Base unit',
			manufacturer: 'Manufacturer',
			manufacturerNumber: 'Manufacturer number',
			shelfLifeDays: 'Shelf life',
			openedLifeDays: 'Shelf life after opening',
			choices: 'Choices',
			appliesTo: 'Applies to',
			required: 'Required',
			customerNumber: 'Customer number',
			number: 'Number',
			customer: 'Customer',
			note: 'Note',
			email: 'E-mail for orders',
			leadTimeDays: 'Usual lead time',
			orderNumber: 'Order number',
			price: 'Price',
			'price.price': 'Average price',
			entryLeadTimeDays: 'Lead time',
			tracking: 'Tracking',
			serial: 'Serial number',
			unit: 'Unit',
			code: 'Code',
			minQuantity: 'Minimum stock',
			reorderQuantity: 'Reorder quantity',
			defaultLocation: 'Default location',
			type: 'Type',
			movable: 'Movable',
			parent: 'Is in',
			mode: 'Mode',
			timezone: 'Time zone',
			'user.role': '{x}',
			'team.role': 'Team {x}',
			'member.role': '{x} in the organization',
		},
		added: { code: 'Code added', unit: 'Unit added' },
		removed: { code: 'Code removed', unit: 'Unit removed' },
		image: ['Picture added', 'Picture replaced', 'Picture removed'],
		linked: [
			'Linked to the product database',
			'Linked to another entry of the product database',
			'Link to the product database removed',
		],
		codeUnit: 'Unit of the code {x}',
		lotSupplier: 'Supplier of {x}',
		sublocations: ['with 1 sub-location', 'with {n} sub-locations'],
		invitedBy: 'invited by {x}',
		deliveryNote: 'delivery note {x}',
		over: 'more than ordered: {x}',
		counts: {
			created: ['1 product created', '{n} products created'],
			completed: ['1 product completed', '{n} products completed'],
			added: ['1 line added', '{n} lines added'],
			set: ['1 stock amount set', '{n} stock amounts set'],
			filled: [
				'1 line with master data only',
				'{n} lines with master data only',
			],
			locations: ['1 location created', '{n} locations created'],
		},
		values: {
			role: {
				viewer: 'viewer',
				member: 'member',
				manager: 'manager',
				admin: 'admin',
				owner: 'owner',
			},
			mode: { household: 'Household', business: 'Business' },
			tracking: {
				none: 'none',
				batch: 'by batch',
				serial: 'by serial number',
			},
			type: {
				room: 'Room',
				fridge: 'Fridge',
				freezer: 'Freezer',
				shelf: 'Shelf',
				bin: 'Bin',
				vehicle: 'Vehicle',
				warehouse: 'Warehouse',
				container: 'Container',
				other: 'Other',
			},
		},
		modules: {
			expiry: 'Best-before dates and reminders',
			shopping: 'Shopping list',
			minStock: 'Minimum stock',
			units: 'Units with conversion',
			inventory: 'Stock counts',
			batches: 'Batches',
			serials: 'Serial numbers',
			orders: 'Suppliers and orders',
			projects: 'Projects',
			assignments: 'Issuing to people',
			valuation: 'Valuation',
		},
	},
};

/// An own entry only: a field may be called like something every object has.
const word = (words: Words | undefined, key: string) =>
	// eslint-disable-next-line security/detect-object-injection -- own entry
	words && Object.hasOwn(words, key) ? words[key] : undefined;

const isFields = (v: unknown): v is Fields =>
	typeof v === 'object' && v !== null && !Array.isArray(v);
/// `{amount, unit}`, for a unit of a product also with its `name`.
type Amount = { amount: string; unit: string; name?: string };
const isAmount = (v: unknown): v is Amount =>
	isFields(v) && 'amount' in v && 'unit' in v;

export const areaWord = (area: string, locale: ExportLocale) =>
	// eslint-disable-next-line security/detect-object-injection -- closed union
	word(TEXTS[locale].areas, area) ?? area;

/// Who made the change, what was changed, and how, in the caller's language.
/// Fields and actions without words are shown as they are stored.
export function auditWords(entry: Entry, locale: ExportLocale) {
	// eslint-disable-next-line security/detect-object-injection -- closed union
	const w = TEXTS[locale];
	const { targetKind: kind, action } = entry;
	// Without a prototype: only what was stored is a field.
	const own = (v: unknown) =>
		Object.assign(Object.create(null) as Fields, v ?? {});
	const [before, after] = [own(entry.before), own(entry.after)];
	const fields = [
		...new Set([...Object.keys(before), ...Object.keys(after)]),
	];
	const quote = (text: string) => w.quotes.join(text);
	const number = (n: unknown) =>
		new Intl.NumberFormat(locale, { maximumFractionDigits: 3 }).format(
			Number(n)
		);
	const euro = (price: unknown) =>
		new Intl.NumberFormat(locale, {
			style: 'currency',
			currency: 'EUR',
			maximumFractionDigits: 4,
		}).format(Number(price));
	const plural = ([one, many]: [string, string], n: unknown) =>
		n === 1 ? one : many.replace('{n}', number(n));
	const name = entry.targetName || w.goneAccount;

	function value(field: string, v: unknown): string {
		if (v == null || (Array.isArray(v) && !v.length))
			return field === 'parent'
				? w.top
				: field === 'appliesTo'
					? w.allCategories
					: '–';
		if (typeof v === 'boolean') return v ? w.yes : w.no;
		if (typeof v === 'number') {
			return /(Life|Time)Days$/.test(field)
				? `${number(v)} ${v === 1 ? w.days[0] : w.days[1]}`
				: number(v);
		}
		if (typeof v === 'string') {
			const fixed = Object.hasOwn(w.values, field);
			// eslint-disable-next-line security/detect-object-injection -- own entry
			return fixed ? (word(w.values[field], v) ?? v) : quote(v);
		}
		if (Array.isArray(v)) return v.map((x) => value(field, x)).join(', ');
		if (isAmount(v)) {
			const amount = `${number(v.amount)} ${v.unit}`;
			return v.name === undefined ? amount : `${v.name} = ${amount}`;
		}
		if (isFields(v) && 'price' in v && 'unit' in v)
			return `${euro(v.price)} / ${String(v.unit)}`;
		return JSON.stringify(v);
	}
	/// The value of a custom field (`toldValue`).
	function customText(v: unknown) {
		if (v == null) return '–';
		const { type, value: text } = v as { type: string; value: string };
		if (type === 'number') return number(text);
		if (type === 'boolean') return text === 'true' ? w.yes : w.no;
		return type === 'date'
			? new Intl.DateTimeFormat(locale, {
					dateStyle: 'medium',
					timeZone: 'UTC',
				}).format(new Date(text))
			: quote(text);
	}
	const fill = (text: string) =>
		text.replace(/\{(\w+)\}/g, (_, key: string) => {
			if (key === 'x') return name;
			// eslint-disable-next-line security/detect-object-injection -- our own texts
			const v = after[key] ?? before[key];
			return key === 'team' ? String(v) : value(key, v);
		});

	function change(field: string): string[] {
		// eslint-disable-next-line security/detect-object-injection -- own keys
		const [old, now] = [before[field], after[field]];
		const step = (words: [string, string, string]) =>
			words[old ? (now ? 1 : 2) : 0];
		if (field === 'image') return [step(w.image)];
		if (field === 'wcpdProductId') return [step(w.linked)];
		if (field === 'modules') {
			const [had, has] = [old, now].map((v) => (v ?? []) as string[]);
			const say = (text: string, m: string) =>
				text.replace('{x}', () => word(w.modules, m) ?? m);
			return [
				...has!
					.filter((m) => !had!.includes(m))
					.map((m) => say(w.on, m)),
				...had!
					.filter((m) => !has!.includes(m))
					.map((m) => say(w.off, m)),
			];
		}
		if (field === 'codeUnit') {
			const unit = (v: unknown) => value('', (v as Fields)?.unit);
			const code = String(((now ?? old) as Fields).code);
			return [
				`${w.codeUnit.replace('{x}', () => code)}: ${unit(old)} → ${unit(now)}`,
			];
		}
		if (field.startsWith('custom:')) {
			const told = (now ?? old) as Fields;
			return [
				`${String(told.field)}: ${customText(old)} → ${customText(now)}`,
			];
		}
		if (field === 'lotSupplier') {
			const supplier = (v: unknown) => value('', (v as Fields).supplier);
			const code = String((now as Fields).code);
			return [
				`${w.lotSupplier.replace('{x}', () => code)}: ${supplier(old)} → ${supplier(now)}`,
			];
		}
		const whole = old === undefined ? w.added : w.removed;
		if (old === undefined || now === undefined) {
			const label = word(whole, field);
			const v = now ?? old;
			if (label) {
				// A unit takes its codes along.
				return (Array.isArray(v) ? (v as unknown[]) : [v]).map(
					(x) =>
						`${label}: ${typeof x === 'string' ? x : value(field, x)}`
				);
			}
		}
		const label =
			word(w.fields, `${kind}.${field}`) ?? word(w.fields, field);
		// "20 → 30 Stück": the unit once, if it is the same.
		const from =
			isAmount(old) &&
			isAmount(now) &&
			!('name' in now) &&
			old.unit === now.unit
				? number(old.amount)
				: value(field, old);
		return [
			`${label ? fill(label) : field}: ${from} → ${value(field, now)}`,
		];
	}

	const what: string[] = [];
	const sentence = word(w.actions, `${kind}.${action}`);
	if (kind === 'import' && action === 'import') {
		for (const [key, forms] of Object.entries(w.counts)) {
			// eslint-disable-next-line security/detect-object-injection -- our own keys
			const n = after[key];
			if (typeof n === 'number' && n > 0) what.push(plural(forms, n));
		}
	} else if (sentence) {
		const { sublocations, invitedBy, deliveryNote, over } = after;
		const more = [
			sublocations && plural(w.sublocations, sublocations),
			invitedBy &&
				w.invitedBy.replace(
					'{x}',
					() => entry.inviterName || w.goneAccount
				),
			deliveryNote &&
				w.deliveryNote.replace('{x}', () => deliveryNote as string),
			over &&
				w.over.replace('{x}', () =>
					(over as Required<Amount>[])
						.map(
							(o) =>
								`${quote(o.name)} ${number(o.amount)} ${o.unit}`
						)
						.join(', ')
				),
		];
		what.push([fill(sentence), ...more].filter(Boolean).join(', '));
		// What the entry of the product says at this supplier.
		if (kind === 'supplier')
			what.push(...fields.filter((f) => f !== 'product').flatMap(change));
	} else {
		if (!['update', 'move'].includes(action)) what.push(action);
		what.push(...fields.flatMap(change));
	}

	const access = ['user', 'team', 'invite', 'member', 'teamMember'];
	const subject = access.includes(kind)
		? 'access'
		: kind === 'space' && fields.join() === 'modules'
			? 'modules'
			: kind === 'order' && !entry.targetName
				? 'draft'
				: kind;
	return {
		person: entry.hidden
			? w.otherPerson
			: entry.personId === null
				? 'WireCloud'
				: entry.personName || w.goneAccount,
		changed: word(w.subjects, subject) ?? name,
		what,
	};
}
