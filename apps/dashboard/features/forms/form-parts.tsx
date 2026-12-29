"use client";

import * as React from "react";
import { DashboardModal, cn } from "@dark-horse-safety/ui";
import { assetUrl } from "@/lib/api";
import type { FiledForm, FormAnswer, FormItem, FormPhoto, FormPlace, FormProblem, FormSection, QuestionKind } from "@/lib/forms-api";
import { EmptyLine, Facts, RecordLink, RecordPanel, type Fact } from "@/features/records/record-parts";

// The parts of a filed form. They know nothing of JSAs or permits, so truck and equipment forms can use them as they are.

const AMBER = "text-[#FFB900]";
/** An answer that is one of the form's problems. Its own words say what is wrong; the color is not alone. */
const RED = "font-[590] text-[#FF8A8C]";

/** Where a section, question or cell is on the page. */
const placeId = ({ section, item, row, column }: Omit<FormPlace, "label">) =>
  ["form", section, item === undefined ? null : `q${item}`, row === undefined ? null : `r${row}c${column}`].filter((part) => part !== null).join("-");

/** A link within the form. It moves the page and the keyboard there and leaves the address alone, so Back still leaves the form. */
function JumpLink({ to, className, children }: { to: string; className?: string; children: React.ReactNode }) {
  return (
    <a
      href={`#${to}`}
      className={className}
      onClick={(event) => {
        const target = document.getElementById(to);
        if (!target || event.metaKey || event.ctrlKey || event.shiftKey) return;
        event.preventDefault();
        target.focus({ preventScroll: true });
        target.scrollIntoView({ block: "start" });
      }}
    >
      {children}
    </a>
  );
}
/** Below the sticky row of sections. */
const JUMP_TARGET = "scroll-mt-28 outline-offset-4 @4xl/form:scroll-mt-36";
/** A statement this long is hard to read in a narrow column: it gets the full width, with its answer under it. */
const LONG = 110;

/** One picture or signature: click to enlarge. One we don't have is named, never an empty box. */
export function Picture({ photo, label, signature = false }: { photo: FormPhoto; label: string; signature?: boolean }) {
  const [open, setOpen] = React.useState(false);
  const [broken, setBroken] = React.useState(false);
  const what = signature ? "Signature" : "Picture";
  if (!photo.url || broken) {
    return <span className="text-[12px] text-[#A1A1AA]">{broken ? `${what} could not be opened` : `${what} not on file`}</span>;
  }
  const image = (className: string) => (
    // eslint-disable-next-line @next/next/no-img-element -- stored pictures, not optimised by next/image
    <img src={assetUrl(photo.url)} alt={label} onError={() => setBroken(true)} className={className} />
  );
  return (
    <>
      <button type="button" aria-label={`Enlarge: ${label}`} onClick={() => setOpen(true)} className="block overflow-hidden rounded-md bg-[#E4E4E7]">
        {image(signature ? "h-12 w-28 object-contain p-1" : "h-24 w-24 object-cover print:h-40 print:w-40 print:object-contain")}
      </button>
      <DashboardModal open={open} onClose={() => setOpen(false)} title={label} widthClassName="max-w-4xl">
        {image("mx-auto max-h-[75dvh] max-w-full rounded-md bg-[#E4E4E7] object-contain")}
      </DashboardModal>
    </>
  );
}

/** An answer as the technician gave it: words, a list when several were picked, pictures. */
export function Answer({ answer, kind, label }: { answer: FormAnswer; kind: QuestionKind; label: string }) {
  const lines = kind === "choice" && answer.text ? answer.text.split(/\r?\n/).map((line) => line.trim()).filter(Boolean) : [];
  return (
    <>
      {lines.length > 1 ? (
        <ul className="list-disc space-y-0.5 pl-4 marker:text-[#71717B]">
          {lines.map((line, index) => (
            <li key={index}>{line}</li>
          ))}
        </ul>
      ) : answer.text ? (
        <span className={cn("whitespace-pre-line", answer.problem && RED)}>{answer.href ? <RecordLink href={answer.href}>{answer.text}</RecordLink> : answer.text}</span>
      ) : null}
      {answer.photos.length ? (
        <div className={cn("flex flex-wrap items-center gap-2", answer.text && "mt-2")}>
          {answer.photos.map((photo, index) => (
            <Picture key={`${photo.url}-${index}`} photo={photo} label={answer.photos.length > 1 ? `${label} (${index + 1})` : label} signature={kind === "signature"} />
          ))}
        </div>
      ) : null}
    </>
  );
}

export const isBlank = (answer: FormAnswer) => !answer.text && !answer.photos.length;

/** Questions on the left, answers beside them; one under the other where the form is narrow. The No answers of a hazard list are one line that opens. */
export function QuestionList({ items, section }: { items: FormItem[]; section: number }) {
  const folded = items.filter((item) => item.folded).map((item) => item.question);
  return (
    <div className="space-y-3">
    <dl className="divide-y-[0.5px] divide-[#27272A] font-sans text-[14px] leading-5">
      {items.map((item, index) => item.folded ? null : (
        <div
          key={index}
          id={placeId({ section, item: index })}
          tabIndex={-1}
          data-print-keep
          className={cn("grid grid-cols-1 gap-x-6 gap-y-1 py-2.5 first:pt-0 last:pb-0", item.question.length <= LONG && "@lg/form:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]", JUMP_TARGET)}
        >
          <dt className={cn("whitespace-pre-line break-words text-[#A1A1AA]", item.question.length <= LONG && "text-[13px]")}>{item.question}</dt>
          <dd className="min-w-0 break-words text-[#E4E4E7]">
            {isBlank(item) ? <span className={AMBER}>Not answered</span> : <Answer answer={item} kind={item.kind} label={item.question} />}
            {item.kind === "signature" && !isBlank(item) ? (
              <p className="mt-1 text-[12px] text-[#A1A1AA]">{item.signer ? `Signed by ${item.signer}` : "The form does not name the signer"}</p>
            ) : null}
          </dd>
        </div>
      ))}
    </dl>
    <Folded line={`${folded.length} answered No`} paper="Answered No" questions={folded} />
    </div>
  );
}

/** Repeating lines (crew, gas readings, job steps) as a table; each line is a card where the form is narrow. */
export function AnswerTable({ table, title, section }: { table: NonNullable<FormSection["table"]>; title: string; section: number }) {
  return (
    <div className="overflow-x-auto print:overflow-visible">
      <table className="w-full border-collapse text-left font-sans text-[14px] leading-5 @max-xl/form:block" aria-label={title}>
        <thead className="@max-xl/form:hidden">
          <tr>
            {table.columns.map((column, index) => (
              <th key={index} scope="col" className="border-b-[0.5px] border-[#27272A] pb-2 pr-4 align-bottom text-[13px] font-normal leading-4 text-[#A1A1AA] last:pr-0">
                {column.question}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y-[0.5px] divide-[#27272A] @max-xl/form:block">
          {table.rows.map((row, rowIndex) => (
            <tr key={rowIndex} className="@max-xl/form:block @max-xl/form:py-3 @max-xl/form:first:pt-0 @max-xl/form:last:pb-0">
              {row.map((cell, index) => {
                const column = table.columns[index]!;
                const blank = isBlank(cell);
                return (
                  <td
                    key={index}
                    id={cell.problem ? placeId({ section, row: rowIndex, column: index }) : undefined}
                    tabIndex={cell.problem ? -1 : undefined}
                    className={cn(
                      JUMP_TARGET,
                      "min-w-0 break-words py-2.5 pr-4 align-top text-[#E4E4E7] last:pr-0 @max-xl/form:grid @max-xl/form:grid-cols-[2fr_3fr] @max-xl/form:gap-3 @max-xl/form:p-0 @max-xl/form:py-1",
                      blank && !column.expected && !cell.problem && "@max-xl/form:hidden",
                    )}
                  >
                    <span aria-hidden className="text-[13px] leading-5 text-[#A1A1AA] @xl/form:hidden">
                      {column.question}
                    </span>
                    <div className="min-w-0">
                      {blank ? cell.problem ? <span className={RED}>Missing</span> : column.expected ? <span className={AMBER}>Blank</span> : null : <Answer answer={cell} kind={column.kind} label={column.question} />}
                    </div>
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** One line that opens into the questions it stands for. Paper has nothing to click: there they are written out. */
function Folded({ line, paper, questions }: { line: string; paper: string; questions: string[] }) {
  if (!questions.length) return null;
  return (
    <>
      <details className="font-sans text-[13px] leading-5 text-[#A1A1AA] print:hidden">
        <summary className="w-fit py-1 underline decoration-[#52525B] underline-offset-2 hover:text-[#E4E4E7]">{line}</summary>
        <ul className="mt-1 list-disc space-y-0.5 pl-5">
          {questions.map((question, index) => (
            <li key={index} className="break-words">{question}</li>
          ))}
        </ul>
      </details>
      <p className="hidden break-words font-sans text-[13px] leading-5 print:block">
        {paper}: {questions.join("; ")}
      </p>
    </>
  );
}

const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** What to know before reading the form; `more` comes first (who filed it, when). */
export function FormSummary({ form, more = [] }: { form: FiledForm; more?: Fact[] }) {
  return <Facts items={[...more, ...form.summary]} className="grid-cols-2 @2xl/form:grid-cols-4" />;
}

const PLACES = 4;

function Problem({ problem }: { problem: FormProblem }) {
  const [all, setAll] = React.useState(false);
  return (
    <li>
      <p className="font-[510]">{problem.text}</p>
      <ul className="mt-1 flex flex-wrap gap-x-4 gap-y-1 text-[13px] text-[#D4D4D8]">
        {problem.places.map((place, index) => (
          <li key={index} className={cn("min-w-0 break-words", !all && index >= PLACES && "hidden print:list-item")}>
            <JumpLink to={placeId(place)} className="underline decoration-[#71717B] underline-offset-2 hover:decoration-current">
              {place.label}
            </JumpLink>
          </li>
        ))}
        {problem.places.length > PLACES ? (
          <li className="print:hidden">
            <button type="button" aria-expanded={all} onClick={() => setAll((v) => !v)} className="text-[#A1A1AA] underline underline-offset-2 hover:text-[#E4E4E7]">
              {all ? "Show fewer" : `${problem.places.length - PLACES} more`}
            </button>
          </li>
        ) : null}
      </ul>
    </li>
  );
}

/** What is wrong on the form, by the form's own words, each with a link to its place. Nothing at all when there is nothing. */
export function FormProblems({ problems }: { problems: FormProblem[] }) {
  if (!problems.length) return null;
  return (
    <section aria-label="Problems on this form" className="rounded-lg border-l-[3px] border-[#FF6467] bg-[#FF6467]/10 px-4 py-3 font-sans text-[14px] leading-5 text-[#E4E4E7]">
      <ul className="space-y-3">
        {problems.map((problem) => (
          <Problem key={problem.text} problem={problem} />
        ))}
      </ul>
    </section>
  );
}

/** More sections than this (one audit form) would fill the screen with rows of links. */
const WRAP = 14;

/** Links to the sections. They stay at the top while the form scrolls: one row that moves sideways, or as many as they need where the form is wide. */
function SectionLinks({ sections, problems }: { sections: FormSection[]; problems: FormProblem[] }) {
  if (sections.length < 3) return null;
  const wrong = new Set(problems.flatMap((problem) => problem.places.map((place) => place.section)));
  return (
    <nav aria-label="Sections of this form" data-print-hide className="sticky top-0 z-10 bg-shell py-2">
      <ul className={cn("flex gap-2 overflow-x-auto p-0.5 font-sans text-[13px] leading-5", sections.length <= WRAP && "@4xl/form:flex-wrap")}>
        {sections.map((section, index) => (
          <li key={index} className="shrink-0">
            <JumpLink
              to={placeId({ section: index })}
              className="relative flex h-8 items-center gap-1.5 rounded-full border-[0.5px] border-[#3F3F46] bg-[#18181B] px-3 text-[#D4D4D8] hover:border-[#71717B] hover:text-white"
            >
              {section.title}
              {wrong.has(index) ? (
                <>
                  <span aria-hidden className="font-[590] text-[#FF6467]">!</span>
                  <span className="sr-only">(has a problem)</span>
                </>
              ) : null}
            </JumpLink>
          </li>
        ))}
      </ul>
    </nav>
  );
}

/** The form itself, the same on its own page and on the job: problems, links to the sections, the sections. */
export function FormBody({ form }: { form: FiledForm }) {
  const { sections, unused, problems } = form;
  if (!sections.length) return <EmptyLine>No answers are on file for this form</EmptyLine>;
  return (
    <div className="space-y-4">
      <FormProblems problems={problems} />
      <SectionLinks sections={sections} problems={problems} />
      {sections.map((section, index) => (
        <div key={index} id={placeId({ section: index })} tabIndex={-1} className={JUMP_TARGET}>
          <RecordPanel title={section.title}>
            <div className="space-y-3">
              {section.nothing ? <p className={cn("font-sans text-[14px]", AMBER)}>Nothing was filled in here</p> : null}
              {section.items.length ? <QuestionList items={section.items} section={index} /> : null}
              {section.table ? <AnswerTable table={section.table} title={section.title} section={index} /> : null}
              <Folded line={count(section.blank.length, "question left blank", "questions left blank")} paper="Left blank" questions={section.blank} />
              <Folded line={count(section.notHeld.length, "answer is not in our files", "answers are not in our files")} paper="Not in our files" questions={section.notHeld} />
            </div>
          </RecordPanel>
        </div>
      ))}
      {unused.length ? <p className="px-1 font-sans text-[13px] leading-5 text-[#A1A1AA]">Parts not used on this form: {unused.join(", ")}</p> : null}
    </div>
  );
}

const PAGES: Array<[path: string, label: string]> = [
  ["/safety/audits/", "Open the audit"],
  ["/fleet/inspections/", "Open the inspection"],
];
/** The page the record had before: it can hold a review, findings, the asset's other inspections. */
export function RecordPageLink({ form }: { form: Pick<FiledForm, "pageHref"> }) {
  if (!form.pageHref) return null;
  const label = PAGES.find(([path]) => form.pageHref!.startsWith(path))?.[1] ?? "Open the compliance document";
  return (
    <RecordLink href={form.pageHref} className="font-sans text-[14px] text-[#D4D4D8]">
      {label}
    </RecordLink>
  );
}
