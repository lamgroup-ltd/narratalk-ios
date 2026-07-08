// Read-only App Store Connect check: beta groups, public link state, and build 14
// external testing status. Signs an ES256 JWT with the ASC API key (.p8).
const fs = require('fs');
const crypto = require('crypto');
const https = require('https');

const KEY_ID = 'H8RTZXZRK2';
const ISSUER = '995a3ab9-6457-4709-9fb6-e625f47b2ea2';
const APP_ID = '6777590509';
const p8 = fs.readFileSync(__dirname + '/../credentials/AuthKey_H8RTZXZRK2.p8', 'utf8');

const b64url = (b) => Buffer.from(b).toString('base64').replace(/=/g, '').replace(/\+/g, '-').replace(/\//g, '_');
const now = Math.floor(Date.now() / 1000);
const header = b64url(JSON.stringify({ alg: 'ES256', kid: KEY_ID, typ: 'JWT' }));
const payload = b64url(JSON.stringify({ iss: ISSUER, iat: now, exp: now + 600, aud: 'appstoreconnect-v1' }));
const signingInput = `${header}.${payload}`;
const sig = crypto.createSign('SHA256').update(signingInput).sign({ key: p8, dsaEncoding: 'ieee-p1363' });
const JWT = `${signingInput}.${b64url(sig)}`;

function get(path) {
  return new Promise((resolve, reject) => {
    const req = https.request(
      { host: 'api.appstoreconnect.apple.com', path, method: 'GET', headers: { Authorization: `Bearer ${JWT}` } },
      (res) => {
        let data = '';
        res.on('data', (d) => (data += d));
        res.on('end', () => {
          try { resolve({ status: res.statusCode, body: JSON.parse(data) }); }
          catch { resolve({ status: res.statusCode, body: data }); }
        });
      },
    );
    req.on('error', reject);
    req.end();
  });
}

(async () => {
  // 1. Beta groups (external + internal), with public link fields.
  const groups = await get(`/v1/apps/${APP_ID}/betaGroups?fields[betaGroups]=name,isInternalGroup,publicLinkEnabled,publicLink,publicLinkLimitEnabled,publicLinkLimit,createdDate&limit=50`);
  console.log('=== BETA GROUPS (status ' + groups.status + ') ===');
  if (Array.isArray(groups.body.data)) {
    for (const g of groups.body.data) {
      const a = g.attributes || {};
      console.log(JSON.stringify({
        id: g.id, name: a.name, internal: a.isInternalGroup,
        publicLinkEnabled: a.publicLinkEnabled, publicLink: a.publicLink,
        publicLinkLimitEnabled: a.publicLinkLimitEnabled, publicLinkLimit: a.publicLinkLimit,
      }));
    }
  } else {
    console.log(JSON.stringify(groups.body).slice(0, 800));
  }

  // 2. Build 14: find it and its external beta state.
  const builds = await get(`/v1/builds?filter[app]=${APP_ID}&filter[version]=14&fields[builds]=version,processingState,expired,uploadedDate&include=betaAppReviewSubmission&fields[betaAppReviewSubmissions]=betaReviewState&limit=5`);
  console.log('\n=== BUILD 14 (status ' + builds.status + ') ===');
  if (Array.isArray(builds.body.data)) {
    for (const b of builds.body.data) {
      console.log('build', JSON.stringify({ id: b.id, ...b.attributes }));
    }
    if (Array.isArray(builds.body.included)) {
      for (const inc of builds.body.included) {
        if (inc.type === 'betaAppReviewSubmissions') console.log('betaReview', JSON.stringify(inc.attributes));
      }
    }
    // 3. Which groups is build 14 actually attached to? (Confirms the public link serves it.)
    // Query from the group side: list builds attached to the Public Beta group.
    const PUBLIC_GROUP = '599d6938-e4ce-4727-9f85-3988fdc91003';
    const gb = await get(`/v1/betaGroups/${PUBLIC_GROUP}/builds?fields[builds]=version,expired,processingState&limit=30`);
    console.log('\n=== PUBLIC BETA GROUP -> BUILDS (status ' + gb.status + ') ===');
    if (Array.isArray(gb.body.data)) {
      for (const b of gb.body.data) console.log(JSON.stringify({ version: b.attributes.version, expired: b.attributes.expired, state: b.attributes.processingState }));
      console.log('build 14 in public group:', gb.body.data.some((b) => b.attributes.version === '14'));
    } else {
      console.log(JSON.stringify(gb.body).slice(0, 600));
    }
  } else {
    console.log(JSON.stringify(builds.body).slice(0, 800));
  }
})().catch((e) => { console.error('ERR', e.message); process.exit(1); });
