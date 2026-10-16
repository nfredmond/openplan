import { SupabaseClient } from '/home/nathaniel/.t3/worktrees/openplan/t3-0f743997/openplan/node_modules/@supabase/supabase-js/dist/index.mjs';
import { PostgrestClient } from '/home/nathaniel/.t3/worktrees/openplan/t3-0f743997/openplan/node_modules/@supabase/postgrest-js/dist/index.mjs';

/** Configure the genuine SDK at construction. Supabase does not forward db.retry. */
export class NoReplaySupabaseClient extends SupabaseClient {
  constructor(url, key, options) {
    super(url, key, options);
    const original = this.rest;
    this.rest = new PostgrestClient(original.url, {
      headers:original.headers, schema:original.schemaName, fetch:original.fetch,
      urlLengthLimit:original.urlLengthLimit, retry:false,
    });
  }
}
