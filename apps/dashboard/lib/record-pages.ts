/** The pages of what a record names; null (or missing) when it fits none, or more than one. */
export type RecordPages = {
  job: string | null;
  customer: string | null;
  /** The job's own customer, when the name on the record finds none by itself. */
  jobCustomer: { name: string; href: string } | null;
  site: string | null;
  /** By the number on the record. */
  assets: Record<string, string>;
  /** By the name on the record. */
  people: Record<string, string>;
};
