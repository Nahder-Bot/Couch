/**
 * Trakt OAuth Cloud Functions for Couch
 * ======================================
 *
 * Three HTTPS endpoints that hold the Trakt client secret server-side
 * (where it can't be stolen by inspecting the web app's source).
 *
 * DEPLOY
 * ------
 * 1. Place this file in your Cloud Functions project, typically at
 *    `functions/trakt-oauth.js`, then import it from your `functions/index.js`:
 *
 *      const traktOauth = require('./trakt-oauth');
 *      exports.traktExchange = traktOauth.traktExchange;
 *      exports.traktRefresh = traktOauth.traktRefresh;
 *      exports.traktDisconnect = traktOauth.traktDisconnect;
 *
 * 2. Set your Trakt credentials in Firebase Functions config:
 *
 *      firebase functions:config:set \
 *        trakt.client_id="YOUR_TRAKT_CLIENT_ID" \
 *        trakt.client_secret="YOUR_TRAKT_CLIENT_SECRET" \
 *        trakt.redirect_uri="https://YOUR_DOMAIN/trakt-callback.html"
 *
 *    (For Firebase Functions v2 or newer, use Secret Manager instead. See
 *    https://firebase.google.com/docs/functions/config-env.)
 *
 * 3. Deploy:   firebase deploy --only functions
 *
 * 4. Copy the deployed function URLs (shown in the deploy output) and paste
 *    them into the TRAKT_EXCHANGE_URL etc. constants in index.html.
 *
 * 5. In the Trakt application settings (https://trakt.tv/oauth/applications),
 *    set the Redirect URI field to the same value you used for
 *    trakt.redirect_uri above.
 */

const functions = require('firebase-functions');

// Read Trakt creds from Firebase Functions config.
// If you're using Functions v2, swap these for the new params/secrets API.
function traktConfig() {
  const cfg = functions.config().trakt || {};
  return {
    clientId: cfg.client_id || '',
    clientSecret: cfg.client_secret || '',
    redirectUri: cfg.redirect_uri || ''
  };
}

// CORS — allow only your own deployed origin(s). Update this list to match
// wherever index.html is actually served from (Firebase Hosting, Netlify, etc).
// Leaving '*' here is a footgun: a malicious site could initiate the exchange
// flow. Locking to your domain prevents that.
const ALLOWED_ORIGINS = [
  'https://couchtonight.app',
  'https://queuenight-84044.web.app',
  'https://queuenight-84044.firebaseapp.com',
];

function setCors(req, res) {
  const origin = req.get('origin') || '';
  if (ALLOWED_ORIGINS.includes(origin)) {
    res.set('Access-Control-Allow-Origin', origin);
  }
  res.set('Access-Control-Allow-Methods', 'POST, OPTIONS');
  res.set('Access-Control-Allow-Headers', 'Content-Type');
  res.set('Access-Control-Max-Age', '3600');
}

// Exchange an authorization code for an access token + refresh token.
// Called by the client right after the user returns from the Trakt auth page
// with a ?code=... query param.
exports.traktExchange = functions.https.onRequest(async (req, res) => {
  setCors(req, res);
  if (req.method === 'OPTIONS') { res.status(204).send(''); return; }
  if (req.method !== 'POST') { res.status(405).json({ error: 'method_not_allowed' }); return; }

  const cfg = traktConfig();
  if (!cfg.clientId || !cfg.clientSecret || !cfg.redirectUri) {
    res.status(500).json({ error: 'server_not_configured' }); return;
  }

  const code = (req.body && req.body.code) || '';
  if (!code) { res.status(400).json({ error: 'missing_code' }); return; }

  try {
    const r = await fetch('https://api.trakt.tv/oauth/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        code,
        client_id: cfg.clientId,
        client_secret: cfg.clientSecret,
        redirect_uri: cfg.redirectUri,
        grant_type: 'authorization_code'
      })
    });
    if (!r.ok) {
      const text = await r.text().catch(() => '');
      console.error('Trakt exchange failed', r.status, text);
      res.status(502).json({ error: 'trakt_exchange_failed', status: r.status });
      return;
    }
    const data = await r.json();
    // Return only what the client needs. Don't echo the client secret or the
    // raw Trakt response (which might include extra fields we shouldn't expose).
    res.status(200).json({
      accessToken: data.access_token,
      refreshToken: data.refresh_token,
      expiresIn: data.expires_in,
      createdAt: data.created_at,
      scope: data.scope
    });
  } catch (err) {
    console.error('Trakt exchange error', err);
    res.status(500).json({ error: 'exchange_error' });
  }
});

// Refresh an expired access token using a refresh token.
// Called by the client when a Trakt API call returns 401 or when the cached
// token is near expiry.
exports.traktRefresh = functions.https.onRequest(async (req, res) => {
  setCors(req, res);
  if (req.method === 'OPTIONS') { res.status(204).send(''); return; }
  if (req.method !== 'POST') { res.status(405).json({ error: 'method_not_allowed' }); return; }

  const cfg = traktConfig();
  if (!cfg.clientId || !cfg.clientSecret || !cfg.redirectUri) {
    res.status(500).json({ error: 'server_not_configured' }); return;
  }

  const refreshToken = (req.body && req.body.refreshToken) || '';
  if (!refreshToken) { res.status(400).json({ error: 'missing_refresh_token' }); return; }

  try {
    const r = await fetch('https://api.trakt.tv/oauth/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        refresh_token: refreshToken,
        client_id: cfg.clientId,
        client_secret: cfg.clientSecret,
        redirect_uri: cfg.redirectUri,
        grant_type: 'refresh_token'
      })
    });
    if (!r.ok) {
      const text = await r.text().catch(() => '');
      console.error('Trakt refresh failed', r.status, text);
      // A 401 here means the refresh token itself is dead (user revoked access,
      // or it's been over a year). Client should treat this as "disconnected"
      // and prompt the user to reconnect.
      res.status(r.status === 401 ? 401 : 502).json({ error: 'trakt_refresh_failed', status: r.status });
      return;
    }
    const data = await r.json();
    res.status(200).json({
      accessToken: data.access_token,
      refreshToken: data.refresh_token,
      expiresIn: data.expires_in,
      createdAt: data.created_at,
      scope: data.scope
    });
  } catch (err) {
    console.error('Trakt refresh error', err);
    res.status(500).json({ error: 'refresh_error' });
  }
});

// Revoke a user's Trakt tokens. The client calls this when the user taps
// Disconnect. Revocation at Trakt is best-effort; even if it fails, the client
// should still clear its local tokens.
exports.traktDisconnect = functions.https.onRequest(async (req, res) => {
  setCors(req, res);
  if (req.method === 'OPTIONS') { res.status(204).send(''); return; }
  if (req.method !== 'POST') { res.status(405).json({ error: 'method_not_allowed' }); return; }

  const cfg = traktConfig();
  if (!cfg.clientId || !cfg.clientSecret) {
    res.status(500).json({ error: 'server_not_configured' }); return;
  }

  const token = (req.body && req.body.accessToken) || '';
  if (!token) { res.status(400).json({ error: 'missing_token' }); return; }

  try {
    const r = await fetch('https://api.trakt.tv/oauth/revoke', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        token,
        client_id: cfg.clientId,
        client_secret: cfg.clientSecret
      })
    });
    // Trakt returns 200 even when the token is already invalid, so we treat
    // anything non-5xx as success from the client's perspective.
    if (r.status >= 500) {
      res.status(502).json({ error: 'trakt_revoke_failed' });
      return;
    }
    res.status(200).json({ ok: true });
  } catch (err) {
    console.error('Trakt revoke error', err);
    // Client will clear local tokens anyway; we don't block the flow on this.
    res.status(200).json({ ok: false, note: 'revoke_errored_but_client_should_proceed' });
  }
});
