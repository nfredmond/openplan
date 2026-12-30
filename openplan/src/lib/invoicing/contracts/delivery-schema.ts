import { z } from "zod";
import { date } from "@/lib/programs/work-program/schema";
import { decimal, quantity } from "@/lib/programs/work-program/reporting";
const id=z.string().uuid(), note=z.string().trim().max(12000), amount=decimal.nullable();
const base={requestId:id,expectedVersion:z.number().int().nonnegative()};
export const workingCalendarSchema=z.object({name:note.min(1),weekdays:z.array(z.number().int().min(0).max(6)).min(1).max(7),exceptions:z.array(z.object({date,working:z.boolean(),reason:note.min(1)}).strict()).max(730)}).strict();
export const capacitySchema=z.object({staffId:id,startsOn:date,endsOn:date,hoursPerDay:quantity,calendar:workingCalendarSchema,evidence:note.min(1)}).strict();
export const scheduleNodeSchema=z.object({id,taskId:id,title:note.min(1).max(300),kind:z.enum(["work","client_review","agency_review","public_review"]),notBefore:date,reserveThrough:date,predecessors:z.array(id).max(200),calendar:workingCalendarSchema,durationDays:z.number().int().min(0).max(730).nullable(),durationKind:z.enum(["working","calendar"]),reviewEvidence:note,reviewStatus:z.enum(["available","unavailable","unassessed"]),completedReview:z.object({startedOn:date,finishedOn:date,evidence:note.min(1)}).strict().nullable().optional(),staff:z.array(z.object({staffId:id,hoursPerDay:quantity}).strict()).max(100)}).strict();
export const scheduleSchema=z.object({nodes:z.array(scheduleNodeSchema).max(200),updateDueOn:date,billingTreatment:z.enum(["unassessed","fixed_fee","time_materials"]),billingSourceId:id.nullable(),billingEvidence:note,assumptions:note.min(1)}).strict();
export const workUpdateSchema=z.object({taskId:id,staffId:id,asOf:date,hours:quantity.nullable(),availableHoursPerDay:quantity.nullable(),status:z.enum(["not_started","in_progress","blocked","reported_complete"]),actualStart:date.nullable(),actualFinish:date.nullable(),blockers:note,evidence:note.min(1)}).strict();
export const deliveryCommandSchemas=[
 z.object({kind:z.literal("capacity"),...base,content:capacitySchema}).strict(),
 z.object({kind:z.literal("schedule"),...base,content:scheduleSchema}).strict(),
 z.object({kind:z.literal("work_update"),...base,content:workUpdateSchema}).strict(),
 z.object({kind:z.literal("work_review"),...base,updateId:id,state:z.enum(["accepted","returned"]),remainingCost:amount,remainingGrossBilling:amount,valuationEvidence:note,evidence:note.min(1)}).strict(),
 z.object({kind:z.literal("forecast"),requestId:id,expectedInputHash:z.string().regex(/^[a-f0-9]{64}$/),asOf:date,horizonEnd:date,coverageComplete:z.boolean(),coverageEvidence:note.min(1),reviewEvidence:note.min(1)}).strict(),
] as const;
export const deliveryCommandSchema=z.discriminatedUnion("kind",deliveryCommandSchemas);
export type WorkingCalendar=z.infer<typeof workingCalendarSchema>;
export type Capacity=z.infer<typeof capacitySchema>;
export type Schedule=z.infer<typeof scheduleSchema>;
export type WorkUpdate=z.infer<typeof workUpdateSchema>;
export type DeliveryCommand=z.infer<typeof deliveryCommandSchema>;
export type ScheduleVersion={id:string;version:number;content:Schedule;created_at:string};
export type WorkUpdateVersion={reviewed_update_id?:string|null;id:string;version:number;task_id:string;staff_id:string;state:"submitted"|"accepted"|"returned";content:WorkUpdate;remaining_cost:string|null;remaining_gross_billing:string|null;valuation_evidence:string;evidence:string;created_at:string};
export type CapacityVersion={id:string;version:number;staff_id:string;content:Capacity;created_at:string};
export type OutsideReservation={staffId:string;date:string;hours:string};
export type DeliveryState={assignments?:{taskId:string;staffId:string}[];scheduleVersions:ScheduleVersion[];workUpdates:WorkUpdateVersion[];capacityVersions:CapacityVersion[];outsideReservations:OutsideReservation[];inputHash:string;forecasts:ForecastVersion[]};
export type ForecastWarning={code:string;nodeId:string|null;nodeMask?:string;staffId:string|null;date:string|null;message:string};
// Format 3 shares capacity warnings per person/date. nodeMask is a hexadecimal bit set: bit i identifies nodes[i]; nodeId remains for individual warnings.
// Format 2 sums this assignment's reservations per person/date. The retained input schedule preserves task attribution; format 1 keeps its original repeated rows.
export type ForecastResult={formatVersion:1|2|3;asOf:string;horizonEnd:string;finish:string|null;remainingCost:string|null;actualPlusRemaining:string|null;remainingGrossBilling:string|null;coverageComplete:boolean;warnings:ForecastWarning[];nodes:{id:string;title:string;taskId:string;start:string|null;finish:string|null;originalApprovedFinish:string|null;currentApprovedFinish:string|null;actualStart:string|null;actualFinish:string|null}[];reservations:OutsideReservation[]};
export type ForecastVersion={id:string;version:number;input_hash:string;content:{inputs:unknown;result:ForecastResult;reviewEvidence:string;coverageEvidence:string};created_at:string};
