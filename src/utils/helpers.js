/** Small shared helpers: response envelope, async wrapper, pagination, text utils. */

/** SRS 3.8.1: every API response is { success, message, data }. */
export const sendSuccess = (res, data = null, message = 'OK', status = 200) =>
  res.status(status).json({ success: true, message, data });

/** Wrap async route handlers so rejected promises reach the error middleware. */
export const asyncHandler = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

/** Parse ?page & ?limit into safe numbers. */
export function getPagination(query, defaultLimit = 10, maxLimit = 100) {
  const page = Math.max(1, parseInt(query.page, 10) || 1);
  const limit = Math.min(maxLimit, Math.max(1, parseInt(query.limit, 10) || defaultLimit));
  return { page, limit, skip: (page - 1) * limit };
}

export const pageMeta = (total, page, limit) => ({
  total,
  page,
  limit,
  pages: Math.max(1, Math.ceil(total / limit)),
});

/** Escape user text before using it inside a RegExp. */
export const escapeRegex = (s) => String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Normalise a skill: trim, collapse whitespace, lowercase for comparison. */
export const normSkill = (s) => String(s || '').trim().replace(/\s+/g, ' ').toLowerCase();

/** Clean a list of skills/tags: trim, dedupe (case-insensitive), cap length. */
export function cleanTags(input, max = 30) {
  const arr = Array.isArray(input) ? input : typeof input === 'string' ? input.split(',') : [];
  const seen = new Set();
  const out = [];
  for (const raw of arr) {
    const t = String(raw || '').trim().replace(/\s+/g, ' ').slice(0, 40);
    const k = t.toLowerCase();
    if (t && !seen.has(k)) {
      seen.add(k);
      out.push(t);
    }
    if (out.length >= max) break;
  }
  return out;
}

export const TASK_CATEGORIES = [
  'Development',
  'Design',
  'Writing & Content',
  'Marketing',
  'Data & Analytics',
  'Research',
  'Video & Media',
  'Other',
];
