# Wappalyzer for n8n

Find out which technologies a website uses, match companies to domains and verify email addresses with the [Wappalyzer API](https://www.wappalyzer.com/docs/api/v3/quickstart). Use **Wappalyzer Trigger** to follow Watchlist changes and lead list exports.

## Install and connect

1. On **n8n Cloud**, search for **Wappalyzer** on the canvas. An instance owner or admin can install the [verified community node](https://www.wappalyzer.com/docs/integrations/n8n#wappalyzer-nodes) for everyone. On **self-hosted n8n**, install `n8n-nodes-wappalyzer` using the [community node installation guide](https://docs.n8n.io/integrations/community-nodes/installation/). If your instance restricts community nodes, the [HTTP Request guide](https://www.wappalyzer.com/docs/integrations/n8n) covers the same API.
2. In n8n, create a **Wappalyzer API** credential. Try `sandbox_n8n_example` for free examples. The credential test checks your available balance.
3. Add **Wappalyzer**, choose **Look Up Website**, enter `store.example` and execute the node. The technology list includes Shopify. Use `empty.example` to test a successful lookup with no technologies.
4. To process real inputs, create a dedicated [API key](https://workspace.wappalyzer.com/settings/api-keys). Set a monthly limit and store the key in n8n credentials. For triggers, enable **Allow workflow events** when creating the key.

## Actions

| Operation | Example input | Result | Live cost |
| --- | --- | --- | --- |
| Look Up Website | `store.example` | Technology names, categories and optional enrichment | 1 credit for stored data or 3 for a single-page live scan |
| Find Company | `Example Store` | A company and its domain, or `not_found` | 1 credit per match |
| Verify Email | `sales@store.example` | Verification status and mailbox flags | 1 credit per address checked |

Each result is paired with its input. By default, n8n’s execution, node, run, operation and input position identify the request. For retries across executions, set **Options → Request Reference** to a stable ID for that operation and input. Use 8–128 letters, digits, dots, underscores, colons or hyphens. Reuse it only for the same request within seven days.

### Example — enrich a company

1. Map a company name to **Find Company**.
2. Use an **If** node to check whether the result has a `host`. Route unmatched records to manual review.
3. Map `{{ $json.host }}` to **Website URL or Domain** on **Look Up Website**.
4. Save `technologyNames` in your CRM. The `technologies` array contains the individual names and categories.

## Example workflow — qualify Shopify leads

Import [the workflow and sample data](https://github.com/wappalyzer/automation-templates/tree/main/n8n) to score companies from Google Sheets. **Find Company** resolves each domain and **Look Up Website** checks for Shopify. The workflow writes scores back to the sheet and alerts Slack only for **Priority** leads.

Use a test sheet and Slack channel. With `sandbox_n8n_example`, Example Store scores 70 points and sends one real Slack alert. A second run skips the completed row.

## Triggers

Choose one event on **Wappalyzer Trigger**. Manual testing reads the latest item without advancing the saved position. The first active poll establishes a starting point. Each later poll reads up to 100 new events in chronological order. Use the event `id` to prevent duplicates in downstream steps.

| Trigger | When it fires |
| --- | --- |
| Technology Added | Watchlist confirms a new technology after the initial scan. |
| Technology Removed | Watchlist confirms a technology is no longer present. |
| Lead List Ready | A full lead list export finishes in Workspace. Samples are excluded. |
| New Matching Website | A domain appears in a saved list export after being absent from the previous one. Include **Website** in both exports. |

For example, choose **Technology Added**, filter for `technology` equal to `Shopify`, and match `website` to a company record. A sandbox key returns a fixed example for each event.

[Workflow events](https://www.wappalyzer.com/docs/api/v3/events) remain available for seven days. Set a polling interval that can keep up with your volume. Polling costs no credits and counts toward rate limits. Saved list comparisons run every 15 minutes.

## Development

Use Node.js 24. Run `npm ci --ignore-scripts`, `npm run lint`, `npm test` and `npm pack` in the project directory. Run `npx @n8n/scan-community-package .` to check the package before release.

To exercise the packed node in n8n’s loader and execution contexts, run these commands after packing. The test covers three actions and four trigger types using fixed sandbox values. It keeps the test workflow in memory.

```sh
host="$(mktemp -d)"
cp n8n-nodes-wappalyzer-1.0.0.tgz "$host/"
(
  cd "$host" && npm init -y >/dev/null &&
  npm install --ignore-scripts --no-audit --no-fund n8n-core@2.50.12 n8n-workflow@2.50.11 @n8n/tournament@1.17.3 ./n8n-nodes-wappalyzer-1.0.0.tgz
) && N8N_TEST_HOST="$host" node --test test-host.cjs
```

Remove the temporary directory after inspecting the results. Keep credentials, customer records and workflow exports with real data out of issues and pull requests.

## License

The [MIT license](LICENSE) applies only to the standalone n8n connector code. Wappalyzer reserves its name, trademarks, logos and icon artwork. The license does not cover any other Wappalyzer source, service or data.
