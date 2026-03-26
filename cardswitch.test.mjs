import { test } from 'node:test';
import assert from 'node:assert/strict';

const BASE_URL = 'https://take-home.knotapi.com';

function safeStringify(x) {
  try {
    return JSON.stringify(x);
  } catch {
    return String(x);
  }
}

function respSummary(res, body) {
  return `status=${res.status} body=${safeStringify(body)}`;
}

function jsonOk(res) {
  const ct = res.headers.get('content-type') || '';
  return ct.includes('application/json') || ct.includes('+json') || ct.startsWith('application/');
}

async function readJson(res) {
  const txt = await res.text();
  if (!txt) return null;
  try {
    return JSON.parse(txt);
  } catch {
    return { _raw: txt };
  }
}

async function createSessionWithUserId(user_id) {
  const res = await fetch(`${BASE_URL}/sessions`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ user_id }),
  });
  const body = await readJson(res);
  assert.equal(res.status, 201, `expected 201 creating session with user_id; got ${res.status}`);
  assert.ok(body && typeof body.id === 'string', 'expected SessionResponse.id to be a string');
  return body.id;
}

async function deleteSession(sessionId) {
  // OpenAPI shows DELETE /sessions/{session_id} returns 204 and does not require X-Session-Id.
  await fetch(`${BASE_URL}/sessions/${sessionId}`, { method: 'DELETE' });
}

async function createCardQuickStart({ sessionId, last_four = '4242', cardholder_name = 'Jane Doe' }) {
  const res = await fetch(`${BASE_URL}/cards`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'X-Session-Id': sessionId,
    },
    body: JSON.stringify({ last_four, cardholder_name }),
  });
  const body = await readJson(res);
  return { res, body };
}

async function createCardValidForSchema({ sessionId }) {
  // Matches the OpenAPI schema (card_number/holder_name/expiry_month/expiry_year).
  const res = await fetch(`${BASE_URL}/cards`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'X-Session-Id': sessionId,
    },
    body: JSON.stringify({
      card_number: '4242424242424242',
      holder_name: 'Jane Doe',
      expiry_month: '01',
      expiry_year: '2028',
    }),
  });
  const body = await readJson(res);
  return { res, body };
}

test('Bug: POST /sessions should work with empty body (quick start)', async () => {
  // The take-home quick start calls: curl -X POST .../sessions (no -d).
  const res = await fetch(`${BASE_URL}/sessions`, { method: 'POST' });
  const body = await readJson(res);

  // Correct behavior (per quick start): session should be created.
  assert.equal(res.status, 201, `expected 201, got ${res.status}. ${respSummary(res, body)}`);
  assert.ok(body && typeof body.id === 'string', 'expected SessionResponse.id');
  assert.equal(typeof body.is_active, 'boolean', 'expected SessionResponse.is_active boolean');
});

test('Bug: POST /cards should accept quick-start fields last_four/cardholder_name', async () => {
  // Session creation should be possible (use schema-valid request so we isolate the card bug).
  const sessionId = await createSessionWithUserId(`u-quickstart-card-${Date.now()}`);
  try {
    const { res, body } = await createCardQuickStart({ sessionId });

    // Correct behavior (per take-home quick start): card should be created successfully.
    assert.equal(res.status, 201, `expected 201, got ${res.status}. ${respSummary(res, body)}`);
    assert.ok(body && typeof body.id === 'string', 'expected CardResponse.id string');
    assert.equal(typeof body.holder_name, 'string', 'expected CardResponse.holder_name string');
    assert.ok(typeof body.card_number === 'string' && body.card_number.includes('****'), 'expected masked card_number');
  } finally {
    await deleteSession(sessionId);
  }
});

test('Bug: GET /merchants should require X-Session-Id header', async () => {
  // Assignment rule: all endpoints (except POST /sessions) require X-Session-Id.
  const res = await fetch(`${BASE_URL}/merchants`, { method: 'GET' });
  const body = await readJson(res);

  // Correct behavior: missing header should be a validation error.
  assert.equal(res.status, 422, `expected 422, got ${res.status}. ${respSummary(res, body)}`);
  assert.ok(body && Array.isArray(body.detail), 'expected HTTPValidationError.detail array');
  const headerDetail = body.detail.find((d) => Array.isArray(d.loc) && d.loc.includes('X-Session-Id'));
  assert.ok(headerDetail, 'expected validation detail for missing X-Session-Id header');
});

test('Bug: GET /merchants/:merchant_id should require X-Session-Id header', async () => {
  const res = await fetch(`${BASE_URL}/merchants/1`, { method: 'GET' });
  const body = await readJson(res);

  // Correct behavior: missing header should be a validation error.
  assert.equal(res.status, 422, `expected 422, got ${res.status}. ${respSummary(res, body)}`);
  assert.ok(body && Array.isArray(body.detail), 'expected HTTPValidationError.detail array');
  const headerDetail = body.detail.find((d) => Array.isArray(d.loc) && d.loc.includes('X-Session-Id'));
  assert.ok(headerDetail, 'expected validation detail for missing X-Session-Id header');
});

test('Bug: POST /cards should reject non-JSON Content-Type with 415', async () => {
  const sessionId = await createSessionWithUserId(`u-ct-${Date.now()}`);
  try {
    const validCardBody = {
      card_number: '4242424242424242',
      holder_name: 'Jane Doe',
      expiry_month: '01',
      expiry_year: '2028',
    };

    // Intentionally send JSON string with wrong Content-Type.
    const res = await fetch(`${BASE_URL}/cards`, {
      method: 'POST',
      headers: {
        'content-type': 'text/plain',
        'X-Session-Id': sessionId,
      },
      body: JSON.stringify(validCardBody),
    });
    const body = await readJson(res);

    // Correct behavior (REST): unsupported media type.
    assert.equal(res.status, 415, `expected 415, got ${res.status}. ${respSummary(res, body)}`);
    // If the server returns an error JSON, it should be structured; don't hard-require shape.
    if (jsonOk(res)) {
      assert.ok(body, 'expected JSON error body');
    }
  } finally {
    await deleteSession(sessionId);
  }
});

test('Sanity: happy path card create + switch (should succeed)', async () => {
  const sessionId = await createSessionWithUserId(`u-happy-${Date.now()}`);
  try {
    const { res: cardRes, body: cardBody } = await createCardValidForSchema({ sessionId });
    assert.equal(cardRes.status, 201, `expected 201 creating card, got ${cardRes.status}`);
    assert.ok(cardBody && typeof cardBody.id === 'string', 'expected CardResponse.id string');

    // Merchant id "1" exists based on earlier /merchants response.
    const switchRes = await fetch(`${BASE_URL}/switches`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'X-Session-Id': sessionId,
      },
      body: JSON.stringify({ card_id: cardBody.id, merchant_id: 1 }),
    });
    const switchBody = await readJson(switchRes);
    assert.equal(switchRes.status, 201, `expected 201 creating switch, got ${switchRes.status}`);
    assert.ok(switchBody && typeof switchBody.id === 'string', 'expected SwitchResponse.id string');
    assert.equal(switchBody.card_id, cardBody.id, 'expected switch.card_id matches');
  } finally {
    await deleteSession(sessionId);
  }
});

