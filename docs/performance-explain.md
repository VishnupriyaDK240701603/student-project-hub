# Database Performance & Query Plan Verification

**Student Project Hub**
**Target**: Query access patterns and staging verification

The repository includes indexes for common filters, joins, and sort orders. A
chosen index and query plan depend on actual table size, data distribution,
PostgreSQL statistics, and Supabase's RLS-expanded query. The earlier plan
figures in this document were illustrative, not measurements from a live
project; do not use them as production performance evidence.

## Verify on staging

After applying migrations to a staging project with representative data, use
the Supabase SQL Editor to inspect real plans. `EXPLAIN ANALYZE` executes the
query, so run it only against safe read-only `SELECT` statements.

```sql
EXPLAIN (ANALYZE, BUFFERS)
SELECT id, created_at
FROM public.notifications
WHERE user_id = '<test-user-uuid>'
ORDER BY created_at DESC
LIMIT 60;

EXPLAIN (ANALYZE, BUFFERS)
SELECT id, created_at
FROM public.room_files
WHERE room_id = '<test-room-uuid>'
ORDER BY created_at DESC;

EXPLAIN (ANALYZE, BUFFERS)
SELECT task_id, file_name
FROM public.task_attachments
WHERE task_id = '<test-task-uuid>';
```

Check that plans use appropriate indexes when selective, that returned row
counts match expectations, and that buffer reads and execution time are
reasonable under representative staging data. Small tables may correctly use
sequential scans; do not force index use based on a plan label alone.

New indexes for these query patterns are defined in
`supabase/migrations/20261221000000_query_access_indexes.sql`. Review index
usage and write overhead again after deployment before adding further indexes.
