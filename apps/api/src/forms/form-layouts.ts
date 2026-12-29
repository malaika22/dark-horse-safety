import { existsSync } from 'fs';
import { readFile } from 'fs/promises';
import { join } from 'path';
import { promisify } from 'util';
import { gunzip } from 'zlib';

export type QuestionKind =
  | 'text'
  | 'choice'
  | 'yesno'
  | 'number'
  | 'date'
  | 'time'
  | 'gps'
  | 'photo'
  | 'signature';

/** Written by scripts/build-form-layouts.cjs, which says what each field means. */
export type LayoutQuestion = {
  q: string;
  label: string;
  kind: QuestionKind;
  keys?: string[];
  from?: string;
  to?: string;
  normal?: boolean;
  notLoaded?: boolean;
  inHeader?: boolean;
  askedWhen?: [question: string, answer: string];
};
export type LayoutSection = {
  title: string;
  group: string | null;
  key?: string;
  safety?: boolean;
  normal?: boolean;
  when?: [question: string, answer: string];
  questions: LayoutQuestion[];
};
export type FormLayout = { sections: LayoutSection[] };

const FILE = 'form-layouts.json.gz';
const KEPT = 8;
const kept = new Map<string, FormLayout>();

/** One form's questions, in the form's order. The file is read when a form is opened; the last few layouts are kept. */
export async function formLayout(name: string): Promise<FormLayout | null> {
  let layout = kept.get(name);
  if (!layout) {
    // Started from apps/api, or from its dist folder.
    const file = [
      join(process.cwd(), 'data', FILE),
      join(__dirname, '..', '..', 'data', FILE),
      join(__dirname, '..', '..', '..', 'data', FILE),
    ].find((path) => existsSync(path));
    if (!file) throw new Error(`${FILE} is missing`);
    const all = JSON.parse(
      (await promisify(gunzip)(await readFile(file))).toString('utf8'),
    ) as Record<string, FormLayout>;
    if (!Object.hasOwn(all, name)) return null;
    layout = all[name];
  }
  kept.delete(name);
  kept.set(name, layout);
  if (kept.size > KEPT) kept.delete(kept.keys().next().value as string);
  return layout;
}
