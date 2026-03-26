# CardSwitch API - Automated Bug Tests

These tests are **black-box** tests against the live take-home API:
`https://take-home.knotapi.com`

Run:

```bash
npm test
```

Notes:
- Tests intentionally assert the **expected correct behavior** implied by the take-home prompt (quick start + auth rules).
- If the API contains intentional bugs, some tests will fail; the failures document the issues.

