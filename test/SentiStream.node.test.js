// Runs against the build output (npm test builds first), with HTTP mocked. No real API key.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { NodeApiError, NodeOperationError } = require('n8n-workflow');
const { SentiStream, clampLimit } = require('../dist/nodes/SentiStream/SentiStream.node.js');
const { SentiStreamApi } = require('../dist/credentials/SentiStreamApi.credentials.js');

const KEY = 'test-key';
const credential = new SentiStreamApi();

// Builds an IExecuteFunctions stand-in. The HTTP helper applies the credential's
// `authenticate` headers the way n8n does, so the test sees the header that would be sent.
function context(params, reply) {
	const calls = [];
	const ctx = {
		getInputData: () => [{ json: {} }],
		// Like n8n: a parameter that is hidden by displayOptions and has no fallback throws.
		getNodeParameter: (name, _i, fallback) => {
			if (name in params) return params[name];
			if (fallback === undefined) throw new Error(`Could not get parameter "${name}"`);
			return fallback;
		},
		getNode: () => ({
			name: 'SentiStream',
			type: 'n8n-nodes-sentistream.sentiStream',
			typeVersion: 1,
			parameters: {},
		}),
		continueOnFail: () => false,
		helpers: {
			async httpRequestWithAuthentication(credentialType, options) {
				assert.equal(credentialType, credential.name);
				const headers = {};
				for (const [k, v] of Object.entries(credential.authenticate.properties.headers)) {
					assert.equal(v, '={{$credentials.apiKey}}');
					headers[k] = KEY;
				}
				const sent = { ...options, headers: { ...options.headers, ...headers } };
				calls.push(sent);
				return reply(sent);
			},
		},
	};
	return { ctx, calls };
}

const ok = (body) => () => ({ statusCode: 200, headers: {}, body });

async function run(params, reply) {
	const { ctx, calls } = context(params, reply);
	const out = await new SentiStream().execute.call(ctx);
	return { out: out[0], calls };
}

test('credential sends X-API-Key and tests against the API base', () => {
	assert.deepEqual(credential.authenticate.properties.headers, {
		'X-API-Key': '={{$credentials.apiKey}}',
	});
	assert.equal(credential.test.request.baseURL, 'https://api.sentistream.dev/v1');
	assert.equal(credential.test.request.url, '/usage');
});

test('get trending tickers: GET /tickers/trending with query and one item per result', async () => {
	const { out, calls } = await run(
		{
			resource: 'ticker',
			operation: 'getTrending',
			platform: 'reddit',
			window: '4h',
			assetType: ['stock', 'crypto'],
			limit: 5,
		},
		ok({ results: [{ symbol: 'AAPL' }, { symbol: 'BTC' }], period: {} }),
	);
	assert.equal(calls.length, 1);
	const [c] = calls;
	assert.equal(c.method, 'GET');
	assert.equal(c.url, 'https://api.sentistream.dev/v1/tickers/trending');
	assert.equal(c.headers['X-API-Key'], KEY);
	assert.deepEqual(c.qs, { platform: 'reddit', window: '4h', assetType: 'stock,crypto', limit: 5 });
	assert.equal(c.body, undefined);
	assert.deepEqual(
		out.map((o) => o.json.symbol),
		['AAPL', 'BTC'],
	);
});

test('custom range sends from/to instead of window', async () => {
	const { calls } = await run(
		{
			resource: 'ticker',
			operation: 'getTrending',
			platform: 'all',
			window: 'custom',
			from: '2026-12-01',
			to: '2026-12-07',
			assetType: [],
			limit: 20,
		},
		ok({ results: [] }),
	);
	assert.deepEqual(calls[0].qs, {
		platform: 'all',
		from: '2026-12-01',
		to: '2026-12-07',
		limit: 20,
	});
});

test('limit is clamped to 1-100', async () => {
	for (const [given, sent] of [
		[0, 1],
		[-5, 1],
		[1, 1],
		[100, 100],
		[101, 100],
		[1000, 100],
		[7.9, 7],
	]) {
		const { calls } = await run(
			{
				resource: 'ticker',
				operation: 'getTrending',
				platform: 'all',
				window: '24h',
				assetType: [],
				limit: given,
			},
			ok({ results: [] }),
		);
		assert.equal(calls[0].qs.limit, sent, `limit ${given}`);
		const search = await run(
			{ resource: 'article', operation: 'search', limit: given, options: {} },
			ok({ articles: [] }),
		);
		assert.equal(search.calls[0].body.pageSize, sent, `pageSize ${given}`);
	}
	assert.equal(clampLimit('abc'), 20);
});

test('get market sentiment: GET /market/sentiment with clamp, one item per market', async () => {
	const { out, calls } = await run(
		{
			resource: 'market',
			operation: 'getSentiment',
			platform: 'news',
			window: 'custom',
			from: '2026-11-01',
			to: '2026-11-30',
			assetType: ['stock', 'etf'],
			options: { clamp: true },
		},
		ok({ markets: [{ platform: 'news', marketBuzz: 61 }], period: {} }),
	);
	const [c] = calls;
	assert.equal(c.method, 'GET');
	assert.equal(c.url, 'https://api.sentistream.dev/v1/market/sentiment');
	assert.equal(c.headers['X-API-Key'], KEY);
	assert.deepEqual(c.qs, {
		platform: 'news',
		from: '2026-11-01',
		to: '2026-11-30',
		assetType: 'stock,etf',
		clamp: true,
	});
	assert.deepEqual(
		out.map((o) => o.json),
		[{ platform: 'news', marketBuzz: 61 }],
	);
});

test('market sentiment works with a preset window and no options', async () => {
	const { calls } = await run(
		{
			resource: 'market',
			operation: 'getSentiment',
			platform: 'all',
			window: '24h',
			assetType: [],
			// no options set: the node must fall back instead of failing on 'options'
		},
		ok({ markets: [] }),
	);
	assert.deepEqual(calls[0].qs, { platform: 'all', window: '24h' });
});

test('market sentiment with a preset window does not send clamp set in the options', async () => {
	const { calls } = await run(
		{
			resource: 'market',
			operation: 'getSentiment',
			platform: 'all',
			window: '4h',
			assetType: [],
			options: { clamp: true },
		},
		ok({ markets: [] }),
	);
	assert.deepEqual(calls[0].qs, { platform: 'all', window: '4h' });
});

test('search articles: POST /articles/search with the spec body, one item per article', async () => {
	const { out, calls } = await run(
		{
			resource: 'article',
			operation: 'search',
			limit: 10,
			options: {
				tickers: ' AAPL, msft ,,',
				query: 'earnings',
				sentiment: 'negative',
				from: '2026-12-01',
				language: '',
			},
		},
		ok({ articles: [{ id: 'a1' }, { id: 'a2' }], period: {}, nextCursor: 'c2' }),
	);
	const [c] = calls;
	assert.equal(c.method, 'POST');
	assert.equal(c.url, 'https://api.sentistream.dev/v1/articles/search');
	assert.equal(c.headers['X-API-Key'], KEY);
	assert.equal(c.json, true);
	assert.deepEqual(c.body, {
		pageSize: 10,
		tickers: ['AAPL', 'msft'],
		query: 'earnings',
		sentiment: 'negative',
		from: '2026-12-01',
	});
	assert.deepEqual(c.qs, {});
	assert.deepEqual(
		out.map((o) => o.json.id),
		['a1', 'a2'],
	);
});

test('search articles without tickers sends no tickers key', async () => {
	const { calls } = await run(
		{ resource: 'article', operation: 'search', limit: 20, options: { tickers: '' } },
		ok({ articles: [] }),
	);
	assert.deepEqual(calls[0].body, { pageSize: 20 });
});

const tickerList = (n) => Array.from({ length: n }, (_, k) => `T${k}`).join(',');

test('search articles with 51 tickers fails before any request', async () => {
	const { ctx, calls } = context(
		{ resource: 'article', operation: 'search', limit: 20, options: { tickers: tickerList(51) } },
		ok({ articles: [] }),
	);
	await assert.rejects(new SentiStream().execute.call(ctx), (err) => {
		assert.ok(err instanceof NodeOperationError, 'is a NodeOperationError');
		assert.ok(!(err instanceof NodeApiError), 'is not wrapped as an API error');
		assert.match(err.message, /51 given, the API accepts at most 50/);
		assert.match(err.description, /at most 50 each/);
		assert.equal(err.context.itemIndex, 0);
		return true;
	});
	assert.equal(calls.length, 0);
});

test('search articles with 50 tickers sends the request; duplicates count once', async () => {
	const { calls } = await run(
		{
			resource: 'article',
			operation: 'search',
			limit: 20,
			options: { tickers: `${tickerList(50)},T0,T1` },
		},
		ok({ articles: [] }),
	);
	assert.equal(calls.length, 1);
	assert.equal(calls[0].body.tickers.length, 50);
});

const trending = {
	resource: 'ticker',
	operation: 'getTrending',
	platform: 'all',
	window: '24h',
	assetType: [],
	limit: 20,
};

async function failWith(statusCode, body, headers = {}) {
	await assert.rejects(
		run(trending, () => ({ statusCode, headers, body })),
		(err) => {
			assert.ok(err instanceof NodeApiError, 'is a NodeApiError');
			assert.equal(err.httpCode, String(statusCode));
			failWith.last = err;
			return true;
		},
	);
	return failWith.last;
}

test('401 gives a clean node error about the API key', async () => {
	const err = await failWith(401, {
		error: { code: 'unauthorized', message: 'Key missing, invalid or revoked' },
	});
	assert.equal(err.message, 'SentiStream did not accept the API key');
	assert.match(err.description, /'SentiStream API' credential/);
	assert.equal(err.context.itemIndex, 0);
});

test('429 quota_exceeded names the monthly quota and reset time', async () => {
	const err = await failWith(
		429,
		{ error: { code: 'quota_exceeded', message: 'Monthly quota is used up' } },
		{ 'x-ratelimit-reset-monthly': '2027-01-01T00:00:00Z' },
	);
	assert.equal(err.message, 'The monthly request quota of this API key is used up');
	assert.match(err.description, /2027-01-01T00:00:00Z/);
	assert.match(err.description, /250 requests per month/);
});

test('429 rate_limited names the burst limit', async () => {
	const err = await failWith(
		429,
		{ error: { code: 'rate_limited', message: 'Burst limit exceeded' } },
		{ 'x-ratelimit-reset-burst': '12' },
	);
	assert.equal(err.message, 'Too many requests per minute for this API key');
	assert.match(err.description, /12 seconds/);
});

test('other API errors pass on the API message', async () => {
	const err = await failWith(403, {
		error: { code: 'plan_history_limit', message: 'Period exceeds the plan history' },
	});
	assert.equal(err.message, 'Period exceeds the plan history');
});

test('continueOnFail returns the error as an item', async () => {
	const { ctx } = context(trending, () => ({ statusCode: 401, headers: {}, body: {} }));
	ctx.continueOnFail = () => true;
	const [out] = await new SentiStream().execute.call(ctx);
	assert.deepEqual(out, [
		{ json: { error: 'SentiStream did not accept the API key' }, pairedItem: { item: 0 } },
	]);
});
