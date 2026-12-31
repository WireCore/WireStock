import { expect, test, type Page } from '@playwright/test';
import { ensureAdminSignedIn } from './helpers';

// Date `YYYY-MM-DD` in the default time zone of a space, which the dialogs use;
// this process (UTC) may be on another day.
function inDays(days: number): string {
	const today = new Intl.DateTimeFormat('sv', {
		timeZone: 'Europe/Berlin',
	}).format(new Date());
	const d = new Date(today);
	d.setUTCDate(d.getUTCDate() + days);
	return d.toISOString().slice(0, 10);
}

// A `YYYY-MM-DD` date as the German UI shows it (dd.mm.yyyy).
const german = (iso: string) =>
	new Intl.DateTimeFormat('de', {
		day: '2-digit',
		month: '2-digit',
		year: 'numeric',
		timeZone: 'UTC',
	}).format(new Date(iso));

async function createLocation(
	page: Page,
	name: string,
	parent: string,
	movable = false
) {
	await page.getByTestId('new-location').click();
	const dialog = page.getByRole('dialog');
	await dialog.getByLabel('Name').fill(name);
	if (parent)
		await dialog
			.getByLabel('Innerhalb von')
			.selectOption({ label: parent });
	if (movable)
		await dialog.getByText('Beweglicher Behälter', { exact: true }).click();
	await dialog.getByRole('button', { name: 'Ort anlegen' }).click();
	await expect(dialog).toHaveCount(0);
	await expect(page.getByRole('link', { name, exact: true })).toBeVisible();
}

test('household stock flow', async ({ page }) => {
	await ensureAdminSignedIn(page);

	// Unique, so reruns on the same database open this run's space.
	const space = `Zuhause ${Date.now()}`;
	await page.getByTestId('new-space').click();
	await page.getByLabel('Name').fill(space);
	await page.getByRole('button', { name: 'Bereich anlegen' }).click();
	// The card of this space is a link.
	await page.getByRole('main').getByRole('link', { name: space }).click();

	await createLocation(page, 'Küche', '');
	await createLocation(page, 'Kühlschrank', 'Küche');
	await createLocation(page, 'Kühltasche', 'Küche', true);

	// Receive 2 Milch into the fridge, best before in 2 days (inside the
	// default 3 days of "Läuft bald ab").
	await page.getByTestId('book-receive').click();
	await expect(page.getByTestId('product-search')).toBeFocused();
	await page.getByTestId('product-search').fill('Milch');
	await page.getByTestId('receive-new').click();
	await expect(page.getByTestId('product-name')).toHaveValue('Milch');
	await expect(page.getByTestId('quantity')).toBeFocused();
	await page
		.getByTestId('location')
		.selectOption({ label: 'Küche / Kühlschrank' });
	await page.getByTestId('quantity').fill('2');
	// The date field is one spin button per part; typing moves on by itself.
	await page
		.getByRole('group', { name: 'Haltbar bis' })
		.getByRole('spinbutton')
		.first()
		.click();
	await page.keyboard.type(german(inDays(2)).replace(/\D/g, ''));
	await page.getByTestId('book-submit').click();
	const row = page.locator('tbody tr', { hasText: 'Milch' });
	await expect(row).toContainText('2 Stück');
	await expect(row).toContainText(german(inDays(2)));
	// The timeline lists the milk.
	await expect(
		page.getByRole('region', { name: 'Läuft bald ab' })
	).toContainText('Milch');

	// Rice without a best-before date, for the expiring filter.
	await page.getByTestId('book-receive').click();
	await page.getByTestId('product-search').fill('Reis');
	await page.getByTestId('receive-new').click();
	await expect(page.getByTestId('product-name')).toHaveValue('Reis');
	await expect(page.getByTestId('quantity')).toBeFocused();
	await page
		.getByTestId('location')
		.selectOption({ label: 'Küche / Kühlschrank' });
	await page.getByTestId('quantity').fill('5');
	await page.getByTestId('book-submit').click();
	const rice = page.locator('tbody tr', { hasText: 'Reis' });
	await expect(rice).toContainText('5 Stück');

	// Consume 1 (the dialog starts at 1); Escape closes without booking.
	await row.getByRole('button', { name: 'Milch verbrauchen' }).click();
	const dialog = page.getByRole('dialog', { name: 'Verbrauchen' });
	await expect(dialog).toContainText('Vorhanden: 2 Stück');
	await page.keyboard.press('Escape');
	await expect(dialog).toHaveCount(0);
	await expect(row.getByTestId('consume')).toBeFocused();
	await row.getByTestId('consume').click();
	await expect(page.getByTestId('quantity')).toBeFocused();
	await expect(page.getByTestId('quantity')).toHaveValue('1');
	await page.getByTestId('book-submit').click();
	await expect(row).toContainText('1 Stück');
	await expect(row).not.toContainText('2 Stück');

	// The expiring filter keeps the milk and hides the rice.
	// The checkbox label takes the click (the input is visually hidden).
	const expiring = page.locator('label', {
		has: page.getByTestId('expiring'),
	});
	await expiring.click();
	await expect(page.getByTestId('expiring')).toBeChecked();
	await expect(row).toBeVisible();
	await expect(rice).toHaveCount(0);
	await expiring.click();
	await expect(rice).toBeVisible();

	// History lists both movements.
	await page.getByRole('link', { name: 'Verlauf', exact: true }).click();
	const history = page.locator('tbody tr');
	await expect(
		history.filter({ hasText: 'Eingelagert' }).filter({ hasText: 'Milch' })
	).toContainText('2 Stück');
	await expect(
		history.filter({ hasText: 'Verbraucht' }).filter({ hasText: 'Milch' })
	).toContainText('\u22121 Stück');
	await page.getByRole('link', { name: 'Bestand', exact: true }).click();

	// Move 1 Milch into the bag.
	await row.getByTestId('more').click();
	await page.getByRole('menuitem', { name: 'Verschieben' }).click();
	await page
		.getByTestId('to-location')
		.selectOption({ label: 'Küche / Kühltasche' });
	await page.getByTestId('quantity').fill('1');
	await page.getByTestId('book-submit').click();
	await expect(row).toContainText('Kühltasche');

	// Move the bag to the top level; the milk stays in it.
	const bag = page.getByRole('link', { name: 'Kühltasche', exact: true });
	await expect(bag).toHaveCSS('padding-left', '52px'); // below Küche
	await page
		.getByRole('button', { name: 'Kühltasche samt Inhalt verschieben' })
		.click();
	await page
		.getByTestId('move-target')
		.selectOption({ label: 'Oberste Ebene' });
	await page.getByTestId('move-confirm').click();
	await expect(page.getByTestId('move-target')).toHaveCount(0);
	await expect(bag).toHaveCSS('padding-left', '36px'); // top level now
	await expect(row).toContainText('Kühltasche');
	await expect(row).toContainText('1 Stück');
	await expect(row).not.toContainText('2 Stück');
	await page.getByRole('link', { name: 'Verlauf', exact: true }).click();
	await expect(
		history.filter({ hasText: 'Behälter verschoben' })
	).toBeVisible();

	// The location page: path, only the stock below this place.
	await page.getByRole('link', { name: 'Kühlschrank', exact: true }).click();
	await expect(page).toHaveURL(/\/locations\//);
	const path = page.getByRole('navigation', { name: 'Pfad' });
	await expect(path.getByRole('link', { name: space })).toBeVisible();
	await expect(path.getByRole('link', { name: 'Küche' })).toBeVisible();
	await expect(rice).toBeVisible();
	// The bag is no longer below the kitchen.
	const inBag = row.filter({ hasText: 'Kühltasche' });
	await expect(inBag).toHaveCount(0);
	// A place with stock cannot be deleted.
	await page.getByTestId('edit-location').click();
	const edit = page.getByRole('dialog');
	await edit.getByRole('button', { name: 'Löschen' }).click();
	await expect(edit.getByText('Der Ort hat noch Bestand')).toBeVisible();
	await edit.getByRole('button', { name: 'Abbrechen' }).click();
	await page.getByRole('link', { name: 'Alle Orte' }).click();
	await expect(inBag).toBeVisible();

	// An empty one is deleted after a confirmation.
	await createLocation(page, 'Abstellraum', '');
	await page.getByRole('link', { name: 'Abstellraum', exact: true }).click();
	await page.getByTestId('edit-location').click();
	await page.getByRole('button', { name: 'Löschen' }).click();
	const confirm = page.getByRole('alertdialog');
	await expect(confirm).toContainText(
		'Abstellraum mit allen Unterorten löschen?'
	);
	await confirm.getByRole('button', { name: 'Löschen' }).click();
	await expect(
		page.getByRole('link', { name: 'Abstellraum', exact: true })
	).toHaveCount(0);
});

test('units and minimum stock flow', async ({ page }) => {
	await ensureAdminSignedIn(page);
	// A business space starts with units and minimum stock switched on.
	const space = `Lager ${Date.now()}`;
	await page.getByTestId('new-space').click();
	await page.getByLabel('Name').fill(space);
	await page
		.getByTestId('space-form')
		.getByText('Betrieb', { exact: true })
		.click();
	await page.getByRole('button', { name: 'Bereich anlegen' }).click();
	await page.getByRole('main').getByRole('link', { name: space }).click();
	await createLocation(page, 'Halle', '');

	// The product comes into being with its first booking.
	await page.getByTestId('book-receive').click();
	await page.getByTestId('product-search').fill('Schrauben');
	await page.getByTestId('receive-new').click();
	await page.getByTestId('location').selectOption({ label: 'Halle' });
	await page.getByTestId('quantity').fill('1');
	await page.getByTestId('book-submit').click();
	const row = page.locator('tbody tr', { hasText: 'Schrauben' });
	await expect(row).toContainText('1 Stück');

	// Two units, the second one as a multiple of the first.
	await page.getByRole('link', { name: 'Katalog', exact: true }).click();
	await page.getByRole('button', { name: 'Schrauben', exact: true }).click();
	const units = page.getByTestId('product-units');
	await units.getByTestId('unit-name').fill('Packung');
	await units.getByTestId('unit-contains').fill('12');
	await units.getByTestId('unit-add').click();
	await expect(units.locator('tbody tr')).toHaveCount(2);
	await units.getByTestId('unit-name').fill('Karton');
	await units.getByTestId('unit-contains').fill('10');
	await units.getByTestId('unit-inner').selectOption({ label: 'Packung' });
	await expect(units.getByTestId('unit-sum')).toHaveText(
		'Entspricht 120 Stück.'
	);
	await units.getByTestId('unit-add').click();
	await expect(
		units.locator('tbody tr', { hasText: 'Karton' })
	).toContainText('10 Packungen, 120 Stück');

	// The minimum, what to buy and where it belongs.
	await page.getByTestId('min-quantity').fill('200');
	await page.getByTestId('reorder-quantity').fill('2');
	await page.getByTestId('reorder-unit').selectOption({ label: 'Karton' });
	await expect(page.getByTestId('product-setting')).toContainText(
		'Entspricht 240 Stück.'
	);
	await page.getByTestId('default-location').selectOption({ label: 'Halle' });
	await page.getByTestId('save').click();
	await expect(page.getByTestId('product-setting')).toHaveCount(0);

	// 1 is below the minimum already; the receipt takes the entry away.
	const entry = page.getByTestId('shopping-item');
	await page.getByRole('link', { name: 'Einkaufsliste' }).click();
	await expect(entry).toContainText('1 Stück da, mindestens 200');
	await page.getByTestId('book-receive').click();
	await page.getByTestId('product-search').fill('Schrauben');
	await page.getByTestId('product-option').click();
	await expect(page.getByTestId('location')).toHaveValue(/.+/);
	await page.getByTestId('quantity').fill('2');
	await page.getByTestId('quantity-unit').selectOption({ label: 'Karton' });
	await expect(page.getByRole('dialog')).toContainText(
		'2 Karton sind 240 Stück.'
	);
	await page.getByTestId('book-submit').click();
	await expect(page.getByText('Die Einkaufsliste ist leer')).toBeVisible();

	await page.getByRole('link', { name: 'Verlauf', exact: true }).click();
	await expect(
		page.locator('tbody tr', { hasText: 'Eingelagert' }).first()
	).toContainText('2 Karton (240 Stück)');

	// Below the minimum again: 241 - 60 = 181.
	await page.getByRole('link', { name: 'Bestand', exact: true }).click();
	await row.getByTestId('consume').click();
	await page.getByTestId('quantity').fill('5');
	await page.getByTestId('quantity-unit').selectOption({ label: 'Packung' });
	await page.getByTestId('book-submit').click();
	await expect(row).toContainText('181 Stück');
	await page.getByRole('link', { name: 'Einkaufsliste' }).click();
	await expect(entry).toContainText('181 Stück da, mindestens 200');
	await expect(entry).toContainText('automatisch');
	await expect(entry).toContainText('240 Stück');
	const reorder = page.getByTestId('reorder');
	await expect(reorder).toContainText('181 von mindestens 200 Stück');
	await expect(reorder).toContainText('Steht schon auf der Einkaufsliste');
	await expect(reorder.getByTestId('reorder-amount')).toHaveValue('2');
	await expect(reorder.getByTestId('reorder-tick')).toHaveCount(0);

	// On a phone the amount is in view, and no tab makes the page scroll
	// sideways: the strip scrolls inside itself to the current tab.
	await page.setViewportSize({ width: 390, height: 844 });
	await expect(reorder.getByTestId('reorder-amount')).toBeInViewport({
		ratio: 1,
	});
	const strip = page.getByRole('navigation', { name: space });
	for (const name of await strip.getByRole('link').allTextContents()) {
		const tab = strip.getByRole('link', { name, exact: true });
		await tab.click();
		await expect(tab).toHaveAttribute('aria-current', 'page');
		await page.waitForLoadState('networkidle');
		await expect(tab).toBeInViewport({ ratio: 1 });
		expect(
			await page.evaluate(() => document.documentElement.scrollWidth),
			name
		).toBe(390);
	}
});

test('opened packs flow', async ({ page }) => {
	await ensureAdminSignedIn(page);
	const space = `Haushalt ${Date.now()}`;
	await page.getByTestId('new-space').click();
	await page.getByLabel('Name').fill(space);
	await page.getByRole('button', { name: 'Bereich anlegen' }).click();
	await page.getByRole('main').getByRole('link', { name: space }).click();
	await createLocation(page, 'Kühlschrank', '');
	await page.getByTestId('book-receive').click();
	await page.getByTestId('product-search').fill('Joghurt');
	await page.getByTestId('receive-new').click();
	await page.getByTestId('location').selectOption({ label: 'Kühlschrank' });
	await page.getByTestId('quantity').fill('4');
	await page
		.getByRole('group', { name: 'Haltbar bis' })
		.getByRole('spinbutton')
		.first()
		.click();
	await page.keyboard.type(german(inDays(10)).replace(/\D/g, ''));
	await page.getByTestId('book-submit').click();
	const rows = page.locator('tbody tr', { hasText: 'Joghurt' });
	await expect(rows).toHaveCount(1);

	// On a phone: the row stacks, its controls are big enough to touch.
	await page.setViewportSize({ width: 390, height: 844 });
	const wide = () =>
		page.evaluate(() => document.documentElement.scrollWidth);
	await expect(rows.getByTestId('more')).toBeInViewport({ ratio: 1 });
	for (const id of ['consume', 'more']) {
		const box = await rows.getByTestId(id).boundingBox();
		expect(box!.height, id).toBeGreaterThanOrEqual(44);
		expect(box!.width, id).toBeGreaterThanOrEqual(44);
	}
	expect(await wide()).toBe(390);

	// The product has no days yet: 3 are entered and kept for the next time.
	await rows.getByTestId('more').click();
	const open = page.getByRole('menuitem', { name: 'Als geöffnet markieren' });
	await expect(open).toHaveCSS('height', '44px');
	await open.click();
	const dialog = page.getByRole('dialog');
	await expect(dialog).toContainText(`Es bleibt beim ${german(inDays(10))}.`);
	await page.getByTestId('opened-days').fill('3');
	await expect(dialog).toContainText(
		`Neues Datum: ${german(inDays(3))}, das frühere der beiden gilt.`
	);
	await expect(dialog).toContainText(
		'Die übrigen 3 Stück bleiben ungeöffnet.'
	);
	await dialog
		.locator('label', { has: page.getByTestId('save-days') })
		.click();
	expect(await wide()).toBe(390);
	await page.getByTestId('book-submit').click();
	await expect(dialog).toHaveCount(0);
	await expect(rows).toHaveCount(2);
	const opened = rows.filter({ hasText: 'geöffnet' });
	await expect(opened).toContainText('1 Stück');
	await expect(opened).toContainText(german(inDays(3)));
	await expect(opened).toContainText(
		`geöffnet ${german(inDays(0)).slice(0, 6)}`
	);
	expect(await wide()).toBe(390);
	// Stacked, but still a table; the timeline's last date stays inside.
	await expect(opened.getByRole('cell')).toHaveCount(6);
	const axis = page.getByTestId('timeline-axis');
	const right = async (l: typeof axis) => {
		const box = (await l.boundingBox())!;
		return box.x + box.width;
	};
	expect(await right(axis.locator('span').last())).toBeLessThanOrEqual(
		(await right(axis)) + 0.5
	);

	// The next one comes with the days, and joins the opened row.
	const unopened = rows.filter({ hasNotText: 'geöffnet' });
	await unopened.getByTestId('more').click();
	await page
		.getByRole('menuitem', { name: 'Als geöffnet markieren' })
		.click();
	await expect(page.getByTestId('opened-days')).toHaveValue('3');
	await expect(dialog).toContainText('Vorschlag aus dem Artikel.');
	await page.getByTestId('book-submit').click();
	await expect(opened).toContainText('2 Stück');
	await expect(rows).toHaveCount(2);
	await page.setViewportSize({ width: 1280, height: 720 });
	await page.getByRole('link', { name: 'Verlauf', exact: true }).click();
	await expect(
		page.locator('tbody tr', { hasText: 'Geöffnet' }).first()
	).toContainText('1 Stück');
	await page.getByRole('link', { name: 'Katalog', exact: true }).click();
	await page.getByRole('button', { name: 'Joghurt', exact: true }).click();
	await expect(page.getByTestId('opened-life-days')).toHaveValue('3');
});

test('catalog care flow', async ({ page }) => {
	await ensureAdminSignedIn(page);
	const space = `Vorrat ${Date.now()}`;
	await page.getByTestId('new-space').click();
	await page.getByLabel('Name').fill(space);
	await page.getByRole('button', { name: 'Bereich anlegen' }).click();
	await page.getByRole('main').getByRole('link', { name: space }).click();
	await createLocation(page, 'Regal', '');
	await createLocation(page, 'Keller', '');
	// Unique: the catalog belongs to the person, not to the space.
	const run = String(Date.now()).slice(-6);
	const [keep, drop, other] = ['Milch', 'Vollmilch', 'Reis'].map(
		(name) => `${name} ${run}`
	) as [string, string, string];
	for (const [name, quantity] of [
		[keep, '4'],
		[drop, '2'],
		[other, '1'],
	] as const) {
		await page.getByTestId('book-receive').click();
		await page.getByTestId('product-search').fill(name);
		await page.getByTestId('receive-new').click();
		await page.getByTestId('location').selectOption({ label: 'Regal' });
		await page.getByTestId('quantity').fill(quantity);
		await page.getByTestId('book-submit').click();
		await expect(page.getByRole('dialog')).toHaveCount(0);
	}
	const rows = page.locator('tbody tr');
	const bar = page.getByTestId('action-bar');
	const dialog = page.getByRole('dialog');

	// All rows by the tick in the header; the filter ends the selection.
	const all = page.locator('thead label');
	await all.click();
	await expect(bar).toContainText('3 ausgewählt');
	await page.locator('label', { has: page.getByTestId('expiring') }).click();
	await expect(bar).toHaveCount(0);
	await page.locator('label', { has: page.getByTestId('expiring') }).click();
	await expect(rows).toHaveCount(3);
	await all.click();
	await page.getByTestId('bulk-open-move').click();
	await page.getByTestId('bulk-target').selectOption({ label: 'Keller' });
	await page.getByTestId('bulk-move').click();
	await expect(page.getByText('3 Positionen verschoben.')).toBeVisible();
	await expect(rows.filter({ hasText: 'Keller' })).toHaveCount(3);
	await expect(bar).toHaveCount(0);

	// On a phone the ticks, the bar and its buttons are big enough to touch.
	await page.setViewportSize({ width: 390, height: 844 });
	const wide = () =>
		page.evaluate(() => document.documentElement.scrollWidth);
	await rows.first().locator('label').click();
	await expect(bar).toContainText('1 ausgewählt');
	await page
		.locator('label', { has: page.getByTestId('select-all') })
		.click();
	await expect(bar).toContainText('3 ausgewählt');
	const targets = [
		rows.first().locator('label'),
		...(await bar.getByRole('button').all()),
	];
	expect(targets).toHaveLength(6);
	for (const target of targets) {
		// Not the bounding box: the bar grows while it opens.
		const [width, height] = await target.evaluate((e) => [
			(e as HTMLElement).offsetWidth,
			(e as HTMLElement).offsetHeight,
		]);
		expect(height).toBeGreaterThanOrEqual(44);
		expect(width).toBeGreaterThanOrEqual(44);
	}
	for (const button of await bar.getByRole('button').all())
		await expect(button).toBeInViewport({ ratio: 1 });
	expect(await wide()).toBe(390);
	// The last row can be scrolled out from behind the bar.
	await page.evaluate(() => scrollTo(0, document.body.scrollHeight));
	const last = (await rows.last().boundingBox())!;
	expect(last.y + last.height).toBeLessThanOrEqual(
		(await bar.boundingBox())!.y
	);

	await page.getByTestId('bulk-open-edit').click();
	await expect(dialog).toContainText('3 Artikel bearbeiten');
	expect(await wide()).toBe(390);
	await page.getByTestId('bulk-category').fill(`Vorrat ${run}`);
	await page.getByTestId('bulk-save').click();
	await expect(dialog).toHaveCount(0);

	// Merge: the stock comes together under the name that stays.
	await page.setViewportSize({ width: 1280, height: 720 });
	await page.getByRole('link', { name: 'Katalog', exact: true }).click();
	// The name of the button ends with the category.
	await page
		.getByRole('button', { name: `${keep} Vorrat ${run}`, exact: true })
		.click();
	await expect(page.getByLabel('Kategorie')).toHaveValue(`Vorrat ${run}`);
	// Typed and not saved: asked before the form goes away.
	await page.getByLabel('Kategorie').fill('Vertippt');
	await page.getByTestId('merge').click();
	await page.getByRole('button', { name: 'Verwerfen' }).click();
	await expect(page.getByLabel('Kategorie')).toHaveValue(`Vorrat ${run}`);
	await page.getByTestId('merge-search').fill(drop);
	await expect(page.getByTestId('pick-option')).toHaveCount(1);
	await page.getByTestId('pick-option').click();
	await expect(
		dialog.getByRole('radio', { name: keep }).first()
	).toBeFocused();
	await expect(page.getByTestId('merge-result')).toContainText(
		`Ergebnis: ${keep}`
	);
	await expect(page.getByTestId('merge-result')).toContainText('6 Stück');
	await page.getByTestId('merge-confirm').click();
	await expect(dialog).toHaveCount(0);
	await expect(page.getByRole('button', { name: drop })).toHaveCount(0);
	await page.getByRole('link', { name: 'Bestand', exact: true }).click();
	await expect(rows).toHaveCount(2);
	await expect(rows.filter({ hasText: keep })).toContainText('6 Stück');
});
