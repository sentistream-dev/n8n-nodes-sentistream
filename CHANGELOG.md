# Changelog

## 0.2.0

- Moved **Tickers** (Search Articles) and **Clamp to Available Data** (Get Sentiment) into the **Options** collection of their operation, as n8n's community node rules require.
- Get Sentiment sends `clamp` only when the window is Custom Range.
- Breaking: workflows that set Tickers on Search Articles must set it again under **Options > Tickers**. Without it the node searches all articles. Workflows that set Clamp to Available Data must set it again under Options as well.

## 0.1.2

- Fixed Get Sentiment failing with `Could not get parameter "clamp"` when the window is not Custom.

## 0.1.1

- Published from GitHub Actions with an npm provenance statement. No code changes.

## 0.1.0

- First version: Get Trending (tickers), Get Sentiment (market) and Search (articles), with the SentiStream API credential.
