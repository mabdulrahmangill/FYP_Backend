/**
 * NoSQL-injection protection (SRS 3.5.4).
 * Recursively removes keys that start with "$" or contain "." from request
 * payloads so operators like {"$gt": ""} can never reach a Mongo query.
 */
function clean(value) {
  if (Array.isArray(value)) return value.map(clean);
  if (value && typeof value === 'object') {
    const out = {};
    for (const [k, v] of Object.entries(value)) {
      if (k.startsWith('$') || k.includes('.')) continue;
      out[k] = clean(v);
    }
    return out;
  }
  return value;
}

export function sanitizeRequest(req, _res, next) {
  if (req.body && typeof req.body === 'object') req.body = clean(req.body);
  if (req.params) req.params = clean(req.params);
  if (req.query && typeof req.query === 'object') {
    const cleaned = clean({ ...req.query });
    for (const k of Object.keys(req.query)) delete req.query[k];
    Object.assign(req.query, cleaned);
  }
  next();
}
