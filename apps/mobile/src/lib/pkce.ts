import * as Crypto from 'expo-crypto';

const toBase64Url = (b64: string) =>
	b64.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

export async function createPkcePair(): Promise<{
	verifier: string;
	challenge: string;
}> {
	const bytes = Crypto.getRandomBytes(32);
	const verifier = toBase64Url(btoa(String.fromCharCode(...bytes)));
	const challenge = toBase64Url(
		await Crypto.digestStringAsync(
			Crypto.CryptoDigestAlgorithm.SHA256,
			verifier,
			{ encoding: Crypto.CryptoEncoding.BASE64 }
		)
	);
	return { verifier, challenge };
}
