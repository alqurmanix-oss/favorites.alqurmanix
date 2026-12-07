const assert = require('node:assert/strict');
const { migrateGuestPayload } = require('./aqx-guest-migration.js');
(async () => {
  const calls = [];
  const fetchImpl = async (url, options) => {
    const parsed = new URL(url), path = parsed.pathname;
    calls.push({ path, search: parsed.search, options, body: options.body ? JSON.parse(options.body) : null });
    if (path.endsWith('/collections') && options.method === 'GET') return response(200, { collections: [] });
    if (path.endsWith('/collections') && options.method === 'POST') return response(201, { collection: { id: 'new-col-1' } });
    if (path.endsWith('/entries') && options.method === 'GET') {
      const offset = Number(parsed.searchParams.get('offset') || 0);
      return offset === 0 ? response(200, { items: [{ canonical_url: 'https://already.example/saved' }], total: 1 }) : response(200, { items: [], total: 1 });
    }
    if (path.endsWith('/entries') && options.method === 'POST') return response(200, { saved: JSON.parse(options.body).items.length });
    throw new Error('Unexpected request ' + options.method + ' ' + path);
  };
  function response(status, data) { return { ok: status >= 200 && status < 300, status, json: async () => data }; }
  const result = await migrateGuestPayload({
    supabaseUrl: 'https://example.supabase.co', publishableKey: 'sb_publishable_test',
    accessToken: 'test-session-token', fetchImpl,
    payload: { collections: [{ id: 'old-col-1', name: 'Reading', description: 'Saved pages' }], favorites: [
      { url: 'https://example.com/a', title: 'A', collection_id: 'old-col-1', source_type: 'blogger', source_language: 'ar', tags: ['x'] },
      { url: 'https://example.com/a#section', title: 'Duplicate', collection_id: 'old-col-1' },
      { url: 'https://github.com/acme/project', title: 'Repo', source_type: 'github' },
      { url: 'https://already.example/saved#top', title: 'Already in account' },
      { url: 'not a url', title: 'Invalid' }
    ]}
  });
  assert.equal(result.success, true);
  assert.equal(result.guestItemsRead, 5);
  assert.equal(result.uniqueValidItems, 2);
  assert.equal(result.duplicatesAlreadyInAccount, 1);
  assert.equal(result.accountFavoritesChecked, 1);
  assert.equal(result.invalidItemsSkipped, 1);
  assert.equal(result.collectionsCreated, 1);
  assert.equal(result.itemsSubmitted, 2);
  assert.equal(result.guestVaultDeleted, false);
  const posts = calls.filter(c => c.path.endsWith('/entries') && c.options.method === 'POST');
  assert.equal(posts.length, 2);
  const imported = posts.flatMap(c => c.body.items);
  assert.equal(imported[0].canonical_url, 'https://example.com/a');
  assert.equal(imported[0].collection_id, 'new-col-1');
  assert.equal(imported[0].source_type, 'blogger');
  assert.equal(imported[0].source_language, 'ar');
  assert.equal(imported[0].metadata.aqx_guest_collection_id, 'old-col-1');
  assert.equal(calls.every(c => c.options.headers.authorization === 'Bearer test-session-token'), true);
  console.log('PASS: account dedupe, guest dedupe, canonicalization, collection mapping, metadata, auth headers, non-destructive behavior');
})();
