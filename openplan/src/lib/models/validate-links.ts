import { linkValidator } from "@/lib/api/validate-links";
import { MODEL_LINK_TYPE_OPTIONS } from "@/lib/models/catalog";
import { MODEL_LINK_TARGETS } from "@/lib/models/link-targets";

export const validateModelLinks = linkValidator(MODEL_LINK_TYPE_OPTIONS, MODEL_LINK_TARGETS, "single");
