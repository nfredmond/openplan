import { formatCurrency as grantsCurrency } from "@/lib/grants/award-currency";
import { readFileSync } from "node:fs";
import { blankComments } from "./migrations/read-migrations";
// Prepared source only. These pure controls cannot prove SQL/RLS/storage, routes or UI.
import { describe,it,expect } from "vitest";
import { assertCompleteFundingRead,AWARD_HANDOFF_BODY_LIMIT,serializeHandoffApply,comparableFundingText,readComparableFunding,awardIssuance,awardTermsSchema,comparableAwardFunding,comparableFundingTotals,matchLeftOutText,statedMatchTotal,exactInvoiceAmounts,managedInvoiceTotals,storageMoney } from "@/lib/grants/award-handoff";
import { readSavedPortfolioFunding } from "@/lib/reports/rtp-packet-plan";
import { resolveRtpFundingFollowThrough } from "@/lib/operations/grants-links";
import { moneyCents } from "@/lib/money/optional-amount";
import { buildAwardDrawdownLedger } from "@/lib/invoicing/drawdown-ledger";
import { buildProjectFundingSnapshot } from "@/lib/projects/funding";
import {buildReimbursementWorksheetHtml} from "@/lib/invoicing/reimbursement-worksheet";
import {resolveReimbursementProfile} from "@/lib/invoicing/reimbursement-profile-binding";
import { summarizeAwardSubstantiation } from "@/lib/invoicing/invoice-records";
import { handoffId as id,awardTermsFixture } from "./fixtures/grants/award-handoff";
const award={id:id(1),current_handoff_revision_id:id(2),latest_handoff_revision_id:id(2),currency_code:'USD',awarded_amount:'100.01',match_amount:'0.00'};
const invoice={id:id(4),funding_award_id:id(1),award_handoff_revision_id:id(2),currency_code:'USD',status:'paid',amount:'100.01',retention_amount:'0.00',net_amount:'100.01'};
// Source shape only. Effective default/role/column grants require the registered live suite.
describe('award handoff relation privilege correction',()=>{
 it('revokes residual service privileges before granting only append-only tables and read-only views',()=>{
  const sql=blankComments(readFileSync('supabase/migrations/20261024200300_award_handoff_relation_privileges.sql','utf8'));
  const tables=['funding_award_handoff_revisions','funding_award_handoff_sources','funding_award_handoff_occurrences','funding_award_closure_receipts'];
  const views=['current_award_handoff_records','active_project_submittals','active_project_milestones','legacy_calendar_funding_awards','funding_award_handoff_fulfillment','funding_opportunity_issuance'];
  const relations=(names:string[])=>names.map(name=>`public.${name}`).join(', ');
  const normalize=(statement:string)=>statement.replace(/\s+/g,' ').trim();
  expect(sql.split(';').map(normalize).filter(Boolean)).toEqual([
   `REVOKE ALL PRIVILEGES ON TABLE ${relations(tables)} FROM service_role`,
   `GRANT SELECT, INSERT ON TABLE ${relations(tables)} TO service_role`,
   `REVOKE ALL PRIVILEGES ON TABLE ${relations(views)} FROM service_role`,
   `GRANT SELECT ON TABLE ${relations(views)} TO service_role`,
  ]);
 });
});
describe('source-confirmed award conditions',()=>{
 it('keeps two dates beneath one condition and rejects duplicate occurrence identity',()=>{
  const t=awardTermsFixture();expect(awardTermsSchema.safeParse(t).success).toBe(true);
  t.occurrences[1].occurrenceKey=t.occurrences[0].occurrenceKey;expect(awardTermsSchema.safeParse(t).success).toBe(false);
 });
 it('distinguishes unknown money, explicit zero and each independent storage range',()=>{
  expect(moneyCents(storageMoney('0.00','award'))).toBe(BigInt(0));
  expect(storageMoney('999999999999.99','award')).toBeDefined();
  expect(()=>storageMoney('1000000000000.00','award')).toThrow('storage range');
  expect(storageMoney('9999999999.99','invoice')).toBeDefined();
  expect(()=>storageMoney('10000000000.00','invoice')).toThrow('storage range');
  for(const v of ['', '1.001','n/a','-1','1x'])expect(()=>storageMoney(v,'award')).toThrow();
  expect(awardTermsSchema.safeParse({...awardTermsFixture(),match:null}).success).toBe(false);
 });
 it('keeps acceptance, authorization amount and typed controlling clock independent',()=>{
  const t=awardTermsFixture();expect(awardTermsSchema.parse(t).authorization.amount).toBeNull();
  t.occurrences[0].clock={kind:'instant',value:'2027-01-15T17:00:00-04:00',sourceZone:'Source-stated zone',calendarDate:'2027-01-15',calendarDateBasis:'Notice local reporting day'};
  expect(awardTermsSchema.parse(t).occurrences[0].clock).toEqual(t.occurrences[0].clock);
  expect(awardTermsSchema.safeParse({...t,authorization:{...t.authorization,state:'authorized'}}).success).toBe(false);
  expect(awardTermsSchema.safeParse({...t,acceptance:'accepted'}).success).toBe(false);
  expect(awardTermsSchema.safeParse({...t,currency:{...t.currency,code:'JPY'}}).success).toBe(false);
 });
 it('retains exact comparable aggregate cents and refuses mixed/unknown/unbound inputs',()=>{
  const facts=comparableAwardFunding([award,{...award,id:id(3),awarded_amount:'0.02'}]);
  expect(moneyCents(facts.ceiling!)).toBe(BigInt(10003));expect(moneyCents(facts.match!)).toBe(BigInt(0));
  expect(facts.versions).toHaveLength(2);
  for(const other of [{...award,currency_code:'EUR'},{...award,currency_code:null},{...award,current_handoff_revision_id:null}]){
   const result=comparableAwardFunding([award,other]);expect(result.state).toBe('unassessed');expect(result.ceiling).toBeNull();
  }
 });
 it('adds what one currency allows and names every award left out',()=>{
  const register={id:id(5),awarded_amount:'50.00',match_amount:'5.00'};
  const rescinded={...award,id:id(6),awarded_amount:'900.00',current_terms:{state:'rescinded'}};
  const unknown={...award,id:id(7),currency_code:null};
  const standing={...award,current_terms:{state:'source_confirmed'}};
  // An award with no terms was counted in dollars before, so it still adds to recorded US dollars.
  expect(comparableAwardFunding([standing,register,rescinded])).toMatchObject({
   state:'exact',currency:'USD',ceiling:150.01,match:5,leftOut:[{reason:'rescinded by the funder',count:1}],
  });
  const partial=comparableAwardFunding([standing,register,unknown]);
  expect(partial).toMatchObject({state:'unassessed',ceiling:null,totals:[{currency:'USD',ceiling:150.01,match:5}],leftOut:[{reason:'no currency in current award terms',count:1}]});
  expect(comparableFundingText(partial)).toBe('150.01 USD; 1 left out, no currency in current award terms');
  const mixed=comparableAwardFunding([standing,{...award,id:id(8),currency_code:'CAD',awarded_amount:'70.00'},register]);
  expect(mixed.ceiling).toBeNull();
  expect(mixed.totals).toEqual([{currency:'CAD',ceiling:70,match:0},{currency:'USD',ceiling:150.01,match:5}]);
  expect(mixed.leftOut).toBeUndefined();
  // A saved snapshot keeps the same totals and the same awards left out.
  for(const facts of [partial,mixed])expect(readComparableFunding(JSON.parse(JSON.stringify(facts)))).toEqual(facts);
 });
 it('leaves a match nobody entered out of the match total, and says so',()=>{
  const blank={id:id(5),awarded_amount:'50.00',match_amount:'0.00',match_posture:'partial'};
  const terms={...award,match_posture:'partial'};
  const facts=comparableAwardFunding([blank,terms]);
  // The ceiling still covers both. The match covers only the award whose terms state it.
  expect(facts).toMatchObject({state:'exact',ceiling:150.01,match:null,reasons:['1 award left out of match: zero or not entered.']});
  expect(comparableFundingTotals(facts,'match')).toEqual([{amount:0,currency:'USD'}]);
  expect(comparableFundingTotals(facts,'ceiling')).toEqual([{amount:150.01,currency:'USD'}]);
  expect(readComparableFunding(JSON.parse(JSON.stringify(facts)))).toEqual(facts);
  const none=comparableAwardFunding([blank]);
  expect(comparableFundingTotals(none,'match')).toEqual([]);
  expect(readComparableFunding(JSON.parse(JSON.stringify(none)))).toEqual(none);
  expect(statedMatchTotal([blank],0)).toBeNaN();
 });
 it('keeps a match that is stated as zero, or whose read did not ask, in the total',()=>{
  const register={id:id(5),awarded_amount:'50.00',match_amount:'0.00'};
  for(const awards of [[{...register,match_posture:'not_required'},award],[register,award],[{...award,match_posture:'partial'}]]){
   expect(matchLeftOutText(awards)).toBeNull();
   expect(comparableAwardFunding(awards)).toMatchObject({state:'exact',match:0,reasons:[]});
   expect(comparableAwardFunding(awards).totals).toBeUndefined();
  }
  expect(statedMatchTotal([{...register,match_posture:'not_required'}],0)).toBe(0);
 });
 it('separates the reasons of a snapshot saved before they were sentences',()=>{
  const saved={...comparableAwardFunding([]),reasons:['Award currency is unassessed','A single comparable currency is not established']};
  expect(comparableFundingText(saved)).toBe('Unassessed: Award currency is unassessed; A single comparable currency is not established');
  expect(comparableFundingText({...saved,reasons:['No awards are recorded.','1 award left out: rescinded by the funder.']})).toBe('Unassessed: No awards are recorded; 1 award left out: rescinded by the funder');
 });
 it('counts nothing standing as zero when the funder rescinded every award',()=>{
  expect(comparableAwardFunding([{...award,current_terms:{state:'rescinded'}}])).toMatchObject({state:'exact',currency:'USD',ceiling:0,match:0});
 });
 it('never counts an award whose current terms did not arrive',()=>{
  const unread={...award,current_terms:null};
  expect(awardIssuance(unread)).toBe('unread');
  expect(comparableAwardFunding([unread])).toMatchObject({state:'unassessed',totals:[],leftOut:[{reason:'award terms could not be read',count:1}]});
 });
 it('computes exact retention and applicable-version partitions without treating old/unbound rows as current',()=>{
  const amounts=exactInvoiceAmounts('9999999999.99','2.50');
  expect(moneyCents(amounts.retentionAmount)).toBe(BigInt('25000000000'));
  expect(moneyCents(amounts.netAmount)).toBe(BigInt('974999999999'));
  expect(managedInvoiceTotals([invoice],award).paid).toBe(100.01);
  expect(managedInvoiceTotals([{...invoice,award_handoff_revision_id:id(8)}],award).state).toBe('unassessed');
  expect(managedInvoiceTotals([{...invoice,award_handoff_revision_id:id(8),handoff_applicable_revision_id:id(2)}],award).state).toBe('exact');
  expect(managedInvoiceTotals([{...invoice,currency_code:null}],award).paid).toBeNull();
 });
 it("withholds managed totals when current terms or a recorded status cannot be established", () => {
   for (const status of [null, undefined, "", "legacy-unclassified"]) {
     const totals = managedInvoiceTotals([{ ...invoice, status }], award);
     expect(totals.state).toBe("unassessed");
     expect(totals.grossClaimed).toBeNull();
     expect(totals.paid).toBeNull();
     expect(totals.rows).toHaveLength(1);
   }
   const missing = { ...award, current_handoff_revision_id: null };
   expect(managedInvoiceTotals([], missing).grossClaimed).toBeNull();
   expect(managedInvoiceTotals([{ ...invoice, handoff_applicable_revision_id: null }], missing).paid).toBeNull();
   expect(managedInvoiceTotals([], award).grossClaimed).toBe(0);
 });
 it('carries the same exact snapshot through project/RTP inputs while declining an unbound target comparison',()=>{
  const snapshot=buildProjectFundingSnapshot({profile:{funding_need_amount:'100.01'},awards:[award],invoices:[invoice]});
  expect(snapshot.comparableFunding?.ceiling).toBe(100.01);expect(snapshot.comparableFunding?.versions[0].revisionId).toBe(id(2));
  expect(snapshot.status).toBe('unknown');expect(snapshot.committedFundingAmount).toBeNull();
  const ledger=buildAwardDrawdownLedger({award,invoiceRead:{ok:true,invoices:[invoice]}});
  expect(ledger.ok && ledger.ledger.managed?.invoices.paid).toBe(100.01);
  expect(ledger.ok && ledger.ledger.recordedAwardCeiling).toBeNull();
 });
 it('renders issuance-only worksheet ceilings without an affirmative authorization amount',()=>{
  const built=buildAwardDrawdownLedger({award,invoiceRead:{ok:true,invoices:[invoice]}});
  const profile=resolveReimbursementProfile({workspaceJurisdiction:null});
  if(!built.ok || profile.kind!=="resolved")throw new Error("Synthetic worksheet input unavailable");
  const html=buildReimbursementWorksheetHtml({workspace:{name:"Synthetic workspace"},award:{title:"Synthetic award"},period:null,ledger:built.ledger,profile:profile.binding,currencyCode:"USD",costs:{ok:false,pending:false,message:"Cost currency/version unassessed"},assemblyNotices:["Actual authorization not_recorded. Authorization amount not recorded."]});
  expect(html).toContain("Recorded award ceiling");expect(html).toContain("100.01");expect(html).toContain("Authorization amount not recorded");expect(html).not.toContain("Authorized amount");expect(html).not.toContain("Remaining against the authorization");expect(html).toContain("Terms reference EEF2927A422D295AC013");
  for (const rawId of [id(1), id(2), id(4)]) expect(html).not.toContain(rawId);
 });
 it('never counts generated drafts or another awards project-only evidence as managed fulfillment',()=>{
  const base={awards:[{...award,project_id:id(5)}],milestones:[{funding_award_id:id(1),status:'scheduled'}],submittals:[{project_id:id(5),submitted_at:'2026-10-18T12:00:00Z'}]};
  expect(summarizeAwardSubstantiation(base).get(id(1))?.readiness).toBe('unavailable');
  expect(summarizeAwardSubstantiation({...base,managedOccurrences:[]}).get(id(1))?.readiness).toBe('none');
  const outcome={award_id:id(1),revision_id:id(2),submittal_status:'accepted',submitted_at:'2026-10-18T12:00:00Z',fulfillment_evidence:'Recorded actual agency receipt'};
  expect(summarizeAwardSubstantiation({...base,managedOccurrences:[outcome]}).get(id(1))?.readiness).toBe('substantiated');
  expect(summarizeAwardSubstantiation({...base,managedOccurrences:[{...outcome,award_id:id(6)}]}).get(id(1))?.readiness).toBe('none');
 });
 it('bounds the complete apply transport in UTF-8 and retains exact review bytes',()=>{
  const review={reviewed:{proposal:'Ordinary retained proposal',terms:awardTermsFixture()},reviewHash:'a'.repeat(64)};
  const body=serializeHandoffApply(review);
  expect(JSON.parse(body)).toEqual({operation:'apply',...review});
  expect(new TextEncoder().encode(body).byteLength).toBeLessThan(AWARD_HANDOFF_BODY_LIMIT);
  expect(()=>serializeHandoffApply({...review,reviewed:{proposal:'é'.repeat(AWARD_HANDOFF_BODY_LIMIT/2)}})).toThrow('too large to save');
 });
 it('requires explicit legacy obligation adoption and applicability without clearing its fulfillment',()=>{
  const terms=awardTermsFixture();terms.occurrences=[{...terms.occurrences[0],kind:'obligation',disposition:'adopt_legacy',legacyObligationId:id(20),fulfillmentStillApplies:true}];
  expect(awardTermsSchema.safeParse(terms).success).toBe(true);
  expect(awardTermsSchema.safeParse({...terms,occurrences:[{...terms.occurrences[0],legacyObligationId:null}]}).success).toBe(false);
  expect(awardTermsSchema.safeParse({...terms,occurrences:[{...terms.occurrences[0],fulfillmentStillApplies:false}]}).success).toBe(false);
 });
 it('keeps exact zero distinct from unavailable after JSON round trip',()=>{
  const zero=buildProjectFundingSnapshot({profile:null,awards:[{...award,awarded_amount:'0.00'}]});
  const retained=JSON.parse(JSON.stringify(zero));
  expect(retained.committedFundingAmount).toBeNull();
  expect(comparableFundingText(retained.comparableFunding)).toBe('0 USD');
  expect(comparableFundingText(comparableAwardFunding([{...award,currency_code:null}]))).toContain('Unassessed');
  expect(JSON.stringify(retained)).not.toContain('NaN');
 });

 it('keeps unassessed stored RTP amounts and routes them to review rather than settled posture',()=>{
  const snapshot=readSavedPortfolioFunding({committedFundingAmount:null,unfundedAfterLikelyAmount:null,outstandingReimbursementAmount:null,uninvoicedAwardAmount:null,comparableFunding:comparableAwardFunding([award])});
  expect(snapshot?.committedFundingAmount).toBeNull();expect(snapshot?.comparableFunding?.ceiling).toBe(100.01);
  expect(resolveRtpFundingFollowThrough(snapshot)?.title).toContain('unassessed');
 });

 it('renders unknown Grants card values as unassessed and preserves real zero and cents',()=>{
  expect(grantsCurrency(Number.NaN)).toBe('Unassessed');expect(grantsCurrency(null)).toBe('Unassessed');
  expect(grantsCurrency(0)).toBe('$0.00');expect(grantsCurrency('0.03')).toBe('$0.03');
 });

 it('accepts complete zero source sets and refuses truncated or unavailable financial sets',()=>{
  expect(()=>assertCompleteFundingRead({data:[],error:null,count:0})).not.toThrow();
  expect(()=>assertCompleteFundingRead({data:[{amount:'0.00'}],error:null,count:1})).not.toThrow();
  expect(()=>assertCompleteFundingRead({data:[{amount:'0.00'}],error:null,count:2})).toThrow('No partial');
  expect(()=>assertCompleteFundingRead({data:[],error:{message:'Unavailable'},count:0})).toThrow('unavailable');
 });

});
