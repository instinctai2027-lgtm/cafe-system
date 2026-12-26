import pathlib

p = pathlib.Path('src/db/schema.ts')
s = p.read_text()

anchor = """/* -------------------------------------------------------------------------- */
/* Manager calls                                                              */
/* -------------------------------------------------------------------------- */"""
assert s.count(anchor) == 1

block = '''/* -------------------------------------------------------------------------- */
/* Rate limits                                                                */
/* -------------------------------------------------------------------------- */

/**
 * Fixed-window counters, in the database rather than in memory.
 *
 * The app runs on serverless functions: a counter in a module variable is reset
 * whenever a new instance starts, so it limits nothing. One row per bucket, one
 * atomic upsert per request, and old rows are swept by the same statement that
 * touches them (see `enforceRateLimit`).
 *
 * Buckets are deliberately specific - an IP, a QR token, a user and a purpose -
 * because a single global limit would throttle the cashier's own screens.
 */
export const rateLimits = pgTable(
  'rate_limits',
  {
    bucket: text('bucket').primaryKey(),
    windowStart: timestamp('window_start', { withTimezone: true }).notNull(),
    count: integer('count').notNull().default(0),
  },
  (t) => [index('rate_limits_window_idx').on(t.windowStart)],
);

'''
s = s.replace(anchor, block + anchor)
p.write_text(s)
print('schema ok')
