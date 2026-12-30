/// The database ended the transaction or refused it for now (deadlock 1213,
/// lock wait timeout 1205, changed row 1020, transaction timeout): the whole
/// transaction has to come again.
export function gaveUp(e: unknown): boolean {
	const { code, meta } = e as {
		code?: string;
		meta?: { driverAdapterError?: { cause?: { originalCode?: string } } };
	};
	const native = meta?.driverAdapterError?.cause?.originalCode ?? '';
	return (
		['P2034', 'P2028'].includes(code ?? '') ||
		['1205', '1213', '1020'].includes(native)
	);
}
