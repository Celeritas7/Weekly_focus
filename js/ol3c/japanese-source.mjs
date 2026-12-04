import { createVerifiedRest, TechnicalSessionError } from './verified-rest.mjs';

export const TECHNICAL_REF = 'ulgrfumbwjovbjzjiems';
export const JAPANESE_READS = Object.freeze([
  'japanese_user_reviews', 'japanese_unified_words', 'japanese_unified_word_books',
  'japanese_self_study_topics', 'japanese_self_study_words', 'japanese_unified_user_progress',
  'japanese_v_words_per_day', 'japanese_vocabulary', 'japanese_v_vocabulary_full'
]);

// Source-only read bridge. No import from the current Weekly Focus entry point.
// These are observed source dependencies; no public-content approval is implied.
export function createJapaneseSource({ publishableKey, createClient, fetchImpl, onInvalidate }) {
  const api = createVerifiedRest({ projectRef: TECHNICAL_REF, publishableKey, createClient,
    fetchImpl, onInvalidate, resources: Object.fromEntries(JAPANESE_READS.map(name => [name, ['GET']])) });
  async function run(action) {
    const lease = await api.begin();
    const scope = Object.freeze({
      uid: lease.uid,
      assert: () => api.assert(lease),
      async get(path, count = false) {
        if (typeof path !== 'string' || !/^[a-z][a-z0-9_]*(?:\?[^#\r\n]*)?$/.test(path))
          throw new TechnicalSessionError('TECHNICAL_RESOURCE_DENIED');
        const separator = path.indexOf('?');
        const table = separator < 0 ? path : path.slice(0, separator);
        const query = separator < 0 ? '' : path.slice(separator + 1);
        const result = await api.request(lease, table, { query, prefer: count ? 'count=exact' : undefined });
        return { rows: result.data, total: count ? result.total : null };
      }
    });
    try {
      const value = await action(scope);
      await api.assert(lease);
      return value;
    } finally { api.release(lease); }
  }
  return Object.freeze({ run, close: () => api.close() });
}
