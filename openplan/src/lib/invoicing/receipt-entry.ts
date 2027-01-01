/** Keep this build usable for rollback after receipt entry opens. Migration
 * 007 separately denies all application roles until older readers retire. */
export const RECEIPT_ENTRY_NOTICE: string | null =
  "Individual deposits and retention releases are read-only until the upgrade is complete.";
