import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

import { loadSchemaInventory } from "./migrations/schema-inventory";

/**
 * COLUMNS NOTHING IN THE APPLICATION EVER NAMES — counted, categorised, and
 * ratcheted.
 *
 * CLAUDE.md ranks a reachability sweep first in the audit order, and names three
 * kinds: routes nothing calls, exports nothing imports, and COLUMNS NOTHING
 * SELECTS. The first has `every-api-route-has-a-caller.test.ts`. The second is
 * knip, which runs in `qa:gate`. The third had nothing, and it is the one that
 * hides the repository's signature defect: a capability that looks shipped
 * because the schema is there.
 *
 * A column the application never names is one of three things, and the
 * difference is the whole point of this file:
 *
 *   INERT      Deliberately-dead schema. The Stripe and request-access tables
 *              were emptied of code in 2026-07-24 and their columns left in
 *              place on purpose — CLAUDE.md: "dead schema no code reads is
 *              inert, and dropping it is irreversible against a hosted
 *              database". These must stay unread.
 *   WRITE_ONLY Something records it and nothing surfaces it. Usually a
 *              provenance or vintage stamp, which is exactly the sort of thing
 *              an agency needs and nobody misses until they are asked to defend
 *              a number.
 *   READ_IN_SQL Read by a view, an RPC or a policy rather than by TypeScript.
 *              Not a gap at all — but invisible to a scan of `src/`, so it has
 *              to be named or it looks like one.
 *   UNBUILT    Neither written nor read. The schema implies a capability that
 *              does not exist. `network_package_versions.file_hash` carries the
 *              comment "SHA-256 hash of the primary network bundle for
 *              integrity verification" — there is no such verification, and no
 *              hash. A reviewer reading the schema would conclude otherwise.
 *
 * WHAT THIS DOES NOT PROVE. A column read through `select("*")` is invisible to
 * it (nine files do that), and a name shared with an unrelated identifier counts
 * as used. So it UNDER-reports: everything it finds is real, and it finds less
 * than everything. That direction is deliberate — a noisy guard gets an
 * allowlist entry instead of a fix.
 *
 * MEASURED 2026-08-07 against the live catalog: 1,794 columns in public base
 * tables, 45 named nowhere in `src/`. TWO have already left the list:
 * `network_package_versions.file_hash` is written at ingest as a digest of the
 * nodes and links a version was built from — and investigating it CORRECTED the
 * entry that described it, because there is no "primary network bundle" to
 * checksum: content arrives as parsed GeoJSON in a request body, so the
 * column's original premise never matched the design. And
 * `equity_tract_designations.retrieved_at` was WRITE_ONLY until the sweep found
 * it. Its table is unused since 2026-12-24, when the loader that filled it was
 * removed because no analysis read the rows.
 */

const APP_ROOT = path.join(__dirname, "..", "..");
const SRC = path.join(APP_ROOT, "src");

type Category = "INERT" | "WRITE_ONLY" | "UNBUILT" | "READ_IN_SQL";

/**
 * Every column the application never names, with what it is and why.
 *
 * A RATCHET: entries may be removed — by reading the column, or by deleting it
 * in a migration — and the staleness assertion below fails if one stops being
 * unread. Adding a line means arguing that a new column should exist without a
 * reader.
 */
const UNREAD_COLUMNS: ReadonlyArray<{
  column: string;
  category: Category;
  reason: string;
}> = [
  { column: "submittal_steps.from_status", category: "READ_IN_SQL", reason: "Withdrawing the latest step restores the status that preceded it when the outcome still applies." },
  { column: "submittal_steps.from_cycle", category: "READ_IN_SQL", reason: "Withdrawing a resubmission restores the prior review round in record_submittal_step." },
  { column: "submittal_steps.from_submitted_at", category: "READ_IN_SQL", reason: "Withdrawing the first recorded send can restore an earlier date kept before review history existed." },
  { column: "submittal_steps.request_hash", category: "READ_IN_SQL", reason: "The save compares the original request digest to refuse changed retries of the same review." },
  { column: "submittal_steps.saved_at", category: "READ_IN_SQL", reason: "An exact retry returns the original parent version even after a later review is recorded." },
  { column: "program_schedule_editions.request_hash", category: "READ_IN_SQL", reason: "save_program_schedule checks that a retried request has the same content and expected revision." },
  { column: "report_deliveries.request_hash", category: "READ_IN_SQL", reason: "record_report_delivery compares the saved fingerprint on retry to refuse changed content. The report page never needs the hash." },
  { column: "request_cost_links.spend_day", category: "READ_IN_SQL", reason: "read_request_costs returns the original cost date as day for the request and printed worksheet, even after the project changes." },
  { column: "request_cost_links.spend_amount", category: "READ_IN_SQL", reason: "read_request_costs returns the recorded amount as cost so listedCosts can flag a later correction to the source." },
  { column: "request_receipts.request_hash", category: "READ_IN_SQL", reason: "record_request_receipts uses the original hash to refuse a retry with different deposits." },
  { column: "request_cost_links.request_hash", category: "READ_IN_SQL", reason: "set_request_costs compares the saved digest when a caller retries the same request identifier with a different list or reason." },
  { column: "safety_road_cells.looked_up_at", category: "WRITE_ONLY", reason: "The database records when a map cell was answered, so someone checking a cell can compare it with the Census service. A finished cell does not expire, so no reader depends on it." },
  { column: "safety_road_context_features.source_feature_id", category: "WRITE_ONLY", reason: "Part of the unique key of the road lines kept for reports frozen before road names moved to safety_road_cells. Nothing writes these rows any more, and redrawing a frozen map matches lines by shape, not by this number." },
  { column: "award_contributions.request_hash", category: "READ_IN_SQL", reason: "record_award_contribution refuses a retry with changed content by comparing its saved fingerprint." },
  { column: "measure_retention_payments.request_hash", category: "READ_IN_SQL", reason: "record_measure_retention_payment compares this fingerprint on retry to refuse a different payment under the same request ID." },
  { column: "billing_invoice_records.over_ceiling_history", category: "READ_IN_SQL", reason: "guard_reimbursement_request_terms compares each prior event list against attempted edits and appends the reviewed claim to that list. Staff see the explanation for the current award. The application does not display prior awards’ explanations." },
  { column: "funding_award_handoff_sources.export_id", category: "READ_IN_SQL", reason: "The source-family CHECK binds an application_pdf reference to its export row. The current state RPC explicitly refuses application exports without immutable upload checksums; this column does not establish export-retention support." },
  { column: "funding_award_handoff_sources.object_name", category: "READ_IN_SQL", reason: "guard_handoff_source_object matches the retained bucket and object name before allowing a storage replacement or deletion. TypeScript verifies newly reconstructed authorized source receipts instead of selecting this ledger field." },
  { column: "funding_award_handoff_sources.object_identity", category: "WRITE_ONLY", reason: "The apply transaction retains the verified storage identity for source audit. Current verification compares the live authorized snapshot with the reviewed receipt; no current reader selects this separate retained column." },
  { column: "funding_award_handoff_occurrences.prior_occurrence_id", category: "READ_IN_SQL", reason: "The apply transaction retains the exact prior occurrence link. award_handoff_state includes it through to_jsonb(x) when hashing the complete current occurrence set, while the staff fulfillment projection exposes the requirement and linked records." },
  { column: "project_submittals.handoff_condition_key", category: "READ_IN_SQL", reason: "The handoff command writes the source condition identity and award_handoff_state retains the complete submittal through to_jsonb(t) in its outcome snapshot. Current staff readers obtain condition keys from the occurrence fulfillment view." },
  { column: "project_submittals.handoff_occurrence_key", category: "READ_IN_SQL", reason: "The handoff command writes the source occurrence identity and award_handoff_state retains the complete submittal through to_jsonb(t) in its outcome snapshot. Current staff readers obtain occurrence keys from the occurrence fulfillment view." },
  { column: "project_milestones.handoff_condition_key", category: "READ_IN_SQL", reason: "The apply transaction coalesces the retained original condition key when carrying or adopting a milestone. SQL outcome snapshots also retain the complete milestone; staff readers use the current occurrence fulfillment view for condition identity." },
  { column: "project_milestones.handoff_occurrence_key", category: "READ_IN_SQL", reason: "The apply transaction coalesces the retained original occurrence key when carrying or adopting a milestone. SQL outcome snapshots also retain the complete milestone; staff readers use the current occurrence fulfillment view for occurrence identity." },
  { column: "report_safety_comparison_revisions.acquisition_id", category: "READ_IN_SQL", reason: "The source-mutation fence locates retained comparisons by acquisition identity, and generation locks that exact acquisition before checking retained source custody." },
  { column: "report_safety_comparison_members.members_text", category: "READ_IN_SQL", reason: "The JSON equality constraint compares the original serialized member manifest with members; the generated digest hashes these retained bytes. Application exports use the structured manifest." },
  { column: "report_safety_comparison_members.members_hash", category: "WRITE_ONLY", reason: "The database stores a digest of the serialized internal member manifest. No current application or SQL reader selects this digest; it is retained audit metadata, not a claimed verification result." },
  { column: "rtp_extraction_runs.manual_request_id", category: "READ_IN_SQL", reason: "stage_rtp_manual_source_proposal locates the retained run by workspace and request identity; the partial unique index prevents a second run for that same request." },
  { column: "rtp_extraction_runs.manual_request_payload", category: "READ_IN_SQL", reason: "stage_rtp_manual_source_proposal compares the complete retained request JSON on retry before returning the original candidate, refusing a changed payload." },
  { column: "rtp_extraction_runs.manual_payload_sha256", category: "READ_IN_SQL", reason: "stage_rtp_manual_source_proposal compares the retained request digest on retry alongside the original payload before returning the existing proposal." },
  { column: "rtp_extraction_runs.manual_authorship", category: "READ_IN_SQL", reason: "The rtp_manual_run_shape constraint requires authenticated_user authorship for a manual run; the identity trigger preserves that stored distinction from model output." },
  { column: "funding_opportunity_deadline_changes.old_at", category: "WRITE_ONLY", reason: "The capture trigger retains the previous date for audit. The distinct-date constraint validates the pair; the inbox reads separately stored notice text, not this journal value." },
  { column: "funding_opportunity_deadline_changes.new_at", category: "WRITE_ONLY", reason: "The capture trigger retains the replacement date, including null for a cleared date. The inbox reads separately stored notice text and does not select this journal value." },
  { column: "funding_opportunity_deadline_changes.opportunity_title", category: "WRITE_ONLY", reason: "The trigger snapshots the title so later opportunity edits or deletion do not rewrite the original fact. Current application readers select the notice title rather than this journal field." },
  { column: "funding_opportunity_deadline_changes.actor_user_id", category: "WRITE_ONLY", reason: "The trigger retains auth.uid(), including null for an unknown actor, without an account foreign key. The inbox reads notice text; no current application reader selects this retained identity." },
  { column: "funding_opportunity_deadline_changes.creator_user_id", category: "WRITE_ONLY", reason: "The trigger snapshots the opportunity creator without an account foreign key. Recipient selection uses NEW.created_by before insertion; no current application reader selects this journal identity." },
  { column: "funding_opportunity_deadline_changes.recipient_status", category: "WRITE_ONLY", reason: "The trigger retains whether the creator is a current member, absent member or unknown. Its enum check validates storage; notification selection uses the local variable, not a journal read." },
  { column: "model_population_checkpoint_receipts.context_json", category: "READ_IN_SQL", reason: "The inspection and replacement resolver compare context_json against model_population_input_context before exposing a registered checkpoint." },
  { column: "model_population_checkpoint_receipts.deployment_id", category: "WRITE_ONLY", reason: "Registration retains the deployment identity as a standalone audit field. Retry readers compare the complete request_payload, which also contains this identity, rather than selecting this field." },
  { column: "model_population_checkpoint_receipts.origin_run", category: "READ_IN_SQL", reason: "Checkpoint registration restores the original model_runs record from origin_run; replacement and resolution return its original population source profile." },
  { column: "model_population_checkpoint_receipts.response_payload", category: "READ_IN_SQL", reason: "Exact registration retries return saved.response_payload; The replacement resolver returns c.response_payload as the original registration." },
  { column: "model_population_replacement_receipts.response_payload", category: "READ_IN_SQL", reason: "Exact replacement retries return saved.response_payload after comparing the complete original request payload." },
  { column: "model_population_replacement_receipts.source_state", category: "READ_IN_SQL", reason: "The unique source_run_id, checkpoint_id and source_state constraint reads the exact source snapshot to prevent duplicate replacements for that recorded state." },
  { column: "node_queue_process_observations.build_sha", category: "READ_IN_SQL", reason: "The service-only process writer compares the captured build on every sequence and exact replay. Process identity cannot silently move to another build; the health reader does not publish this field." },
  { column: "model_execution_custody_enrollment.observed_at", category: "READ_IN_SQL", reason: "The scoped recovery reader returns the observed enrollment time without inferring historical execution." },
  { column: "model_stage_execution_starts.observed_at", category: "READ_IN_SQL", reason: "The scoped recovery reader returns the latest observed start with its count. This does not prove current ownership or completion." },
  { column: "model_run_recovery_receipts.prior_run", category: "WRITE_ONLY", reason: "Abandonment and historical keep-or-close decisions retain the original parent snapshot for audit. No current application reader exposes this stored snapshot." },
  { column: "model_run_recovery_receipts.prior_stages", category: "WRITE_ONLY", reason: "Abandonment and historical keep-or-close decisions retain original stage snapshots for audit. No current application reader exposes these stored snapshots." },
  { column: "model_run_recovery_receipts.prior_attempts", category: "WRITE_ONLY", reason: "Abandonment and historical keep-or-close decisions retain original attempt snapshots for audit. No current application reader exposes these stored snapshots." },
  { column: "model_run_recovery_receipts.response_payload", category: "READ_IN_SQL", reason: "Both recovery commands return the saved response on exact retry without another state change; inspect_model_recovery_status reads the historical decision outcome from it." },
  { column: "workspaces.stage_gate_binding_source", category: "WRITE_ONLY", reason: "Bootstrap passes the binding mode to create_owned_workspace (20261017000010), which writes it in SQL. No application code read it before or after that move; the response reports the resolved binding instead." },
  { column: "model_stage_skip_receipts.blocker_id", category: "WRITE_ONLY", reason: "The retained blocker identity has a foreign key and index for audit. Replay compares request_payload; no current application reader selects this separate column." },
  { column: "model_stage_skip_receipts.response_payload", category: "READ_IN_SQL", reason: "skip_blocked_model_stage returns the retained response on exact retry; model_run_has_retained_commands also reads its outcome." },
  { column: "model_legacy_kpi_receipts.response_payload", category: "READ_IN_SQL", reason: "record_legacy_model_kpi returns the original row after a lost response instead of duplicating the KPI." },
  { column: "model_legacy_artifact_receipts.response_payload", category: "READ_IN_SQL", reason: "record_legacy_model_artifact returns the saved artifact row after committed response loss without inserting another row." },
  { column: "gtfs_feed_versions.ingest_abandoned_at", category: "READ_IN_SQL", reason: "The stale-ingest transaction and version/derived-row triggers read this marker to refuse writes after abandonment." },
  { column: "gtfs_feed_versions.ingest_closed_at", category: "READ_IN_SQL", reason: "Normal failure closure and its version/derived-row triggers read this marker to prevent a closed ingest from resuming." },
  { column: "gtfs_feed_versions.ingest_failure_receipt", category: "READ_IN_SQL", reason: "The failure-closure RPC compares the original request and returns its retained result when the exact call is retried." },
  { column: "model_assessment_command_receipts.response_payload", category: "READ_IN_SQL", reason: "record_legacy_model_assessment returns the original assessment and artifact rows on an exact retry." },
  { column: "model_stage_claim_receipts.response_payload", category: "READ_IN_SQL", reason: "The native command returns the retained response on an exact retry without repeating the original state change." },
  { column: "model_stage_write_receipts.response_payload", category: "READ_IN_SQL", reason: "The native command returns the retained response on an exact retry without repeating the original state change." },
  { column: "model_run_relaunch_receipts.response_payload", category: "READ_IN_SQL", reason: "The native command returns the retained response on an exact retry without repeating the original state change." },
  { column: "model_kpi_write_receipts.response_payload", category: "READ_IN_SQL", reason: "The native command returns the retained response on an exact retry without repeating the original state change." },
  { column: "model_artifact_write_receipts.response_payload", category: "READ_IN_SQL", reason: "The native command returns the retained response on an exact retry without repeating the original state change." },
  { column: "model_attempt_instrument_receipts.response_payload", category: "READ_IN_SQL", reason: "The native command returns the retained response on an exact retry without repeating the original state change." },
  { column: "model_stage_write_context.transaction_id", category: "READ_IN_SQL", reason: "The managed-write trigger requires a private authorization row for txid_current(); the command removes that row before returning." },
  { column: "model_run_write_context.transaction_id", category: "READ_IN_SQL", reason: "The managed-write trigger requires a private authorization row for txid_current(); the command removes that row before returning." },
  { column: "model_kpi_write_context.transaction_id", category: "READ_IN_SQL", reason: "The managed-write trigger requires a private authorization row for txid_current(); the command removes that row before returning." },
  { column: "model_artifact_write_context.transaction_id", category: "READ_IN_SQL", reason: "The managed-write trigger requires a private authorization row for txid_current(); the command removes that row before returning." },
  { column: "model_run_relaunch_receipts.prior_run", category: "WRITE_ONLY", reason: "Relaunch retains the original state before resetting projections. No current application reader exposes this audit snapshot; consumer integration remains open." },
  { column: "model_run_relaunch_receipts.prior_stages", category: "WRITE_ONLY", reason: "Relaunch retains the original state before resetting projections. No current application reader exposes this audit snapshot; consumer integration remains open." },
  { column: "model_run_relaunch_receipts.prior_attempts", category: "WRITE_ONLY", reason: "20261022050000_model_output_preserving_relaunch.sql snapshots the original attempt rows in relaunch_model_run_attempts before revocation for the immutable retry audit. No current application reader selects this saved snapshot." },
  { column: "model_run_relaunch_receipts.retry_transaction_id", category: "READ_IN_SQL", reason: "20261022050000_model_output_preserving_relaunch.sql guard_retained_model_outputs compares retry_transaction_id with txid_current() to scope the run and stage queued-state retry exception to the authorized transaction." },
  { column: "model_stage_attempts.revocation_reason", category: "WRITE_ONLY", reason: "Failure, reaping and relaunch retain the reason an attempt loses ownership. Current output readers classify status but do not expose this reason." },
  { column: "land_use_plan_rule_reconciliation_commands.descriptor_text", category: "WRITE_ONLY", reason: "Original rules are retained for audit and generate descriptor_sha256. Replay returns the original receipt without consulting current rules." },
  { column: "land_use_plan_rule_reconciliation_commands.descriptor_sha256", category: "WRITE_ONLY", reason: "Generated digest preserves the original rule descriptor identity for audit. The application reads the descriptorHash retained in the receipt." },
  { column: "land_use_plan_creation_commands.descriptor_text", category: "WRITE_ONLY", reason: "Original descriptor bytes are retained for creation audit and generate descriptor_sha256. Runtime replay returns the original receipt rather than reading those rules again." },
  { column: "land_use_plan_creation_commands.descriptor_sha256", category: "WRITE_ONLY", reason: "Generated digest supports native audit of the original descriptor bytes. Runtime receipts retain the matching descriptorHash but do not select this generated column." },
  { column: "land_use_plan_context_commands.expected_context_hash", category: "READ_IN_SQL", reason: "The native context command compares the original precondition on replay before returning the retained save receipt." },
  { column: "land_use_plan_context_commands.saved_context", category: "READ_IN_SQL", reason: "The native context command returns the original saved context on retry, including its original author and save time." },
  { column: "land_use_plan_context_commands.saved_context_hash", category: "READ_IN_SQL", reason: "The journal constraint checks the saved context digest and the native retry receipt returns the same contextHash." },
  { column: "land_use_plan_freeze_commands.expected_draft_revision", category: "READ_IN_SQL", reason: "Native replay compares the original draft revision and returns it as draftRevision, preserving the precondition of the accepted freeze." },
  { column: "land_use_plan_freeze_commands.frozen_snapshot_text", category: "READ_IN_SQL", reason: "Original snapshot bytes generate content_hash in the journal; the native freeze receipt returns that digest rather than mutable plan data." },
  { column: "land_use_plan_freeze_commands.review_event_id", category: "READ_IN_SQL", reason: "The native freeze retry returns reviewEventId for the single retained review event; the composite foreign key binds it to the same workspace." },
  { column: "engagement_synthesis_preparation_jobs.seal_sha256", category: "READ_IN_SQL", reason: "Native completion compares the requested original seal, retains its hash, and returns sealSha256 through the scoped preparation state function." },
  { column: "engagement_synthesis_thematic_inputs.proof_text", category: "READ_IN_SQL", reason: "Native custody reads return proofText; saves compare exact retained proof bytes and the application verifies their scope and digest." },
  { column: "engagement_synthesis_thematic_inputs.proof_sha256", category: "READ_IN_SQL", reason: "Native input records return the generated proofSha256 for application byte verification." },
  { column: "engagement_synthesis_thematic_inputs.output_text", category: "READ_IN_SQL", reason: "Native input records return original outputText without jsonb coercion; exact retries compare its bytes." },
  { column: "engagement_synthesis_thematic_inputs.output_sha256", category: "READ_IN_SQL", reason: "Native custody returns the generated outputSha256, compared with both original output bytes and its proof binding." },
  { column: "engagement_synthesis_thematic_inputs.target_record_id", category: "READ_IN_SQL", reason: "The composite choice foreign key and native input commands use target_record_id to preserve one scoped contribution per record." },
  { column: "engagement_synthesis_thematic_choices.choice_text", category: "READ_IN_SQL", reason: "Native choice reads return the original choiceText for application verification; exact retries compare these retained bytes." },
  { column: "engagement_synthesis_thematic_choices.choice_sha256", category: "READ_IN_SQL", reason: "The native choice reader returns choiceSha256; the application recomputes the digest before returning the historical input choice." },
  { column: "engagement_synthesis_thematic_choices.context_request_id", category: "READ_IN_SQL", reason: "The foreign key requires a retained context request and the unique constraint prevents that context from occupying two choices in one thematic request." },
  { column: "engagement_synthesis_thematic_choices.target_record_id", category: "READ_IN_SQL", reason: "Native choice reads and exact retries select by the retained target; the read receipt returns targetRecordId for application scope checks." },
  { column: "engagement_synthesis_generation_selections.previous_selection_id", category: "READ_IN_SQL", reason: "Native staff choices compare the expected current predecessor; paginated inventory follows explicit successor links at the retained sequence." },
  { column: "engagement_synthesis_generation_selections.sequence_no", category: "READ_IN_SQL", reason: "Native selections increment the request sequence under its lock; inventory reads use a fixed sequence for stable historical pagination." },
  { column: "engagement_synthesis_generation_attempts.claim_expires_at", category: "READ_IN_SQL", reason: "Native dispatch refuses an expired claim; explicit retry authorization checks whether its predecessor can still be active." },
  { column: "engagement_synthesis_response_events.event_text", category: "READ_IN_SQL", reason: "Private packet and history functions return the original event bytes. Browser and server readers verify their checksum before displaying retained evidence." },
  { column: "engagement_synthesis_response_events.intent_json", category: "READ_IN_SQL", reason: "The writer compares the complete stored command before returning an exact retry. It includes actor, reason, scope and predecessor bindings." },
  { column: "engagement_synthesis_response_events.predecessor_sha256", category: "READ_IN_SQL", reason: "The composite predecessor foreign key reads this hash with the earlier event identity, enforcing exact predecessor custody independently of application checks." },
  { column: "engagement_synthesis_response_members.event_id", category: "READ_IN_SQL", reason: "The public evaluator joins every normalized source dependency to its retained link event. Withdrawal reconciliation checks this membership before retaining public responses." },
  { column: "engagement_synthesis_approval_events.event_text", category: "READ_IN_SQL", reason: "The private packet and history RPCs return the original event bytes. Native custody tests read them; the staff browser connection is still under development." },
  { column: "engagement_synthesis_approval_events.intent_json", category: "READ_IN_SQL", reason: "The service-only approval writer compares the complete stored command before recovering an exact retry, including actor, reason and all version/source bindings." },
  { column: "engagement_synthesis_approval_events.predecessor_sha256", category: "READ_IN_SQL", reason: "The composite predecessor foreign key reads this hash with review_id and predecessor_id to enforce the same exact earlier event independently of the writer's comparison." },
  { column: "engagement_synthesis_review_revisions.content_title", category: "READ_IN_SQL", reason: "list_engagement_synthesis_reviews reads this generated title from the current revision and returns it in staff source history." },
  { column: "engagement_synthesis_review_revisions.intent_json", category: "READ_IN_SQL", reason: "The retain RPC compares exact retry commands; read_engagement_synthesis_review returns intent for server replay and lineage verification." },
  { column: "engagement_synthesis_review_revisions.parent_sha256", category: "READ_IN_SQL", reason: "Review read and revision history RPCs return parentSha256; the server checks that it matches the exact retained predecessor." },
  { column: "engagement_synthesis_review_revisions.revision_no", category: "READ_IN_SQL", reason: "Read and list RPCs return revisionNo, identify the latest revision and paginate older versions; the writer allocates the next number under the review lock." },
  { column: "engagement_synthesis_reviews.preparation_sha256", category: "READ_IN_SQL", reason: "The receipt and read RPCs return preparationSha256 for exact original preparation verification by the server and staff inspector." },
  { column: "engagement_synthesis_reviews.preparation_text", category: "READ_IN_SQL", reason: "read_engagement_synthesis_review returns preparationText; the server recomputes the original preparation and the inspector preserves its exact bytes." },
  { column: "engagement_public_translation_requests.previous_request_id", category: "READ_IN_SQL", reason: "create_public_translation_attempt deduplicates an explicit successor by predecessor; find_public_translation_request follows the current leaf while preserving failed attempts." },
  { column: "engagement_public_translation_requests.share_token_hash", category: "READ_IN_SQL", reason: "Public request creation, discovery and reads compare the retained token hash with the current published campaign token; rotation refuses access through the old link." },
  { column: "engagement_public_translation_requests.source_snapshot", category: "READ_IN_SQL", reason: "Public creation, read, discovery and worker authority compare the retained original with the currently approved item; displayed-source mismatches cannot return another translation." },
  { column: "engagement_translation_generation_requests.authority_kind", category: "READ_IN_SQL", reason: "The queue authority constraint distinguishes real staff actors from anonymous public requests. Worker authority and allowance checks branch on it, and staff readers exclude public requests." },
  { column: "engagement_translation_generation_fields.dispatch_authorized_at", category: "READ_IN_SQL", reason: "The dispatch command records first authorization, the immutable-field trigger refuses replacement, and retain_translation_generation_output requires it before accepting a delivered model result." },
  { column: "engagement_translation_generation_fields.reserved_at", category: "READ_IN_SQL", reason: "The reservation transaction writes the timestamp; the field state constraint requires it for reserved work and the immutable-field trigger preserves the original reservation identity." },
  { column: "engagement_translation_generation_outputs.field_id", category: "READ_IN_SQL", reason: "The output receipt foreign key binds its generation field and attempt. read_translation_generation_request joins on that exact pair before returning output to the staff reader." },
  { column: "engagement_translation_generation_outputs.accepted_state", category: "READ_IN_SQL", reason: "retain_translation_generation_output returns the first accepted delivery state across exact retries. The private request reader returns it separately from the current field state." },
  { column: "engagement_translation_generation_outputs.output_json", category: "READ_IN_SQL", reason: "The delivery transaction compares exact output bytes on retries, and read_translation_generation_request returns those retained bytes for server verification before display." },
  { column: "engagement_translation_generation_outputs.binding_canonical", category: "READ_IN_SQL", reason: "The delivery transaction compares the retained binding on retries. The private SQL reader returns it to the server, which verifies source, configuration and attempt custody." },
  { column: "engagement_translation_generation_outputs.delivery_digest", category: "READ_IN_SQL", reason: "Postgres generates the delivery digest from exact retained bytes. The delivery transaction checks retries against it and the private SQL reader returns it for server verification." },
  { column: "engagement_translation_generation_outputs.provider_metadata_json", category: "READ_IN_SQL", reason: "The delivery transaction retains and compares exact provider metadata across retries. The private SQL reader returns it as providerMetadataJson for server validation." },
  { column: "engagement_content_translations.category_target_id", category: "READ_IN_SQL", reason: "Generated from the polymorphic translation address and consumed by the campaign-scoped category foreign key. It prevents direct writes and concurrent source moves from crossing campaign boundaries; application code uses the original address." },
  { column: "engagement_content_translations.question_target_id", category: "READ_IN_SQL", reason: "Generated from the polymorphic translation address and consumed by the campaign-scoped question foreign key. It prevents direct writes and concurrent source moves from crossing campaign boundaries; application code uses the original address." },
  { column: "engagement_content_translations.option_target_id", category: "READ_IN_SQL", reason: "Generated from the polymorphic translation address and consumed by the campaign-scoped option foreign key. It prevents direct writes and concurrent source moves from crossing campaign boundaries; application code uses the original address." },
  { column: "engagement_content_translations.response_target_id", category: "READ_IN_SQL", reason: "Generated from the polymorphic translation address and consumed by the campaign-scoped response foreign key. It prevents direct writes and concurrent source moves from crossing campaign boundaries; application code uses the original address." },
  { column: "assistant_action_executions.result_receipt", category: "READ_IN_SQL", reason: "read_assistant_hold_receipt returns the original committed decision to the recovery UI after checking original consent and current membership. Live HOLD receipt and concurrency tests exercise exact recovery and isolation." },
  { column: "assistant_provider_turns.request_hash", category: "READ_IN_SQL", reason: "The create-turn transaction compares the frozen request digest on duplicate request IDs; concurrent native/API retries exercise it. It is intentionally omitted from route responses." },
  { column: "work_program_reimbursement_sources.source_identity", category: "READ_IN_SQL", reason: "The reimbursement transaction reserves physical time/spend identities across all workspace packets. Live duplicate packet and correction tests exercise this boundary." },
  { column: "contract_source_changes.transaction_id", category: "READ_IN_SQL", reason: "The visibility guard distinguishes inputs known inside the issuing transaction from changes first observed after another transaction commits; the two-session visibility probe covers the latter." },
  { column: "contract_source_observations.source_change_id", category: "READ_IN_SQL", reason: "The management reader joins an immutable first-observation receipt to each journaled source change without exposing private change timing." },
  { column: "contract_source_observations.observed_at", category: "READ_IN_SQL", reason: "The management reader refuses historical cutoffs earlier than its conservative source visibility receipt; this is not a claimed commit timestamp." },
  { column: "contract_settlement_events.event_id", category: "READ_IN_SQL", reason: "Settlement SQL groups immutable source versions by event_id and enforces uniqueness; content.eventId carries the same validated identity into the management page and accounting handoff." },
  {
    column: "contract_order_periods.period_metadata",
    category: "READ_IN_SQL",
    reason: "Master ceiling validation reads legacy period_metadata; read_contract_management aliases it to authorization for the management page and immutable export.",
  },
  {
    column: "contract_source_deletions.deleted_at",
    category: "READ_IN_SQL",
    reason: "read_contract_management compares deletion/departure time with the snapshot cutoff in the same SQL statement as captured sources; live contract custody tests reject missing history.",
  },
  {
    column: "contract_source_deletions.source_created_at",
    category: "READ_IN_SQL",
    reason: "read_contract_management uses original source creation time to determine whether a deleted or moved legacy row existed at the requested cutoff.",
  },
  // ---- INERT: the commercial-era schema, deliberately left in place --------
  ...[
    "access_requests.data_sensitivity",
    "access_requests.deployment_posture",
    "access_requests.desired_first_workflow",
    "access_requests.expected_workspace_name",
    "access_requests.onboarding_needs",
    "access_requests.organization_type",
    "access_requests.provisioned_workspace_id",
    "access_requests.reviewed_by_user_id",
    "access_requests.role_title",
    "access_requests.service_lane",
    "access_requests.use_case",
    "access_request_review_events.access_request_id",
    "access_request_review_events.previous_status",
    "access_request_review_events.reviewer_user_id",
    "billing_webhook_receipts.payload_hash",
    "billing_webhook_receipts.processed_at",
    "subscriptions.current_period_start",
    "subscriptions.quota_buckets",
    "subscriptions.stripe_subscription_id",
    "usage_events.idempotency_key",
    "usage_events.stripe_report_event_id",
    "usage_events.stripe_reported_at",
    "workspaces.stripe_customer_id",
    "workspaces.stripe_subscription_id",
    "workspaces.subscription_current_period_end",
    "workspaces.subscription_plan",
    "workspaces.subscription_status",
  ].map((column) => ({
    column,
    category: "INERT" as const,
    reason:
      "Request-access or Stripe schema. The code was deleted 2026-07-24 and these columns were left " +
      "deliberately: dropping them is irreversible against a hosted database, and unread schema is " +
      "inert. They must STAY unread — a reader here would be reintroducing a paid tier.",
  })),

  // ---- WRITE_ONLY: recorded by something, surfaced by nothing --------------
  // (2026-08-11) engagement_item_demographics.captured_at left this list when
  // aerial_imagery.captured_at shipped: the detector is identifier-based on
  // purpose, and `captured_at` is now genuinely read and rendered (the aerial
  // imagery panel). The engagement column's own question — a representativeness
  // claim rests on data of some age and does not say which — remains open and
  // is out of this detector's sight now; whoever surfaces demographics next
  // should still answer it.
  {
    column: "analyses.sql_executed",
    category: "WRITE_ONLY",
    reason:
      "The SQL an analysis actually ran — provenance for a result, stored and never shown. The one " +
      "thing that would let a reviewer reproduce a number by hand.",
  },
  ...[
    "project_portfolio_import_batches.defaults_json",
    "project_portfolio_import_batches.imported_by",
    "project_portfolio_import_batches.mapping_json",
    "project_portfolio_import_batches.preview_sha256",
    "project_portfolio_import_rows.errors_json",
    "project_portfolio_import_rows.formula_warning_fields",
    "project_portfolio_import_rows.header_row",
    "project_portfolio_import_rows.mapped_source_id",
    "project_portfolio_import_rows.resolved_delivery_phase",
    "project_portfolio_import_rows.resolved_plan_type",
    "project_portfolio_import_rows.resolved_status",
    "project_portfolio_import_rows.source_location_text",
    "project_portfolio_import_rows.warnings_json",
    "project_portfolio_import_rows.worksheet_name",
  ].map((column) => ({
    column,
    category: "WRITE_ONLY" as const,
    reason:
      "Immutable reviewed-import provenance. The Projects page surfaces the batch counts and source hash; " +
      "these row-level approval details remain preserved for a later audit without exposing source cells on the summary surface.",
  })),

  // ---- UNBUILT: the schema implies a capability that does not exist --------
  { column: "equity_tract_designations.is_disadvantaged", category: "UNBUILT", reason: "State designation lists (such as CalEnviroScreen) need an analysis that reads them and a rule for which list wins. The loader that filled this table was removed on 2026-12-24 because no analysis read it; the live finding uses the bundled CEJST list." },
  {
    column: "census_tracts.pop_black",
    category: "UNBUILT",
    reason:
      "Ingested by nothing — `seed_public_census_tract` has no parameter for it, so it is always NULL. The " +
      "equity lane derives minority share from pop_white against the race universe instead. Present " +
      "in the schema as though a per-group breakdown existed.",
  },
  {
    column: "census_tracts.pop_hispanic",
    category: "UNBUILT",
    reason:
      "Same as pop_black: no parameter on the seed function, no reader, always NULL. Two columns that " +
      "look like a per-group demographic breakdown the product does not have.",
  },

  ...[
    "kb_ocr_job_callbacks.applied_payload_sha256", "kb_ocr_job_callbacks.ocr_job_id", "kb_ocr_job_callbacks.payload_bytes",
    "engagement_campaigns.setup_request_id", "engagement_campaigns.setup_source_configuration_id",
  ].map((column) => ({column, category: "READ_IN_SQL" as const, reason: "Transactional callback deduplication and export-lease RPCs read these fields; the Documents worker also renews and verifies leases outside src/. Live recovery tests exercise the stored values."})),
  { column: "engagement_response_broadcast_messages.attempt_token", category: "READ_IN_SQL", reason: "The finish RPC compares this retained attempt identity before accepting an outcome; it is never an ordinary client-write field." },
  { column: "engagement_response_broadcast_messages.outbox_id", category: "READ_IN_SQL", reason: "Claim and summary RPCs join the retained broadcast message to exactly one private outbox record, avoiding duplicate outcome counts." },
  { column: "engagement_response_broadcast_messages.subscription_id", category: "READ_IN_SQL", reason: "The claim RPC checks the linked subscription and locks it while deciding whether a prepared message remains authorized to send." },
  { column: "engagement_response_broadcasts.campaign_title", category: "READ_IN_SQL", reason: "Preparation uses the title retained when the publication was queued to construct the immutable subject of each subscriber message." },
  { column: "engagement_response_broadcasts.prepared_count", category: "READ_IN_SQL", reason: "The private broadcast reader exposes this SQL preparation count as preparedCount, preserving unknown audience before preparation." },
  { column: "engagement_response_broadcasts.response_json", category: "READ_IN_SQL", reason: "Preparation composes the retained publication text from this snapshot; claim compares its version with the current response before sending." },
  { column: "engagement_response_broadcasts.prepared_at", category: "WRITE_ONLY", reason: "The worker retains the time preparation completed, but the current staff status panels do not display that preparation timestamp." },
  { column: "engagement_response_write_receipts.before_record", category: "WRITE_ONLY", reason: "The request retains its pre-write response for later diagnosis. The editor reads separate response history; it does not expose this receipt snapshot." },

  // ---- READ_IN_SQL: the database reads these; TypeScript never names them --
  ...[
    ["census_tracts.households_zero_vehicle", "The numerator of `pct_zero_vehicle` in the census_tracts_computed view. TypeScript reads the computed percentage, never the raw count."],
    ["census_tracts.median_household_income", "Selected by the census_tracts_computed view and surfaced through it; also the column an anonymous write rewrote in the 20260730000009 incident."],
    ["lodes_od.h_geocode", "Grouped by the lodes_by_tract view to derive home-tract totals."],
    ["kb_document_chunks.content_tsv", "The full-text index the kb_search_chunks RPC searches. Maintained by a trigger, queried in SQL, never named in TypeScript."],
    ["analyses.is_public", "Read by the analyses row-level-security policy and by the share-token index, both in SQL. The application sets sharing through the token, not this flag."],
    ["project_portfolio_import_rows.batch_id", "Read by the immutable-provenance trigger during a batch cascade and enforced by the row foreign key and batch-row index; TypeScript reads only batch summaries."],
    ["project_decision_package_decisions.receipt_json", "The database trigger still writes the legacy structured receipt and the equality constraint compares it with the parsed canonical receipt text. The application returns and verifies the exact canonical text bytes instead of reading this compatibility column."],
  ].map(([column, reason]) => ({ column, category: "READ_IN_SQL" as const, reason })),

  // ---- More inert commercial-era schema -----------------------------------
  ...[
    "access_request_review_events.event_type",
    "billing_events.event_type",
    "billing_webhook_receipts.event_id",
    "billing_webhook_receipts.event_type",
    "subscriptions.current_period_end",
    "subscriptions.stripe_customer_id",
    "workspaces.billing_updated_at",
  ].map((column) => ({
    column,
    category: "INERT" as const,
    reason:
      "Request-access or Stripe schema, left in place when the code was deleted 2026-07-24 for the " +
      "reason CLAUDE.md gives: dropping it is irreversible against a hosted database. Must stay unread.",
  })),

  // ---- UNBUILT and WRITE_ONLY, continued ----------------------------------
  {
    column: "workspaces.is_demo",
    category: "UNBUILT",
    reason:
      "A demo-workspace flag nothing sets and nothing checks. The product has no demo mode; the column " +
      "implies one, which is the sort of thing a reviewer reads the schema and believes.",
  },
  ...[
    ["routes.short_name", "GTFS route short name"],
    ["routes.long_name", "GTFS route long name"],
    ["routes.text_color", "GTFS route text colour"],
    ["shapes.shape_id", "GTFS shape identifier"],
    ["trips.shape_id", "GTFS trip-to-shape link"],
  ].map(([column, what]) => ({
    column,
    category: "UNBUILT" as const,
    reason:
      `${what}: the raw GTFS table carries it and the ingest never populates it. OpenPlan stores ` +
      "SERVICE LEVELS, not a timetable — the deliberate decision guarded by " +
      "the-timetable-is-not-persisted.test.ts — so these columns are the shape of a timetable the " +
      "product does not keep. Present in the schema as though it did.",
  })),
  // 20261021215752_assistant_chat_turns.sql. Each reason names its actual SQL operation;
  // source accounting does not establish installed RLS, execution or a surfaced audit UI.
  { column: "assistant_chat_access_checks.checked_at", category: "WRITE_ONLY", reason: "20261021215752_assistant_chat_turns.sql: The DEFAULT clock_timestamp() on the access-check row dates each release decision. No application view surfaces this retained audit time." },
  { column: "assistant_chat_access_checks.dependency_set_hash", category: "WRITE_ONLY", reason: "20261021215752_assistant_chat_turns.sql: record_check and require_access retain dependencies(t.id) with each decision. No current reader compares or displays this audit snapshot digest." },
  { column: "assistant_chat_access_checks.exact_body_hash", category: "WRITE_ONLY", reason: "20261021215752_assistant_chat_turns.sql: record_check retains its p_body_hash for the released canonical body; require_access stores the denied hash. No current UI reads the audit hash." },
  { column: "assistant_chat_access_checks.failed_anchor_ids", category: "WRITE_ONLY", reason: "20261021215752_assistant_chat_turns.sql: require_access inserts the exact failed anchor array for denial audit. This row is not returned to the client and has no current audit display." },
  { column: "assistant_chat_access_checks.owner_user_id", category: "WRITE_ONLY", reason: "20261021215752_assistant_chat_turns.sql: record_check and require_access stamp the grant owner on the audit decision. Current authorization uses the grant and turn, not this audit copy." },
  { column: "assistant_chat_access_checks.turn_id", category: "WRITE_ONLY", reason: "20261021215752_assistant_chat_turns.sql: record_check and require_access retain the subject turn foreign key on each decision. Current application readers do not query this audit ledger." },
  { column: "assistant_chat_admissions.record_canonical", category: "READ_IN_SQL", reason: "20261021215752_assistant_chat_turns.sql: session options returns this exact record as recordCanonical; require_access compares its selection, profile, projections and catalog against the grant." },
  { column: "assistant_chat_admissions.record_hash", category: "READ_IN_SQL", reason: "20261021215752_assistant_chat_turns.sql: session options returns recordHash and require_access compares it with capabilityRecordHash before release. The table CHECK binds it to record_canonical." },
  { column: "assistant_chat_events.turn_id", category: "READ_IN_SQL", reason: "20261021215752_assistant_chat_turns.sql: append_event reads the prior hash for this turn; session read filters the ordered bounded page by this same turn key, retaining separate chains." },
  { column: "assistant_chat_grants.accept_before", category: "READ_IN_SQL", reason: "20261021215752_assistant_chat_turns.sql: session accept compares this deadline with clock_timestamp() before changing a prepared grant to accepted; an expired preview cannot start consent." },
  { column: "assistant_chat_grants.acceptance_request_id", category: "READ_IN_SQL", reason: "20261021215752_assistant_chat_turns.sql: session accept compares the supplied acceptanceRequestId with this immutable key. The owner/key unique constraint prevents a second grant identity." },
  { column: "assistant_chat_grants.owner_user_id", category: "READ_IN_SQL", reason: "20261021215752_assistant_chat_turns.sql: session lookup_prepare and prepare use actor equality on this owner key. The grant owner also supplies release-audit identity in record_check." },
  { column: "assistant_chat_grants.prepare_request_id", category: "READ_IN_SQL", reason: "20261021215752_assistant_chat_turns.sql: session lookup_prepare and prepare find the original grant by actor and this request UUID before deciding whether exact preparation can replay." },
  { column: "assistant_chat_grants.turn_request_id", category: "READ_IN_SQL", reason: "20261021215752_assistant_chat_turns.sql: session prepare retains turnRequestId and UNIQUE(owner_user_id,turn_request_id) prevents its reuse for another grant. This is SQL uniqueness, not UI display." },
  { column: "assistant_chat_proposal_intents.approval_expires_at", category: "READ_IN_SQL", reason: "20261021215752_assistant_chat_turns.sql: intent status returns approvalExpiresAt; issue replay returns the original expiresAt. Fresh issuance stores the original approval deadline unchanged." },
  { column: "assistant_chat_proposal_intents.approval_request_id", category: "WRITE_ONLY", reason: "20261021215752_assistant_chat_turns.sql: intent issue records the human approvalRequestId before inserting the original approval. Current replay reads original_approval_id, not this audit key." },
  { column: "assistant_chat_proposal_intents.dependency_hash", category: "READ_IN_SQL", reason: "20261021215752_assistant_chat_turns.sql: intent repeat copies i.dependency_hash from the original immutable proposal into the separate intentional-repeat row. No new dependency digest is invented." },
  { column: "assistant_chat_proposal_intents.display_consequence_hash", category: "READ_IN_SQL", reason: "20261021215752_assistant_chat_turns.sql: intent repeat copies i.display_consequence_hash with the same executable proposal. The current UI does not separately display this retained digest." },
  { column: "assistant_chat_proposal_intents.event_sequence", category: "READ_IN_SQL", reason: "20261021215752_assistant_chat_turns.sql: session read orders proposal intents by event_sequence and id; intent repeat copies the original sequence, preserving its proposal event origin." },
  { column: "assistant_chat_proposal_intents.grant_id", category: "READ_IN_SQL", reason: "20261021215752_assistant_chat_turns.sql: intent read and issue bind the original grant through the retained turn; intent repeat explicitly copies i.grant_id into the separate repeat proposal." },
  { column: "assistant_chat_proposal_intents.owner_user_id", category: "READ_IN_SQL", reason: "20261021215752_assistant_chat_turns.sql: intent entry checks i.owner_user_id against actor; repeat lookup scopes repeat_request_id to actor before returning an existing intentional repeat." },
  { column: "assistant_chat_proposal_intents.proposal_ordinal", category: "READ_IN_SQL", reason: "20261021215752_assistant_chat_turns.sql: The proposal CHECK requires zero and UNIQUE(attempt_id,step_id,tool_call_id,proposal_ordinal) prevents duplicate proposal origin. No additional ordinal is built." },
  { column: "assistant_chat_proposal_intents.receipt_identity", category: "READ_IN_SQL", reason: "20261021215752_assistant_chat_turns.sql: intent reconcile stores original approval, hash, workspace, user and submittal IDs; guard_update compares old and new receipt_identity to prevent downgrade." },
  { column: "assistant_chat_proposal_intents.repeat_of_intent_id", category: "READ_IN_SQL", reason: "20261021215752_assistant_chat_turns.sql: intent repeat verifies an existing repeat request points to i.id before replay. A repeat request cannot silently bind to another predecessor intent." },
  { column: "assistant_chat_proposal_intents.repeat_request_id", category: "READ_IN_SQL", reason: "20261021215752_assistant_chat_turns.sql: intent repeat looks up actor and repeat_request_id under the owner/request unique constraint, returning the original repeated intent instead of duplicating it." },
  { column: "assistant_chat_proposal_intents.turn_id", category: "READ_IN_SQL", reason: "20261021215752_assistant_chat_turns.sql: intent status locks the original turn via i.turn_id; session read scopes proposal rows by turn. Intent repeat retains the same original turn identity." },
  { column: "assistant_chat_sources.turn_id", category: "READ_IN_SQL", reason: "20261021215752_assistant_chat_turns.sql: dependencies and require_access select the source graph for this turn; session read returns only its captured envelopes. The FK retains source custody." },
  { column: "assistant_chat_steps.dependency_hash", category: "WRITE_ONLY", reason: "20261021215752_assistant_chat_turns.sql: session dispatch retains dependencies(t.id) with the exact outbound step. Current release rechecks source access; no current reader compares this saved digest." },
  { column: "assistant_chat_steps.request_canonical", category: "WRITE_ONLY", reason: "20261021215752_assistant_chat_turns.sql: session dispatch retains the exact validated request body after the byte-bound check. The current transcript is reconstructed from grant and receipts, not this body." },
  { column: "assistant_chat_steps.request_hash", category: "WRITE_ONLY", reason: "20261021215752_assistant_chat_turns.sql: session dispatch stores sha(body) beside request_canonical for custody. No current application reader verifies or surfaces this retained outbound-request hash." },
  { column: "assistant_chat_steps.transcript_hash", category: "WRITE_ONLY", reason: "20261021215752_assistant_chat_turns.sql: session dispatch stores the digest of canonical messages after matching expected_messages. The current application does not compare this retained transcript digest." },
  { column: "assistant_chat_steps.turn_id", category: "READ_IN_SQL", reason: "20261021215752_assistant_chat_turns.sql: session dispatch refuses an unfinished step for this turn, and session read returns its ordered steps. expected_messages also scopes receipts to the turn." },
  { column: "assistant_chat_tool_calls.turn_id", category: "READ_IN_SQL", reason: "20261021215752_assistant_chat_turns.sql: session dispatch checks unfinished calls for the same turn; tool reservation and replay queries scope calls by turn before returning retained results." },
  { column: "assistant_chat_turns.grant_id", category: "READ_IN_SQL", reason: "20261021215752_assistant_chat_turns.sql: session entry loads the original grant via t.grant_id; record_check joins that grant to stamp its exact digest. Turn and grant remain separate identities." },
  { column: "assistant_chat_turns.model_steps", category: "READ_IN_SQL", reason: "20261021215752_assistant_chat_turns.sql: session dispatch requires the next sequence to equal model_steps plus one; finish_step enforces the sixth-step boundary. Read exposes modelSteps accounting." },
  { column: "assistant_chat_turns.owner_user_id", category: "READ_IN_SQL", reason: "20261021215752_assistant_chat_turns.sql: session history filters by actor and entry checks t.owner_user_id before release. record_check retains the same owner in its release audit row." },
  { column: "assistant_chat_turns.reported_output_tokens", category: "READ_IN_SQL", reason: "20261021215752_assistant_chat_turns.sql: session finish_step checks the cumulative 12000-token ceiling before incrementing it. Read returns reportedOutputTokens without claiming an actual bill." },
  { column: "assistant_chat_turns.response_bytes", category: "READ_IN_SQL", reason: "20261021215752_assistant_chat_turns.sql: session finish_step checks cumulative raw response bytes against 3072000 before update. Read exposes responseBytes; no stream-size gate is bypassed." },
  { column: "assistant_chat_turns.tool_bytes", category: "READ_IN_SQL", reason: "20261021215752_assistant_chat_turns.sql: session finish_tool checks retained tool bytes plus this result against 768000 before update. This is cumulative custody accounting, not a software entitlement." },
  { column: "measure_observations.request_hash", category: "READ_IN_SQL", reason: "record_measure_observation compares the request and actor before returning a previous save." },
  { column: "rtp_cycles.performance_closed_at", category: "READ_IN_SQL", reason: "rtp_measure_results uses the adoption or archive time to exclude later monitoring from the document." },
  { column: "assistant_chat_turns.usage_unknown", category: "READ_IN_SQL", reason: "20261021215752_assistant_chat_turns.sql: session finish_step latches missing input/output usage with the existing flag. Read returns usageUnknown so absent usage never becomes zero or a verified bill." },
];

/**
 * Columns whose name is too generic to attribute to one table by grep.
 *
 * (2026-08-11) `reviewed_at` and `failure_reason` joined this list, and the
 * reason is worth recording because they arrived by tripping the INERT alarm
 * below rather than by anyone noticing. This scan collects bare snake_case
 * identifiers out of the source and asks whether a column NAME appears; it has
 * no idea which table an appearance belongs to. So when the document-
 * transcription lane shipped `rtp_extraction_candidates.reviewed_at` and
 * `rtp_extraction_runs.failure_reason`, the guard reported that
 * `access_requests.reviewed_at` and `billing_webhook_receipts.failure_reason`
 * had "gained a reader — the paid tier is coming back". Neither had; two
 * unrelated tables had grown columns with the same ordinary names.
 *
 * Excusing the NAME rather than the two columns is the honest response: a name
 * this guard cannot attribute proves nothing about either table, and leaving it
 * in would make the next collision look like a finding too. What still guards
 * the commercial schema for real is `no-paid-tier-guard.test.ts`, which
 * forbids the imports, the routes and the live surfaces rather than grepping
 * for a word.
 */
const TOO_GENERIC = new Set([
  "id",
  "name",
  "title",
  "status",
  "notes",
  "metadata",
  "created_at",
  "updated_at",
  "workspace_id",
  "user_id",
  "project_id",
  "reviewed_at",
  "failure_reason",
]);

/**
 * Queue commands and instrument projections reuse these identifier names.
 * The global scan cannot attribute a name to each table below. Preserve their
 * SQL custody explanations without claiming table-specific application readers.
 */
const NAME_COLLISIONS = [
  // Grant reminders read changed_at from the deadline journal.
  { column: "contract_source_changes.changed_at", category: "READ_IN_SQL", reason: "read_contract_management compares immutable source-change timing with a proposed historical cutoff; the isolated staff/cutoff tests prove refusal and private timing access." },
  { column: "engagement_synthesis_review_revisions.content_text", category: "READ_IN_SQL", reason: "read_engagement_synthesis_review returns exact contentText for server verification and staff display; the retain RPC compares unchanged correction bytes." },
  { column: "model_legacy_kpi_receipts.kpi_id", category: "READ_IN_SQL", reason: "record_legacy_model_kpi locates the original receipt by the prepared KPI identity before any new row insert." },
  { column: "model_kpi_write_context.kpi_id", category: "READ_IN_SQL", reason: "The managed-output trigger matches this exact record identity with the current transaction and attempt before allowing insertion." },
  { column: "model_legacy_artifact_receipts.artifact_id", category: "READ_IN_SQL", reason: "record_legacy_model_artifact selects the saved receipt by its prepared artifact identity before deciding whether to insert a row." },
  { column: "model_artifact_write_context.artifact_id", category: "READ_IN_SQL", reason: "The managed-output trigger matches this exact record identity with the current transaction and attempt before allowing insertion." },
  { column: "land_use_plan_implementation_report_commands.command_text", category: "READ_IN_SQL", reason: "The implementation report transaction compares exact original request bytes before replaying its retained receipt." },
  { column: "land_use_plan_implementation_report_commands.command_sha256", category: "WRITE_ONLY", reason: "The generated digest preserves original command identity for audit. The server verifies the matching commandSha256 in the retained receipt." },
  { column: "land_use_plan_rule_reconciliation_commands.command_text", category: "READ_IN_SQL", reason: "reconcile_land_use_plan_rules compares exact original command bytes before returning the retained receipt." },
  { column: "land_use_plan_rule_reconciliation_commands.command_sha256", category: "WRITE_ONLY", reason: "Generated digest supports command audit. Native replay compares exact command_text; the application does not display this digest." },
  { column: "land_use_plan_creation_cancellations.command_text", category: "READ_IN_SQL", reason: "cancel_land_use_plan_creation compares the exact original command before replaying its stop receipt. Request bytes remain immutable across stop and creation races." },
  { column: "land_use_plan_creation_commands.command_text", category: "READ_IN_SQL", reason: "The native creation command compares original bytes before returning its retained receipt, preserving the request identity before a plan exists." },
  { column: "land_use_plan_context_commands.command_sha256", category: "WRITE_ONLY", reason: "Generated digest retained for command audit and native custody checks. Runtime replay compares exact command_text; it does not currently display or return this digest." },
  { column: "land_use_plan_context_commands.command_text", category: "READ_IN_SQL", reason: "save_land_use_plan_context compares exact command bytes on replay, preventing reuse of one command ID for a different assessment." },
  { column: "land_use_plan_freeze_commands.command_sha256", category: "WRITE_ONLY", reason: "Generated digest retained for freeze audit and native custody checks. Runtime replay compares exact command_text; this digest has no current application display." },
  { column: "land_use_plan_freeze_commands.command_text", category: "READ_IN_SQL", reason: "The native freeze function compares exact command text before replaying the original frozen-version receipt." },
];

/**
 * Source files whose snake_case keys belong to another system's wire format,
 * not to this database. Each must import no database client, which the last
 * test below checks, so a real column read cannot hide here.
 */
const FOREIGN_PROTOCOL_FILES = new Map([
  [
    "lib/observability/sentry-envelope.ts",
    "Builds Sentry's envelope. Its event_id and sent_at are Sentry protocol fields that the format requires, not columns.",
  ],
]);

/** Tables Postgres or an extension owns; not ours to explain. */
const EXTENSION_OWNED = new Set(["spatial_ref_sys", "geography_columns", "geometry_columns"]);

function sourceIdentifiers(): Set<string> {
  const found = new Set<string>();
  const walk = (dir: string) => {
    for (const entry of readdirSync(dir)) {
      const full = path.join(dir, entry);
      if (statSync(full).isDirectory()) {
        // `src/test` is excluded on purpose: a column named ONLY by a test
        // fixture is still a column the product never reads.
        if (entry !== "test") walk(full);
        continue;
      }
      if (!/\.tsx?$/.test(full)) continue;
      if (FOREIGN_PROTOCOL_FILES.has(path.relative(SRC, full).split(path.sep).join("/"))) continue;
      for (const match of readFileSync(full, "utf8").matchAll(/\b[a-z][a-z0-9]*(?:_[a-z0-9]+)+\b/g)) {
        found.add(match[0]);
      }
    }
  };
  walk(SRC);
  return found;
}

function unreadColumns(): string[] {
  const schema = loadSchemaInventory();
  const identifiers = sourceIdentifiers();
  const unread: string[] = [];

  for (const table of schema.tables()) {
    if (EXTENSION_OWNED.has(table)) continue;
    for (const column of schema.columns(table) ?? []) {
      if (TOO_GENERIC.has(column)) continue;
      // A single-word column name collides with too much ordinary prose to
      // attribute; this guard only speaks about snake_case names.
      if (!column.includes("_")) continue;
      if (!identifiers.has(column)) unread.push(`${table}.${column}`);
    }
  }
  return unread.sort();
}

describe("a column the application never reads has to say why", () => {
  it("scans a schema big enough to be worth scanning", () => {
    // Without this the assertions below could pass by parsing nothing — the
    // failure that makes a guard worse than none.
    const schema = loadSchemaInventory();
    expect(schema.tables().length).toBeGreaterThan(110);
    expect(sourceIdentifiers().size).toBeGreaterThan(2000);
  });

  it("finds no unread column that is not accounted for", () => {
    const documented = new Set(UNREAD_COLUMNS.map((entry) => entry.column));
    const undocumented = unreadColumns().filter((column) => !documented.has(column));

    expect(
      undocumented,
      "these columns exist and nothing in the application ever names them. Each is either dead " +
        "schema, something written and never surfaced, or a capability the schema implies and the " +
        "code never built. Read it, delete it, or add it to UNREAD_COLUMNS with which of the three " +
        "it is."
    ).toEqual([]);
  });

  it("keeps the ratchet honest — a column that gained a reader loses its entry", () => {
    const unread = new Set(unreadColumns());
    const stale = UNREAD_COLUMNS.filter((entry) => !unread.has(entry.column)).map(
      (entry) => entry.column
    );

    expect(
      stale,
      "these columns are now read (or no longer exist) — remove them from UNREAD_COLUMNS so the " +
        "count keeps meaning something"
    ).toEqual([]);
  });

  it("keeps name collisions tied to existing columns and actual source names", () => {
    const schema = loadSchemaInventory();
    const identifiers = sourceIdentifiers();
    for (const entry of NAME_COLLISIONS) {
      const [table, column] = entry.column.split(".");
      expect(schema.columns(table), entry.column).toContain(column);
      expect(identifiers.has(column), entry.column).toBe(true);
    }
  });

  it("makes every entry state which kind it is, and argue it", () => {
    for (const entry of [...UNREAD_COLUMNS, ...NAME_COLLISIONS]) {
      expect(["INERT", "WRITE_ONLY", "UNBUILT", "READ_IN_SQL"], entry.column).toContain(
        entry.category
      );
      expect(entry.reason.length, `${entry.column}: an entry needs a real reason`).toBeGreaterThan(60);
    }
  });

  it("does not let the commercial-era schema grow a reader", () => {
    // The INERT entries are the one category that must NEVER shrink by being
    // read. `no-paid-tier-guard.test.ts` forbids the imports and the routes;
    // this forbids the quieter version — a column read putting a subscription
    // field back into the product one `.select()` at a time.
    const inert = UNREAD_COLUMNS.filter((entry) => entry.category === "INERT");
    const unread = new Set(unreadColumns());

    expect(inert.length, "the inert commercial schema list emptied — that is suspicious, not good").
      toBeGreaterThan(20);
    for (const entry of inert) {
      expect(unread.has(entry.column), `${entry.column} gained a reader — the paid tier is coming back`).
        toBe(true);
    }
  });

  it("skips only files that cannot read the database", () => {
    for (const file of FOREIGN_PROTOCOL_FILES.keys()) {
      const text = readFileSync(path.join(SRC, file), "utf8");
      expect(text, `${file} is excused from the scan and must not reach the database`).not.toMatch(
        /@\/lib\/supabase|@supabase\/|\.from\(|\.rpc\(/,
      );
    }
  });
});
