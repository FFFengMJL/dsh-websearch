# @dr-co/dsh-websearch

[![ci](https://github.com/FFFengMJL/dsh-websearch/actions/workflows/ci.yml/badge.svg)](https://github.com/FFFengMJL/dsh-websearch/actions/workflows/ci.yml)

This fork of [unera/dsh-websearch](https://github.com/unera/dsh-websearch) is maintained
independently. We review upstream changes as needed rather than routinely syncing.
The npm package under `@dr-co` belongs to upstream. This fork keeps the package
identity for existing profiles but distributes tarballs only, not npm releases.

Development targets DSH 0.4.x starting at `0.4.0-rc.1`. DSH's version check accepts
later 0.4.x prereleases and stable releases, but not 0.5.x prereleases. The previous
0.2 and 0.3 ranges remain declared for existing installations.

## Why?

Out of the box DeepSeek Harness ships one web-search provider, and it is not always the
one you want: one key ran out of quota, another answers faster, a third can extract
page text, a fourth searches your language better. Swapping them means editing config
and restarting.

This plugin turns provider choice into a list in Settings:

- **search strategy** — by default `searchStrategy: fallback` walks the list until one
  provider answers. Set `searchStrategy: fanout` in the plugin config to send the same
  query to every available search-enabled entry (each may bill separately). Results
  alternate in list order. The merged list respects the smaller of `fanoutMaxResults`
  (default 12) and the caller's requested limit. `fanoutDeduplicate` defaults to true.
  Edit these options in Web search → Fan-out and save the aggregation settings.
  `fanoutTimeoutMs` (default 8000) bounds the wait; successful results survive partial
  failures. Page retrieval still uses the ordered fallback list;
- **separate permissions** — search only, page retrieval only, or both; a type with no
  page endpoint cannot be given that permission at all;
- **custom endpoints** — expand Advanced when editing a provider. Set full HTTPS URLs
  (HTTP only for loopback), without credentials, query strings or fragments. Only confirm
  servers you trust with your API key and request data. Blank restores the default.
  Jina appends a query or target path; DeepSeek also accepts the legacy `/v1/tools` base.
- **keys in the standard place** — in the DSH credentials store, not in the
  configuration file;
- **visibility** — per-provider counters for requests and errors, plus a self-test
  button that runs the real search and the real retrieval (30 s per half) and reports
  the outcome in a tooltip;
- **a switch for the bad day** — "Unregister" hands control back to DSH's own
  providers in one click, deleting nothing.

## What it does

The plugin registers a single provider with the id `dsh-websearch` for both
`web_search` and `web_fetch`. DSH selects providers explicitly
(`web.searchProvider` / `web.fetchProvider`), so the page has one button to register
this aggregator and one to unregister it — both take effect without a restart.

The provider list is read on **every call**, so reordering a row or clearing a checkbox
applies to the next request. Errors split into two classes: an expired key, a rate
limit or a provider failure hands over to the next entry, while an invalid request
(`WEB_INVALID_URL`, `WEB_INVALID_REQUEST`) is returned to the caller as is — a mistake
in the arguments must not be masked by another provider's answer.

## Supported providers

| type | search | page fetch | notes |
| --- | --- | --- | --- |
| `exa` | yes | yes | `/search` and `/contents` |
| `deepseek` | yes | yes | `/v1/tools/search`, `/v1/tools/fetch` |
| `openai` | yes | no | Responses API with the `web_search` tool |
| `jina` | yes | yes | `s.jina.ai`, `r.jina.ai`; the reader also works anonymously |
| `perplexity` | yes | no | Agent API, `/v1/agent` |
| `tavily` | yes | yes | `/search`, `/extract` |
| `firecrawl` | yes | yes | `/v2/search`, `/v2/scrape`; renders JavaScript |
| `brave` | yes | no | independent index, `/res/v1/web/search` |
| `serper` | yes | no | Google results, `google.serper.dev/search` |

Permissions are stored per provider. A type without a page endpoint never stores
"allow fetch"; search stays whatever the user chose.

## Secrets

Keys never reach the configuration. The settings page writes them to the credentials
store under `DSH_WEBSEARCH_<TYPE>_<ID>` and leaves `apiKey: ""` in the profile. A
provider resolves its key in order: the entry's own `apiKey` field (legacy documents
only), the credentials store, then the environment variable of the same name. On
startup a one-time migration moves keys left in the configuration by older builds into
the store.

## Settings page

The `dsh-websearch` section lists providers with their mark, id, capability label and
counters. Per row: enable/disable, a self-test button, move up/down, and delete with
confirmation. The form above the list adds a provider or edits the selected one — while
editing, the button reads "Save …".

## Configuration

```yaml
- name: "@dr-co/dsh-websearch"
  config:
    providers:
      - id: dZd8wKm
        type: exa
        desc: primary
        credentialRef: DSH_WEBSEARCH_EXA_DZD8WKM
        enabled: true
        useSearch: true
        useFetch: true
```

For the aggregator to be used, `web.searchProvider` and `web.fetchProvider` must name
`dsh-websearch` — that is what the "Register" button does.

## Install

Download the `.tgz` and its `.sha256` file from a published
[GitHub Release](https://github.com/FFFengMJL/dsh-websearch/releases), not the
automatic source archives. In the download directory, set the release version
without the `v` prefix:

```sh
version=0.4.0
sha256sum -c "dr-co-dsh-websearch-$version.tgz.sha256" &&
  dsh plugin --profile web add "./dr-co-dsh-websearch-$version.tgz"
```

Alternatively, build from a local clone with Node.js 22 or 24:

```sh
git clone https://github.com/FFFengMJL/dsh-websearch.git
cd dsh-websearch
npm install --no-package-lock
npm test
npm run build
npm pack
dsh plugin --profile web add "./dr-co-dsh-websearch-$(node -p 'require("./package.json").version').tgz"
```

## Tests

```sh
npm test
```

Every provider is driven through an injected transport: no test reaches the network,
and failures (401/403/429/5xx, `200` with an unusable body, malformed JSON) are
asserted as classified errors.

## CI

`.github/workflows/ci.yml` runs the tests on Node 22 and 24, rebuilds the client
bundle and fails if the committed `client.js` drifts from the sources, checks the
tarball contents and the manifest. Pushing a `v<version>` tag matching `package.json`
runs the same CI checks and creates a draft GitHub Release with the installable
`.tgz` and its SHA-256 checksum. Review the notes and verify the downloaded assets
before publishing the draft manually. No npm token is required.
