-- Read only. Existing programs above the limit can still shed or swap links.
SELECT program_id, count(*) AS link_count
FROM public.program_links
GROUP BY program_id HAVING count(*) > 500
ORDER BY program_id;
