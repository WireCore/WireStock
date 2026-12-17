// Writes, reads back and deletes one object. Env: S3_ENDPOINT, S3_BUCKET,
// S3_ACCESS_KEY, S3_SECRET_KEY, S3_REGION. Exits 0 only if the content matches.
import { randomUUID } from 'node:crypto';
import {
	DeleteObjectCommand,
	GetObjectCommand,
	PutObjectCommand,
	S3Client,
} from '@aws-sdk/client-s3';

const env = (name) => {
	const value = process.env[name];
	if (!value) throw new Error(`${name} is not set`);
	return value;
};

const client = new S3Client({
	endpoint: env('S3_ENDPOINT'),
	region: env('S3_REGION'),
	credentials: {
		accessKeyId: env('S3_ACCESS_KEY'),
		secretAccessKey: env('S3_SECRET_KEY'),
	},
	forcePathStyle: true,
});
const Bucket = env('S3_BUCKET');
const Key = `smoke/${randomUUID()}.txt`;
const body = `wirestock smoke ${Key}`;

await client.send(new PutObjectCommand({ Bucket, Key, Body: body }));
const got = await client.send(new GetObjectCommand({ Bucket, Key }));
const text = await got.Body.transformToString();
await client.send(new DeleteObjectCommand({ Bucket, Key }));

if (text !== body) {
	process.stderr.write(`content mismatch: ${text}\n`);
	process.exit(1);
}
process.stdout.write(`s3 smoke ok (${env('S3_ENDPOINT')}, ${Key})\n`);
