import { HugeiconsIcon, type IconSvgElement } from "@hugeicons/react";
import {
  Alert02Icon,
  Archive01Icon,
  Briefcase01Icon,
  Building03Icon,
  Calendar03Icon,
  Call02Icon,
  Cancel01Icon,
  CheckListIcon,
  CheckmarkCircle02Icon,
  Clock01Icon,
  DeliveryTruck01Icon,
  DollarCircleIcon,
  File02Icon,
  Invoice01Icon,
  Key01Icon,
  Linkedin01Icon,
  Location01Icon,
  Mail01Icon,
  MapsLocation01Icon,
  Message01Icon,
  Mortarboard02Icon,
  MoreHorizontalCircle01Icon,
  PauseIcon,
  PencilEdit02Icon,
  PercentCircleIcon,
  SecurityCheckIcon,
  SmartPhone01Icon,
  StarIcon,
  Tag01Icon,
  ToolsIcon,
  UserGroupIcon,
  UserMultipleIcon,
  Wallet01Icon,
  Wrench01Icon,
} from "@hugeicons/core-free-icons";

const BLUE = "#338ced";
const ORANGE = "#e76624";
const AQUA = "#00a888";
const AMBER = "#d28e05";
const MAGENTA = "#e24d8b";
const VIOLET = "#9887ef";
const GREEN = "#0aac23";
const GREY = "#A1A1AA";

/** What a figure counts, with its icon and colour: the same thing looks the same on every screen. */
export const KINDS = {
  // Ways of contact
  visit: [Location01Icon, BLUE],
  call: [Call02Icon, AQUA],
  email: [Mail01Icon, AMBER],
  linkedin: [Linkedin01Icon, ORANGE],
  text: [Message01Icon, MAGENTA],
  meeting: [UserMultipleIcon, VIOLET],
  other: [MoreHorizontalCircle01Icon, GREY],
  // People, places and things
  customer: [Building03Icon, BLUE],
  person: [UserGroupIcon, VIOLET],
  site: [MapsLocation01Icon, AQUA],
  truck: [DeliveryTruck01Icon, BLUE],
  equipment: [ToolsIcon, ORANGE],
  phone: [SmartPhone01Icon, BLUE],
  login: [Key01Icon, VIOLET],
  // Work and papers
  job: [Briefcase01Icon, ORANGE],
  repair: [Wrench01Icon, MAGENTA],
  hours: [Clock01Icon, VIOLET],
  date: [Calendar03Icon, MAGENTA],
  form: [File02Icon, AQUA],
  quote: [File02Icon, ORANGE],
  bill: [Invoice01Icon, BLUE],
  money: [DollarCircleIcon, GREEN],
  pay: [Wallet01Icon, GREEN],
  price: [Tag01Icon, AQUA],
  rate: [PercentCircleIcon, AQUA],
  rule: [CheckListIcon, VIOLET],
  training: [Mortarboard02Icon, BLUE],
  safety: [SecurityCheckIcon, AQUA],
  // How far something is
  done: [CheckmarkCircle02Icon, GREEN],
  waiting: [Clock01Icon, AMBER],
  problem: [Alert02Icon, AMBER],
  star: [StarIcon, AMBER],
  draft: [PencilEdit02Icon, GREY],
  paused: [PauseIcon, GREY],
  stopped: [Cancel01Icon, GREY],
  archived: [Archive01Icon, GREY],
} satisfies Record<string, [IconSvgElement, string]>;

export type Kind = keyof typeof KINDS;

export function KindIcon({ kind, size = 16, color }: { kind: Kind; size?: number; color?: string }) {
  const [icon, own] = KINDS[kind];
  return <HugeiconsIcon icon={icon} size={size} color={color ?? own} strokeWidth={1.5} className="shrink-0" aria-hidden />;
}

/** The dot beside a way of contact in a list, where the word stands next to it. */
export const KindDot = ({ kind }: { kind: Kind }) => <span aria-hidden className="inline-block size-2 shrink-0 rounded-full" style={{ background: KINDS[kind][1] }} />;
