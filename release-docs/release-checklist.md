# Release checklist

Run `npm run release`. It executes unit tests (`npm test`), validates `manifest.json` / `package.json` / locales / runtime files, builds Chrome and Edge ZIPs, and verifies each archive contains the runtime files (`panel.css`, `src/*`, scripts, locales, icons) with zero leaked docs, tests, or git metadata.

Load each unzipped archive (`build/package/chrome` and `build/package/edge`) in Chrome and Edge:
1. Open DevTools on a test page and switch to **SSE Inspector**. Confirm the empty state renders cleanly in Dark and Light DevTools themes, and clicking **Load sample stream** populates all three panes.
2. Verify native `EventSource` with custom named events, `fetch()` with `pipeThrough(new TextDecoderStream())` and `getReader()`, and NDJSON streaming. Confirm ordinary `fetch()` `.json()` REST calls do not appear as noise.
3. Reload the inspected page while the panel stays open. Confirm capture recovers automatically (and honors Preserve Log when enabled).
4. Test Stream reassembly (output, reasoning, tool calls, TTFT, custom dot-path), Data JSON tree (nested JSON parsing + path copy), Headers (real status, headers, request payload, Copy cURL), Raw frame, regex search, event chips, and `.sse`/`.ndjson`/`.json` export.
5. Confirm Chrome Web Store permissions remain `scripting`, `storage`, and `<all_urls>` with no unexpected permission prompt on upgrade, and verify `docs/` and `store/release-v2.0.0.md` links match `EvilIrving/sse-viewer` before tagging `v2.0.0`.
