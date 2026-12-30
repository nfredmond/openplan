-- STOP unless every running copy of the app contains both reader changes,
-- 15dbb46ca295b130d6c479b60fdff64381889e80 and e04474aa4 (or verified
-- equivalents). The README says how to check.
-- Do not install on an older app. SQL cannot check the running app commit.
SELECT count(*) AS comments_with_code FROM public.engagement_items
WHERE metadata_json ? 'source_fingerprint';
SELECT count(*) AS history_with_code FROM public.engagement_item_history
WHERE record_json->'metadata_json' ? 'source_fingerprint';
SELECT count(*) AS receipts_with_code FROM public.engagement_response_write_receipts
WHERE payload_json#>'{sourceBefore,metadata_json}' ? 'source_fingerprint'
   OR payload_json#>'{sourceAfter,metadata_json}' ? 'source_fingerprint';
