# n8n-nodes-sentistream

An [n8n](https://n8n.io/) community node for the [SentiStream API](https://sentistream.dev/docs). It reads trending tickers, the sentiment of the whole market and news articles into your workflows.

The node needs a SentiStream API key, which means a SentiStream account. The free plan costs nothing and includes 250 requests a month and 30 days of history. Every run of an operation is one request, and the credential test is one request as well.

## Install

In n8n, open **Settings > Community nodes**, select **Install** and enter `n8n-nodes-sentistream`. The [n8n guide to community nodes](https://docs.n8n.io/integrations/community-nodes/installation/) covers self-hosted setups and the command line.

## Credentials

Create an API key on your SentiStream account page. It looks like `LSP-` followed by an upper-case UUID, and the page shows it once.

In n8n, create a **SentiStream API** credential and paste the key. The node sends it in the `X-API-Key` header and nowhere else. When you save the credential, n8n checks the key with `GET /v1/usage`.

## Operations

| Resource | Operation | Endpoint | Output |
|---|---|---|---|
| Ticker | Get Trending | `GET /tickers/trending` | One item per ranked entity |
| Market | Get Sentiment | `GET /market/sentiment` | One item per platform |
| Article | Search | `POST /articles/search` | One item per article |

The node can also run as a tool for the n8n AI Agent. On self-hosted n8n this needs `N8N_COMMUNITY_PACKAGES_ALLOW_TOOL_USAGE=true`.

### Get trending tickers

Ranks the entities with the most buzz on one platform or on all of them.

| Field | Default | Meaning |
|---|---|---|
| Platform | All | `all`, `news`, `reddit`, `x`, `bluesky`, `polymarket` or `youtube` |
| Window | Last 24 Hours | `1h`, `4h`, `24h`, or a custom range of whole UTC days with **From** and **To** (`YYYY-MM-DD`) |
| Asset Types | Stock, ETF | Any of stock, ETF, crypto and commodity |
| Limit | 50 | 1 to 100. A value outside that range is set to the nearest end. |

Example: Platform `reddit`, Window `Last 4 Hours`, Limit `10` sends

```http
GET https://api.sentistream.dev/v1/tickers/trending?platform=reddit&window=4h&assetType=stock,etf&limit=10
```

and returns up to ten items, each with buzz score, sentiment, trend and mentions.

### Get market sentiment

Returns the sentiment of the whole market, one item per platform. It takes the same Platform, Window and Asset Types fields as Get Trending. Under **Options**, **Clamp to Available Data** matters only for a custom range: when it is on and **From** lies before the first day a platform has data, that platform's period starts on its first day instead of failing. With a preset window the node does not send it.

Example: Platform `all`, Window `Last 24 Hours` sends

```http
GET https://api.sentistream.dev/v1/market/sentiment?platform=all&window=24h&assetType=stock,etf
```

### Search articles

Finds news articles with their sentiment and the companies they mention.

| Field | Meaning |
|---|---|
| Limit | Articles per request, 1 to 100 (default 50) |
| Options | Tickers, Query (the SentiStream query language), Sentiment, Language, From, To, Order By, Order |

**Tickers** under Options takes comma-separated tickers, at most 50, for example `AAPL, SAP.DE`. Leave it out to search all articles.

Example: Limit `10`, Options Tickers `AAPL, MSFT` and Sentiment `negative` sends

```http
POST https://api.sentistream.dev/v1/articles/search
Content-Type: application/json

{"pageSize": 10, "tickers": ["AAPL", "MSFT"], "sentiment": "negative"}
```

One run returns one page of up to **Limit** articles, newest first unless you change the order.

## Errors

A rejected key (HTTP 401) stops the node with "SentiStream did not accept the API key". A used-up monthly quota (HTTP 429, `quota_exceeded`) names the time the quota resets, and the per-minute limit (HTTP 429, `rate_limited`) names the seconds to wait. Other API errors pass on the API's own message. With **On Error > Continue** set on the node, the error becomes an item with an `error` field.

## Development

```bash
npm ci
npm run lint
npm run typecheck
npm test        # builds, then runs the tests with HTTP mocked
npm run dev     # starts n8n with the node (needs Docker or Podman)
```

The tests never call the API.

## Licence

MIT
