/**
 * The lists and blocks a record page reads without looking first. The dashboard and the server are updated one after the
 * other, so for a while the server can answer without a part the page already expects; reading `.length` of it then takes
 * the whole page down. `whole` puts an empty one in its place and remembers which it was, so the page can say so
 * (features/records/missing-parts).
 *
 * A Blank names every list and block that is never null, and the type check fails when one is forgotten. Single values
 * (names, numbers) are not filled: a made-up 0 would read as a real figure.
 */
export type Blank<T> = {
  [K in keyof T as undefined extends T[K] ? never : null extends T[K] ? never : T[K] extends object ? K : never]: T[K] extends readonly unknown[] ? [] : Blank<T[K]>;
};

const missingParts = new WeakMap<object, string[]>();
/** The parts `whole` had to put in: ["detail.site"]. Empty for a complete answer. */
export const missingPartsOf = (answer: object | null | undefined): string[] => (answer && missingParts.get(answer)) || [];

type Block = Record<string, unknown>;

function fill(value: Block, blank: Block, path: string, missing: string[]): Block {
  const filled = { ...value };
  for (const [key, empty] of Object.entries(blank)) {
    const at = path + key;
    const given = value[key];
    if (Array.isArray(empty) ? !Array.isArray(given) : typeof given !== "object" || given === null || Array.isArray(given)) {
      missing.push(at);
      filled[key] = Array.isArray(empty) ? [] : fill({}, empty as Block, `${at}.`, []);
    } else if (!Array.isArray(empty)) filled[key] = fill(given as Block, empty as Block, `${at}.`, missing);
  }
  return filled;
}

/** `api.get(...).then(whole(SALES_TICKET))` */
export const whole =
  <T extends object>(blank: Blank<T>) =>
  (answer: { data: T }): { data: T } => {
    // No answer at all is not a missing part: the page shows its own error.
    if (!answer.data || typeof answer.data !== "object") throw new Error("The server sent an empty answer. Try again in a few minutes.");
    const missing: string[] = [];
    const data = fill(answer.data as Block, blank as Block, "", missing) as T;
    if (missing.length) {
      missingParts.set(data, missing);
      console.warn("The server's answer has no", missing.join(", "));
    }
    return { ...answer, data };
  };
