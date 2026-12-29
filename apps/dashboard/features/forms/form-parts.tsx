"use client";

import * as React from "react";
import { DashboardModal, cn } from "@dark-horse-safety/ui";
import { assetUrl } from "@/lib/api";
import type { FormAnswer, FormItem, FormPhoto, FormSection, QuestionKind } from "@/lib/forms-api";
import { EmptyLine, RecordPanel } from "@/features/records/record-parts";

// The parts of a filed form. They know nothing of JSAs or permits, so truck and equipment forms can use them as they are.

const AMBER = "text-[#FFB900]";

/** One picture or signature: click to enlarge. One we don't have is named, never an empty box. */
function Picture({ photo, label, signature }: { photo: FormPhoto; label: string; signature: boolean }) {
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
function Answer({ answer, kind, label }: { answer: FormAnswer; kind: QuestionKind; label: string }) {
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
        <span className="whitespace-pre-line">{answer.text}</span>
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

const isBlank = (answer: FormAnswer) => !answer.text && !answer.photos.length;

/** Questions on the left, answers beside them; one under the other on a phone. */
export function QuestionList({ items }: { items: FormItem[] }) {
  return (
    <dl className="divide-y-[0.5px] divide-[#27272A] font-sans text-[13px] leading-5">
      {items.map((item, index) => (
        <div key={index} data-print-keep className="grid grid-cols-1 gap-x-6 gap-y-1 py-2.5 first:pt-0 last:pb-0 sm:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
          <dt className="whitespace-pre-line break-words text-[12px] text-[#A1A1AA]">{item.question}</dt>
          <dd className="min-w-0 break-words text-[#E4E4E7]">
            {isBlank(item) ? <span className={AMBER}>Not answered</span> : <Answer answer={item} kind={item.kind} label={item.question} />}
            {item.kind === "signature" && !isBlank(item) ? (
              <p className="mt-1 text-[12px] text-[#A1A1AA]">{item.signer ? `Signed by ${item.signer}` : "The form does not name the signer"}</p>
            ) : null}
          </dd>
        </div>
      ))}
    </dl>
  );
}

/** Repeating lines (crew, gas readings, job steps) as a table; each line is a card on a phone. */
export function AnswerTable({ table, title }: { table: NonNullable<FormSection["table"]>; title: string }) {
  return (
    <div className="overflow-x-auto print:overflow-visible">
      <table className="w-full border-collapse text-left font-sans text-[13px] leading-5 max-sm:block" aria-label={title}>
        <thead className="max-sm:hidden">
          <tr>
            {table.columns.map((column, index) => (
              <th key={index} scope="col" className="border-b-[0.5px] border-[#27272A] pb-2 pr-4 align-bottom text-[12px] font-normal leading-4 text-[#A1A1AA] last:pr-0">
                {column.question}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y-[0.5px] divide-[#27272A] max-sm:block">
          {table.rows.map((row, rowIndex) => (
            <tr key={rowIndex} className="max-sm:block max-sm:py-3 max-sm:first:pt-0 max-sm:last:pb-0">
              {row.map((cell, index) => {
                const column = table.columns[index]!;
                const blank = isBlank(cell);
                return (
                  <td
                    key={index}
                    className={cn(
                      "min-w-0 break-words py-2.5 pr-4 align-top text-[#E4E4E7] last:pr-0 max-sm:grid max-sm:grid-cols-[2fr_3fr] max-sm:gap-3 max-sm:p-0 max-sm:py-1",
                      blank && !column.expected && "max-sm:hidden",
                    )}
                  >
                    <span aria-hidden className="text-[12px] leading-5 text-[#A1A1AA] sm:hidden">
                      {column.question}
                    </span>
                    <div className="min-w-0">
                      {blank ? column.expected ? <span className={AMBER}>Blank</span> : null : <Answer answer={cell} kind={column.kind} label={column.question} />}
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

/** One line that opens into the questions it stands for. Paper has nothing to click, so they are left out there. */
function Folded({ line, questions }: { line: string; questions: string[] }) {
  if (!questions.length) return null;
  return (
    <details className="font-sans text-[12px] leading-5 text-[#A1A1AA]">
      <summary className="w-fit hover:text-[#E4E4E7]">{line}</summary>
      <ul className="mt-1 list-disc space-y-0.5 pl-5">
        {questions.map((question, index) => (
          <li key={index} className="break-words">{question}</li>
        ))}
      </ul>
    </details>
  );
}

const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

export function FormSections({ sections, unused }: { sections: FormSection[]; unused: string[] }) {
  if (!sections.length) return <EmptyLine>No answers are on file for this form</EmptyLine>;
  return (
    <>
      {sections.map((section, index) => (
        <RecordPanel key={`${section.title}-${index}`} title={section.title}>
          <div className="space-y-3">
            {section.nothing ? <p className={cn("font-sans text-[13px]", AMBER)}>Nothing was filled in here</p> : null}
            {section.items.length ? <QuestionList items={section.items} /> : null}
            {section.table ? <AnswerTable table={section.table} title={section.title} /> : null}
            <Folded line={count(section.blank.length, "question left blank", "questions left blank")} questions={section.blank} />
            <Folded line={count(section.notHeld.length, "answer is not in our files", "answers are not in our files")} questions={section.notHeld} />
          </div>
        </RecordPanel>
      ))}
      {unused.length ? <p className="px-1 font-sans text-[12px] leading-5 text-[#A1A1AA]">Parts not used on this form: {unused.join(", ")}</p> : null}
    </>
  );
}
