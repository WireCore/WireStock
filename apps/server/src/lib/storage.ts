import {
	GetObjectCommand,
	PutObjectCommand,
	S3Client,
} from '@aws-sdk/client-s3';
import type { Readable } from 'node:stream';
import { env } from './env.js';

let client: S3Client | undefined;

/// The S3 client; the S3_* values are required only once files are used.
export function s3Client(): S3Client {
	const { S3_ENDPOINT, S3_BUCKET, S3_ACCESS_KEY, S3_SECRET_KEY, S3_REGION } =
		env;
	if (
		!S3_ENDPOINT ||
		!S3_BUCKET ||
		!S3_ACCESS_KEY ||
		!S3_SECRET_KEY ||
		!S3_REGION
	) {
		throw new Error(
			'S3_ENDPOINT, S3_BUCKET, S3_ACCESS_KEY, S3_SECRET_KEY and S3_REGION are required for files'
		);
	}
	client ??= new S3Client({
		endpoint: S3_ENDPOINT,
		region: S3_REGION,
		credentials: {
			accessKeyId: S3_ACCESS_KEY,
			secretAccessKey: S3_SECRET_KEY,
		},
		forcePathStyle: env.S3_FORCE_PATH_STYLE,
	});
	return client;
}

export async function putObject(
	key: string,
	body: Buffer,
	contentType: string
) {
	await s3Client().send(
		new PutObjectCommand({
			Bucket: env.S3_BUCKET,
			Key: key,
			Body: body,
			ContentType: contentType,
		})
	);
}

export async function getObject(key: string) {
	const res = await s3Client().send(
		new GetObjectCommand({ Bucket: env.S3_BUCKET, Key: key })
	);
	return { body: res.Body as Readable, length: res.ContentLength };
}
