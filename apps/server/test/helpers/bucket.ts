import { CreateBucketCommand, HeadBucketCommand } from '@aws-sdk/client-s3';
import { env } from '../../src/lib/env.js';
import { s3Client } from '../../src/lib/storage.js';

/// The bucket of the tests that store files.
export async function ensureBucket(): Promise<void> {
	const client = s3Client();
	try {
		await client.send(new HeadBucketCommand({ Bucket: env.S3_BUCKET }));
	} catch {
		await client.send(new CreateBucketCommand({ Bucket: env.S3_BUCKET }));
	}
}
