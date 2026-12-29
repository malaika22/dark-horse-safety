/** A truck of a job. `old`: its number is not on the client's vehicle list, so it is shown, but not as a truck we can confirm. `people`: who takes it, where a job has several. */
export type JobTruck = { name: string; old: boolean; people?: string[] };

/** The fleet page of a current truck. An old number may have none, so that one opens its asset record. */
export const truckHref = (truck: JobTruck) => (truck.old ? `/fleet/assets/${encodeURIComponent(truck.name)}` : `/fleet/trucks/${encodeURIComponent(truck.name)}`);

export const NOT_LISTED = "Not on the vehicle list";

/** "DHS-1025, DHS-1014 (not on the vehicle list)" */
export const trucksText = (trucks: JobTruck[] = []) => trucks.map((truck) => (truck.old ? `${truck.name} (${NOT_LISTED.toLowerCase()})` : truck.name)).join(", ");
