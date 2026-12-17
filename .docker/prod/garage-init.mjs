// One-shot setup of the single-node Garage of docker-compose.prod.yml (service
// garage-init), over Garage's admin API: layout, the key S3_ACCESS_KEY /
// S3_SECRET_KEY and the bucket S3_BUCKET. Safe to run again.
// Same steps as scripts/garage-init.sh, which uses the CLI (dev compose).
const ADMIN = 'http://garage:3903';
const env = (name) => {
	// eslint-disable-next-line security/detect-object-injection -- constant name
	const value = process.env[name];
	if (!value) throw new Error(`${name} is not set`);
	return value;
};
const token = env('GARAGE_ADMIN_TOKEN');
const accessKeyId = env('S3_ACCESS_KEY');
const bucket = env('S3_BUCKET');

/// Calls one admin endpoint; `null` for 404 (unknown key or bucket).
async function api(endpoint, body) {
	const res = await fetch(`${ADMIN}/v2/${endpoint}`, {
		method: body ? 'POST' : 'GET',
		headers: {
			authorization: `Bearer ${token}`,
			'content-type': 'application/json',
		},
		body: body && JSON.stringify(body),
	});
	if (res.status === 404) return null;
	if (!res.ok)
		throw new Error(`${endpoint}: ${res.status} ${await res.text()}`);
	return res.json();
}

// Garage needs a moment after start before the admin API answers.
let status;
for (let i = 0; !status; i++) {
	try {
		status = await api('GetClusterStatus');
	} catch (error) {
		if (i >= 30) throw error;
		await new Promise((resolve) => setTimeout(resolve, 1000));
	}
}

// One node, zone dc1. The capacity only weighs nodes against each other.
const [node] = status.nodes;
if (!node.role) {
	const layout = await api('GetClusterLayout');
	await api('UpdateClusterLayout', {
		roles: [{ id: node.id, zone: 'dc1', capacity: 1e11, tags: [] }],
	});
	await api('ApplyClusterLayout', { version: layout.version + 1 });
}

if (!(await api(`GetKeyInfo?id=${encodeURIComponent(accessKeyId)}`))) {
	await api('ImportKey', {
		accessKeyId,
		secretAccessKey: env('S3_SECRET_KEY'),
		name: 'wirestock',
	});
}

const info =
	(await api(`GetBucketInfo?globalAlias=${encodeURIComponent(bucket)}`)) ??
	(await api('CreateBucket', { globalAlias: bucket }));
await api('AllowBucketKey', {
	bucketId: info.id,
	accessKeyId,
	permissions: { read: true, write: true, owner: true },
});
console.log(`garage ready: bucket ${bucket}`);
