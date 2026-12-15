import {
	NodeApiError,
	NodeConnectionTypes,
	NodeOperationError,
	type IDataObject,
	type IExecuteFunctions,
	type IHttpRequestMethods,
	type IHttpRequestOptions,
	type INodeExecutionData,
	type INodeProperties,
	type INodeType,
	type INodeTypeDescription,
	type JsonObject,
} from 'n8n-workflow';

const BASE_URL = 'https://api.sentistream.dev/v1';
// maxItems of `tickers` in POST /articles/search (docs/openapi.yaml of the API).
const MAX_TICKERS = 50;

// Values from docs/openapi.yaml of the API (platform and window enums, assetType list).
const platformOptions = [
	{ name: 'All', value: 'all' },
	{ name: 'Bluesky', value: 'bluesky' },
	{ name: 'News', value: 'news' },
	{ name: 'Polymarket', value: 'polymarket' },
	{ name: 'Reddit', value: 'reddit' },
	{ name: 'X', value: 'x' },
	{ name: 'YouTube', value: 'youtube' },
];

const windowOptions = [
	{ name: 'Last Hour', value: '1h' },
	{ name: 'Last 4 Hours', value: '4h' },
	{ name: 'Last 24 Hours', value: '24h' },
	{ name: 'Custom Range', value: 'custom', description: "Whole UTC days from 'From' to 'To'" },
];

const assetTypeOptions = [
	{ name: 'Commodity', value: 'commodity' },
	{ name: 'Crypto', value: 'crypto' },
	{ name: 'ETF', value: 'etf' },
	{ name: 'Stock', value: 'stock' },
];

const show = (resource: string, operation: string) => ({
	displayOptions: { show: { resource: [resource], operation: [operation] } },
});

function periodFields(resource: string, operation: string): INodeProperties[] {
	const customRange = {
		displayOptions: { show: { resource: [resource], operation: [operation], window: ['custom'] } },
	};
	return [
		{
			displayName: 'Platform',
			name: 'platform',
			type: 'options',
			options: platformOptions,
			default: 'all',
			description: 'Platform whose posts and articles count',
			...show(resource, operation),
		},
		{
			displayName: 'Window',
			name: 'window',
			type: 'options',
			options: windowOptions,
			default: '24h',
			description: 'Rolling time window, or a custom range of whole days',
			...show(resource, operation),
		},
		{
			displayName: 'From',
			name: 'from',
			type: 'string',
			default: '',
			required: true,
			placeholder: 'e.g. 2026-12-01',
			description: 'First UTC day of the range (YYYY-MM-DD). The free plan reaches back 30 days.',
			...customRange,
		},
		{
			displayName: 'To',
			name: 'to',
			type: 'string',
			default: '',
			required: true,
			placeholder: 'e.g. 2026-12-07',
			description: 'Last UTC day of the range (YYYY-MM-DD), inclusive',
			...customRange,
		},
		{
			displayName: 'Asset Types',
			name: 'assetType',
			type: 'multiOptions',
			options: assetTypeOptions,
			default: ['stock', 'etf'],
			description: 'Asset types to include. Leave empty to use the API default of stocks and ETFs.',
			...show(resource, operation),
		},
	];
}

function limitField(resource: string, operation: string): INodeProperties {
	return {
		displayName: 'Limit',
		name: 'limit',
		type: 'number',
		typeOptions: { minValue: 1, maxValue: 100 },
		default: 50,
		description: 'Max number of results to return',
		...show(resource, operation),
	};
}

/** Clamps to the 1-100 range the API accepts; expressions can bypass the UI bounds. */
export function clampLimit(value: unknown): number {
	const n = Math.trunc(Number(value));
	if (!Number.isFinite(n)) return 20;
	return Math.min(100, Math.max(1, n));
}

function addPeriod(this: IExecuteFunctions, qs: IDataObject, i: number) {
	qs.platform = this.getNodeParameter('platform', i) as string;
	const window = this.getNodeParameter('window', i) as string;
	if (window === 'custom') {
		qs.from = this.getNodeParameter('from', i) as string;
		qs.to = this.getNodeParameter('to', i) as string;
	} else {
		qs.window = window;
	}
	const assetType = this.getNodeParameter('assetType', i, []) as string[];
	if (assetType.length) qs.assetType = assetType.join(',');
}

function apiError(
	this: IExecuteFunctions,
	statusCode: number,
	body: unknown,
	headers: IDataObject,
	itemIndex: number,
): NodeApiError {
	const apiErr = ((body as IDataObject)?.error ?? {}) as IDataObject;
	const code = apiErr.code as string | undefined;
	const apiMessage = apiErr.message as string | undefined;
	let message: string;
	let description: string | undefined = apiMessage;
	if (statusCode === 401) {
		message = 'SentiStream did not accept the API key';
		description =
			"Check the API key in the 'SentiStream API' credential. Create or replace it on your SentiStream account page.";
	} else if (statusCode === 429 && code === 'quota_exceeded') {
		message = 'The monthly request quota of this API key is used up';
		description = `The quota resets at ${String(headers['x-ratelimit-reset-monthly'] ?? 'the start of the next billing month')}. The free plan has 250 requests per month.`;
	} else if (statusCode === 429) {
		message = 'Too many requests per minute for this API key';
		description = `Wait ${String(headers['x-ratelimit-reset-burst'] ?? 'a minute')} seconds and run the node again.`;
	} else {
		message = apiMessage ?? `SentiStream answered with HTTP ${statusCode}`;
		description = code;
	}
	return new NodeApiError(this.getNode(), (body ?? {}) as JsonObject, {
		message,
		description,
		httpCode: String(statusCode),
		itemIndex,
	});
}

export class SentiStream implements INodeType {
	description: INodeTypeDescription = {
		displayName: 'SentiStream',
		name: 'sentiStream',
		icon: { light: 'file:sentistream.svg', dark: 'file:sentistream.dark.svg' },
		group: ['transform'],
		version: 1,
		subtitle: '={{$parameter["operation"] + ": " + $parameter["resource"]}}',
		description:
			'Read market sentiment, trending tickers and news articles from the SentiStream API',
		defaults: { name: 'SentiStream' },
		usableAsTool: true,
		inputs: [NodeConnectionTypes.Main],
		outputs: [NodeConnectionTypes.Main],
		credentials: [{ name: 'sentiStreamApi', required: true }],
		properties: [
			{
				displayName: 'Resource',
				name: 'resource',
				type: 'options',
				noDataExpression: true,
				options: [
					{ name: 'Article', value: 'article' },
					{ name: 'Market', value: 'market' },
					{ name: 'Ticker', value: 'ticker' },
				],
				default: 'ticker',
			},
			{
				displayName: 'Operation',
				name: 'operation',
				type: 'options',
				noDataExpression: true,
				displayOptions: { show: { resource: ['ticker'] } },
				options: [
					{
						name: 'Get Trending',
						value: 'getTrending',
						description: 'Get the tickers ranked by buzz',
						action: 'Get trending tickers',
					},
				],
				default: 'getTrending',
			},
			{
				displayName: 'Operation',
				name: 'operation',
				type: 'options',
				noDataExpression: true,
				displayOptions: { show: { resource: ['market'] } },
				options: [
					{
						name: 'Get Sentiment',
						value: 'getSentiment',
						description: 'Get the market sentiment per platform',
						action: 'Get market sentiment',
					},
				],
				default: 'getSentiment',
			},
			{
				displayName: 'Operation',
				name: 'operation',
				type: 'options',
				noDataExpression: true,
				displayOptions: { show: { resource: ['article'] } },
				options: [
					{
						name: 'Search',
						value: 'search',
						description: 'Search news articles by ticker or query',
						action: 'Search articles',
					},
				],
				default: 'search',
			},

			...periodFields('ticker', 'getTrending'),
			limitField('ticker', 'getTrending'),

			...periodFields('market', 'getSentiment'),
			{
				displayName: 'Options',
				name: 'options',
				type: 'collection',
				placeholder: 'Add Option',
				default: {},
				...show('market', 'getSentiment'),
				options: [
					{
						displayName: 'Clamp to Available Data',
						name: 'clamp',
						type: 'boolean',
						default: false,
						// Only a custom range has a 'From' that can lie before the first day with data.
						description:
							"Whether to start each platform's period on its first day with data instead of failing when 'From' is earlier. Only applies when 'Window' is 'Custom Range'.",
					},
				],
			},

			limitField('article', 'search'),
			{
				displayName: 'Options',
				name: 'options',
				type: 'collection',
				placeholder: 'Add Option',
				default: {},
				...show('article', 'search'),
				options: [
					{
						displayName: 'From',
						name: 'from',
						type: 'string',
						default: '',
						placeholder: 'e.g. 2026-12-01',
						description: 'Start of the period. The free plan reaches back 30 days.',
					},
					{
						displayName: 'Language',
						name: 'language',
						type: 'string',
						default: '',
						placeholder: 'e.g. en',
						description: 'ISO 639-1 code, or * for every language',
					},
					{
						displayName: 'Order',
						name: 'order',
						type: 'options',
						options: [
							{ name: 'Ascending', value: 'ASC' },
							{ name: 'Descending', value: 'DESC' },
						],
						default: 'DESC',
					},
					{
						displayName: 'Order By',
						name: 'orderBy',
						type: 'options',
						options: [
							{ name: 'Created At', value: 'createdAt' },
							{ name: 'Publish Date', value: 'publishDate' },
							{ name: 'Revised Date', value: 'revisedDate' },
						],
						default: 'publishDate',
					},
					{
						displayName: 'Query',
						name: 'query',
						type: 'string',
						default: '',
						placeholder: 'e.g. ticker:AAPL AND earnings',
						description: 'Search in the SentiStream query language (see the API docs)',
					},
					{
						displayName: 'Sentiment',
						name: 'sentiment',
						type: 'options',
						options: [
							{ name: 'Negative', value: 'negative' },
							{ name: 'Neutral', value: 'neutral' },
							{ name: 'Positive', value: 'positive' },
						],
						default: 'positive',
					},
					{
						displayName: 'Tickers',
						name: 'tickers',
						type: 'string',
						default: '',
						placeholder: 'e.g. AAPL, MSFT',
						description: 'Comma-separated tickers, at most 50. Leave empty to search all articles.',
					},
					{
						displayName: 'To',
						name: 'to',
						type: 'string',
						default: '',
						placeholder: 'e.g. 2026-12-07',
						description: 'End of the period',
					},
				],
			},
		],
	};

	async execute(this: IExecuteFunctions): Promise<INodeExecutionData[][]> {
		const items = this.getInputData();
		const returnData: INodeExecutionData[] = [];

		for (let i = 0; i < items.length; i++) {
			try {
				const resource = this.getNodeParameter('resource', i) as string;
				const operation = this.getNodeParameter('operation', i) as string;
				let method: IHttpRequestMethods = 'GET';
				let url: string;
				let listKey: string;
				const qs: IDataObject = {};
				let body: IDataObject | undefined;

				if (resource === 'ticker' && operation === 'getTrending') {
					url = '/tickers/trending';
					listKey = 'results';
					addPeriod.call(this, qs, i);
					qs.limit = clampLimit(this.getNodeParameter('limit', i));
				} else if (resource === 'market' && operation === 'getSentiment') {
					url = '/market/sentiment';
					listKey = 'markets';
					addPeriod.call(this, qs, i);
					const options = this.getNodeParameter('options', i, {}) as IDataObject;
					// clamp only means something for a custom range, so a preset window never sends it.
					if (this.getNodeParameter('window', i) === 'custom' && options.clamp === true) {
						qs.clamp = true;
					}
				} else if (resource === 'article' && operation === 'search') {
					method = 'POST';
					url = '/articles/search';
					listKey = 'articles';
					const { tickers: tickerText = '', ...options } = this.getNodeParameter(
						'options',
						i,
						{},
					) as IDataObject;
					body = { pageSize: clampLimit(this.getNodeParameter('limit', i)) };
					// The API counts tickers after deduplication.
					const tickers = [
						...new Set(
							String(tickerText)
								.split(',')
								.map((t) => t.trim())
								.filter(Boolean),
						),
					];
					if (tickers.length > MAX_TICKERS) {
						throw new NodeOperationError(
							this.getNode(),
							`Too many tickers: ${tickers.length} given, the API accepts at most ${MAX_TICKERS}`,
							{
								itemIndex: i,
								description: `Split the tickers over several items or runs with at most ${MAX_TICKERS} each, or leave 'Tickers' under Options empty to search all articles.`,
							},
						);
					}
					if (tickers.length) body.tickers = tickers;
					for (const [key, value] of Object.entries(options)) {
						if (value !== '') body[key] = value;
					}
				} else {
					throw new NodeOperationError(
						this.getNode(),
						`The operation '${operation}' is not supported for '${resource}'`,
						{ itemIndex: i },
					);
				}

				const request: IHttpRequestOptions = {
					method,
					url: BASE_URL + url,
					qs,
					json: true,
					returnFullResponse: true,
					ignoreHttpStatusErrors: true,
				};
				if (body) request.body = body;

				const response = (await this.helpers.httpRequestWithAuthentication.call(
					this,
					'sentiStreamApi',
					request,
				)) as { statusCode: number; body: IDataObject; headers: IDataObject };

				if (response.statusCode >= 400) {
					throw apiError.call(this, response.statusCode, response.body, response.headers ?? {}, i);
				}

				const list = (response.body?.[listKey] ?? []) as IDataObject[];
				for (const entry of list) returnData.push({ json: entry, pairedItem: { item: i } });
			} catch (error) {
				if (this.continueOnFail()) {
					returnData.push({ json: { error: (error as Error).message }, pairedItem: { item: i } });
					continue;
				}
				// Input errors raised before any request stay NodeOperationErrors (re-wrapping returns the original).
				if (error instanceof NodeOperationError) {
					throw new NodeOperationError(this.getNode(), error, { itemIndex: i });
				}
				// NodeApiError hands back an error that already is one, so the 401/429 messages stay.
				throw new NodeApiError(this.getNode(), error as JsonObject, { itemIndex: i });
			}
		}

		return [returnData];
	}
}
