export const de = {
	'connect.title': 'WireStock verbinden',
	'connect.text':
		'Melde dich im Browser bei deinem WireStock an, um diese App zu verbinden.',
	'connect.server': 'Server: {server}',
	'connect.noServer': 'Kein Server eingestellt.',
	'connect.button': 'Verbinden',
	'connect.cancelled': 'Abgebrochen.',
	'connect.invalid': 'Ungültige Antwort vom Server.',
	'connect.failed': 'Verbinden fehlgeschlagen ({code}).',
	'home.title': 'Bereiche',
	'settings.title': 'Einstellungen',
	'settings.open': 'Einstellungen öffnen',
	'settings.server': 'Server',
	'settings.serverHelp':
		'Adresse deines WireStock, z. B. https://lager.example.com. Ein Wechsel meldet dich ab.',
	'settings.serverInvalid':
		'Bitte eine https://-Adresse eingeben (http:// nur für lokale Adressen in Entwicklungsversionen).',
	'settings.save': 'Speichern',
	'settings.saved': 'Gespeichert.',
	'settings.account': 'Konto',
	'settings.signOut': 'Abmelden',
	'update.title': 'Bitte aktualisiere die App',
	'update.text':
		'Dieser Server ist neuer als die App. Installiere die neueste Version von WireStock.',
	'home.private': 'Privat',
	'spaces.none': 'Keine Bereiche',
	'spaces.noneText':
		'Hier gibt es noch keine Bereiche. Lege sie in der Web-App an.',
	'spaces.context': 'Privat oder Firma',
	'spaces.readOnly': 'Nur lesen',
	'spaces.error': 'Bereiche konnten nicht geladen werden.',
	'stock.search': 'Bestand durchsuchen',
	'stock.location': 'Alle Lagerorte',
	'stock.locationLabel': 'Lagerort filtern',
	'stock.clearLocation': 'Filter entfernen',
	'stock.none': 'Kein Bestand gefunden',
	'stock.noneText': 'Passe Suche oder Lagerort an.',
	'stock.review': 'prüfen',
	'stock.expired': 'abgelaufen {date}',
	'stock.bestBefore': 'MHD {date}',
	'stock.error': 'Bestand konnte nicht geladen werden.',
	'net.offline': 'Offline',
	'net.offlineText':
		'Kein Netz. Angezeigt wird der Stand der letzten Aktualisierung.',
	'net.asOf': 'Stand: {time}',
	'net.noData': 'Offline und noch nichts geladen.',
	'spaces.readOnlySuspended':
		'Dieser Bereich ist nur lesbar: Die WireCloud-Organisation ist gesperrt. Lesen und Exportieren geht weiterhin.',
	'spaces.readOnlyPrivate':
		'Dieser Bereich ist nur lesbar: Dein Konto hat keinen privaten Zugang in WireCloud. Lesen und Exportieren geht weiterhin.',
	'errors.generic': 'Etwas ist schiefgelaufen. Bitte versuche es erneut.',
	'errors.forbidden': 'Das darfst du nicht.',
	'errors.suspended':
		'Nur lesbar, weil der WireCloud-Tarif oder die Organisation gesperrt ist.',
	'errors.limit':
		'Das Limit deines WireCloud-Tarifs ist erreicht (höchstens {max}).',
	'errors.rate':
		'Zu viele Versuche. Bitte warte kurz und versuche es erneut.',
	'errors.validation': 'Bitte prüfe deine Eingabe.',
	'scan.title': 'Code scannen',
	'scan.open': 'Code scannen',
	'scan.permission':
		'WireStock braucht die Kamera, um Barcodes und QR-Codes zu lesen. Das Bild bleibt auf dem Gerät. Du kannst den Code auch eintippen.',
	'scan.allow': 'Kamera erlauben',
	'scan.denied':
		'Der Kamerazugriff ist abgelehnt. Erlaube ihn in den Einstellungen des Geräts oder tippe den Code ein.',
	'scan.settings': 'Einstellungen öffnen',
	'scan.hint': 'Halte die Kamera auf einen Barcode.',
	'scan.manual': 'Code eingeben',
	'scan.manualLabel': 'Code',
	'scan.manualHelp': 'Barcode, GTIN oder eigener Code',
	'scan.lookup': 'Suchen',
	'scan.looking': 'Suche …',
	'scan.offline':
		'Offline: Codes können nicht nachgeschlagen werden. Wähle den Artikel im Bestand aus.',
	'scan.hidden':
		'Dieser Code gehört zu einem Artikel, den du nicht sehen kannst. Er wird nicht neu angelegt.',
	'scan.readOnlyUnknown':
		'Dieser Code ist noch nicht angelegt, und dieser Bereich ist nur lesbar.',
	'scan.noAccess': 'In diesem Bereich darfst du keine Artikel anlegen.',
	'product.new': 'Artikel anlegen',
	'product.newTitle': 'Neuer Artikel',
	'product.name': 'Name',
	'product.unit': 'Einheit',
	'product.code': 'Code (optional)',
	'product.suggested':
		'Vorschlag aus WCPD: Name und Code sind vorausgefüllt.',
	'product.create': 'Anlegen',
	'product.codes': 'Codes',
	'product.noCodes': 'Kein Code',
	'product.stock': 'Bestand in diesem Bereich',
	'product.noStock': 'Kein Bestand',
	'product.error': 'Artikel konnte nicht geladen werden.',
} as const;
