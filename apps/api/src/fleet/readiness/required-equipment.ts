import type { EquipmentEnforcement, EquipmentPerUnit } from '@prisma/client';
import { checkoutBlocks, type FleetAssetRow } from '../assets/assets.service';

/**
 * The equipment a job needs (Fleet, Required Equipment Rules) against what is on its trucks and on the job itself. The
 * rules name equipment in words and no list ties those words to an asset, so a piece counts when its type, name, label
 * or model has the rule's words in it. What no piece matches is "not found", never "missing".
 */
export type RuleFacts = {
  id: string;
  equipment: string;
  qty: number;
  per: EquipmentPerUnit;
  enforcement: EquipmentEnforcement;
  substitutes: string | null;
  condition: string | null;
  overrides: Array<{ customerId: string; qty: number }>;
};
export type Piece = Pick<FleetAssetRow, 'assetCode' | 'assetLabel' | 'name' | 'model' | 'equipmentType' | 'exceptions' | 'exceptionLabel'> & {
  /** On the job itself; else it came with the truck. */
  onJob: boolean;
};
export type Requirement = {
  id: string;
  equipment: string;
  needed: number;
  found: number;
  enforcement: EquipmentEnforcement;
  condition: string | null;
  state: 'READY' | 'ATTENTION' | 'BLOCKED' | 'NOT_FOUND';
  label: string;
  /** Stands in for the equipment the rule names. */
  substitute: string | null;
  assets: string[];
};

/** "4-Gas Monitors" and "4 GAS MONITOR" are the same words. */
const words = (text: string) =>
  text
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, ' ')
    .trim()
    .split(' ')
    .map((word) => (word.length > 3 && !word.endsWith('SS') ? word.replace(/S$/, '') : word))
    .join(' ');

export function isEquipment(wanted: string, piece: Pick<Piece, 'assetLabel' | 'name' | 'model' | 'equipmentType'>) {
  const want = words(wanted);
  return Boolean(want) && [piece.equipmentType, piece.name, piece.assetLabel, piece.model].some((text) => ` ${words(text)} `.includes(` ${want} `));
}

const RANK = { READY: 0, ATTENTION: 1, BLOCKED: 2 };
const stateOf = (piece: Piece) => (checkoutBlocks(piece.exceptions).length ? 'BLOCKED' : piece.exceptions.length ? 'ATTENTION' : 'READY');

export function requirement(rule: RuleFacts, pieces: Piece[], job: { customerId: string; technicians: number; trucks: number }): Requirement {
  const each = rule.overrides.find((row) => row.customerId === job.customerId)?.qty ?? rule.qty;
  const needed = each * (rule.per === 'TECHNICIAN' ? Math.max(1, job.technicians) : rule.per === 'TRUCK' ? Math.max(1, job.trucks) : 1);
  const named = pieces.filter((piece) => isEquipment(rule.equipment, piece));
  const others = (rule.substitutes ?? '').split(/[,;/\n]|\bor\b/i).map((text) => text.trim()).filter(Boolean);
  const stand = pieces.filter((piece) => !named.includes(piece) && others.some((text) => isEquipment(text, piece)));
  // The best pieces first: one overdue monitor does not matter while enough good ones are there.
  const best = [...named, ...stand].map((piece) => ({ piece, state: stateOf(piece) })).sort((a, b) => RANK[a.state as keyof typeof RANK] - RANK[b.state as keyof typeof RANK]);
  const used = best.slice(0, needed);
  const worst = used.at(-1);
  const base = {
    id: rule.id,
    equipment: rule.equipment,
    needed,
    found: best.length,
    enforcement: rule.enforcement,
    condition: rule.condition,
    substitute: used.map(({ piece }) => piece).find((piece) => stand.includes(piece))?.assetCode ?? null,
    assets: used.map(({ piece }) => piece.assetCode),
  };
  if (!worst) return { ...base, state: 'NOT_FOUND', label: 'NOT FOUND' };
  if (best.length < needed) return { ...base, state: 'NOT_FOUND', label: `${best.length} OF ${needed} FOUND` };
  if (worst.state !== 'READY') return { ...base, state: worst.state as 'ATTENTION' | 'BLOCKED', label: worst.piece.exceptionLabel ?? 'NEEDS REVIEW' };
  return { ...base, state: 'READY', label: `${used.every(({ piece }) => piece.onJob) ? 'ON JOB' : 'ON TRUCK'} · READY` };
}
