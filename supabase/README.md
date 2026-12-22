# Supabase database setup

This folder is the source for a fresh database setup. `schema.sql` is the canonical ordered fresh-install script for a new, empty Supabase project only. It must not be run against a database with existing project data. Apply it as one script so its final contract and security definitions take effect.

The application contract currently keeps `rooms.initial_request_id` synchronized with `rooms.request_id`, and `messages.reply_to_id` synchronized with `messages.parent_message_id`. New code should use `initial_request_id` and `reply_to_id`; the original names remain for existing SQL functions. `application_files.file_name` is required, and notifications use `link`.

Before using this schema for real student data, apply it to a disposable Supabase project and run the application’s RLS and feature checks. Never put service-role keys in SQL or browser code.

For an existing deployment, apply the incremental SQL files in `migrations/` instead of rerunning `schema.sql`. The team-request hardening migration requires any existing headcount values above 10 to be resolved before it can be applied.
