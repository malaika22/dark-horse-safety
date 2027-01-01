"use client";

import * as React from "react";
import { HugeiconsIcon } from "@hugeicons/react";
import { Add01Icon, ArrowDown01Icon, ArrowUp01Icon, Cancel01Icon, Copy01Icon, Delete02Icon } from "@hugeicons/core-free-icons";
import { DashboardModal, DashboardSelect, DashboardToggle, DashboardToolbarButton, cn, useConfirm } from "@dark-horse-safety/ui";
import { formText, versionName } from "@/features/forms/form-text";
import { safetyApi, type PhoneProblem, type SafetyFormDetail, type SafetyFormField, type SafetyFormSection } from "@/lib/safety-api";
import * as edit from "@/lib/form-edit";
import { useLeaveGuard } from "@/lib/leave-guard";
import { toastApiError, toastInfo, toastSuccess } from "@/lib/toast";
import { sectionFacts } from "./form-reader";
import { AnswerIcon, PhoneView, answerWord, choicesText } from "./phone-view";
import { askedWhen } from "./safety-form-questions";
import { usePhoneCheck } from "./safety-form-tabs";

const newKey = () => `f-${Math.random().toString(36).slice(2, 10)}`;
const things = (n: number) => `${n} ${n === 1 ? "thing" : "things"}`;
const questions = (n: number) => `${n} ${n === 1 ? "question" : "questions"}`;
const input = "w-full rounded-lg border-[0.5px] border-[#3F3F46] bg-[#09090B] px-3 py-2 font-sans text-[14px] leading-5 text-[#FAFAFA] outline-none placeholder:text-[#A1A1AA] focus:border-[#378ADD]";
const select = cn(input, "h-10");
const caption = "block font-sans text-[13px] leading-5 text-[#A1A1AA]";

/** What to fix before a form can be published, each with the way to it. */
export function MissingDialog({ problems, sections, onFix, onClose }: { problems: PhoneProblem[] | null; sections: SafetyFormSection[]; /** Left out for people who can't change the form. */ onFix?: (problem: PhoneProblem) => void; onClose: () => void }) {
  return (
    <DashboardModal open={problems !== null} onClose={onClose} title={`${things(problems?.length ?? 0)} to fix before ${onFix ? "you can publish" : "it can be published"}`} widthClassName="max-w-xl">
      <ul data-readable className="divide-y-[0.5px] divide-[#27272A] font-sans text-[14px] leading-5">
        {problems?.map((problem, index) => {
          const section = sections.find(({ id }) => id === problem.sectionKey);
          return (
            <li key={index} className="flex items-start justify-between gap-4 py-3">
              <span className="min-w-0 break-words">
                <span className="block text-[#FAFAFA]">{problem.message}</span>
                {section?.title.trim() ? <span className="block text-[13px] text-[#A1A1AA]">Section “{formText(section.title)}”</span> : null}
              </span>
              {onFix ? (
                <DashboardToolbarButton aria-label={`Fix it: ${problem.message}`} onClick={() => onFix(problem)}>
                  Fix it
                </DashboardToolbarButton>
              ) : null}
            </li>
          );
        })}
      </ul>
    </DashboardModal>
  );
}

function IconButton({ icon, label, disabled, onClick }: { icon: typeof Add01Icon; label: string; disabled?: boolean; onClick: () => void }) {
  return (
    <button type="button" aria-label={label} title={label} disabled={disabled} onClick={onClick} className="inline-flex size-8 shrink-0 items-center justify-center rounded-lg text-[#D4D4D8] outline-none hover:bg-[#27272A] focus-visible:ring-1 focus-visible:ring-[#378ADD] disabled:opacity-30 disabled:hover:bg-transparent">
      <HugeiconsIcon icon={icon} size={16} strokeWidth={1.5} aria-hidden />
    </button>
  );
}

const Mark = ({ n }: { n: number }) => (n ? <span className="shrink-0 rounded-md bg-[#412402] px-1.5 text-[12px] leading-5 text-[#FAC775]" title={`${things(n)} missing here`}><span className="sr-only">{things(n)} missing</span><span aria-hidden>{n}</span></span> : null);

/** The parts of the page "Fix it" and a new question put the cursor in. */
const spot = (id: string, part: string) => `edit-${id}-${part}`;

/** The section, the question and the place in it that a problem is about. */
function placeOf(problem: PhoneProblem | null, sections: SafetyFormSection[]) {
  const question = problem?.fieldKey ? edit.shownAs(sections, problem.fieldKey) : null;
  const section = sections.find(({ id, fields }) => (question ? fields.some((field) => field.id === question) : id === problem?.sectionKey));
  const field = section?.fields.find(({ id }) => id === question);
  return { section: section?.id, question, spot: field ? { id: spot(field.id, edit.fixPart(field)) } : section ? { id: spot(section.id, "title") } : null };
}

type Change = (next: SafetyFormSection[], undo?: string) => void;

/** The question that is open: everything about it, in place. */
function QuestionEditor({ field, sections, change, onOpen }: { field: SafetyFormField; sections: SafetyFormSection[]; change: Change; onOpen: (id: string | null, part?: string) => void }) {
  const [confirm, dialog] = useConfirm();
  const all = sections.flatMap(({ fields }) => fields);
  const kind = edit.kindOf(field);
  const line = edit.lineOf(field.id);
  const words = field.type === "STATIC_TEXT";
  const update = (patch: Partial<SafetyFormField>) => change(edit.updateQuestion(sections, field.id, patch));
  const lines = edit.allLines(sections, field.id);
  const waiting = edit.waitingFor(sections, lines);
  const names = (list: SafetyFormField[]) => list.slice(0, 3).map((one) => `“${formText(edit.questionText(one))}”`).join(", ") + (list.length > 3 ? ` and ${list.length - 3} more` : "");
  const always = (list: SafetyFormField[]) => `${list.length === 1 ? "A question is" : `${list.length} questions are`} only asked after it: ${names(list)}. From then on ${list.length === 1 ? "it is" : "they are"} always asked.`;

  const remove = async () => {
    if (waiting.length && !(await confirm(`Delete this question? ${always(waiting)}`, { confirmLabel: "Delete the question", destructive: true }))) return;
    onOpen(null);
    change(edit.removeQuestion(sections, field.id), "Question deleted.");
  };
  const removeChoice = async (at: number) => {
    const option = field.options?.[at];
    const after = option ? edit.waitingFor(sections, lines, option) : [];
    if (after.length && !(await confirm(`Remove the choice “${formText(option!)}”? ${always(after)}`, { confirmLabel: "Remove the choice", destructive: true }))) return;
    change(edit.removeChoice(sections, field.id, at), "Choice removed.");
  };

  const when = field.visibleWhen;
  const possible = edit.conditionsFor(sections, field.id);
  const other = when ? all.find(({ id }) => id === when.field) : undefined;
  const chosen = possible.find((one) => one.field.id === when?.field);
  const answers = chosen?.answers ?? (when ? [when.equals as string | boolean] : []);
  const answerText = (answer: unknown) => (answer === true ? "Ticked" : answer === false ? "Not ticked" : formText(String(answer)));
  const moved = (step: -1 | 1) => edit.moveQuestion(sections, field.id, step);
  const [up, down] = [moved(-1), moved(1)];

  return (
    <div className="space-y-4 rounded-xl border border-[#378ADD] bg-[#18181B] p-4">
      <label className="block space-y-1">
        <span className={caption}>{words ? "Words to read" : "Question"}</span>
        <textarea
          id={spot(field.id, "text")}
          rows={edit.questionText(field).split("\n").reduce((rows, text) => rows + Math.max(1, Math.ceil(text.length / 60)), 0)}
          className={cn(input, "field-sizing-content resize-none")}
          placeholder={words ? "What the technician reads" : "Write the question"}
          value={edit.questionText(field)}
          onChange={(event) => update({ label: words ? event.target.value : event.target.value.replace(/\n/g, " ") })}
        />
      </label>
      {line && lines.length > 1 ? <p className={caption}>The same on all {lines.length} lines: what you change here changes on each of them.</p> : null}

      <div className="grid gap-4 sm:grid-cols-2">
        <label className="block space-y-1">
          <span className={caption}>Kind of answer</span>
          <DashboardSelect className={select} aria-label="Kind of answer" value={kind} onChange={(event) => update(edit.kindPatch(field, event.target.value))}>
            {edit.QUESTION_KINDS.map(({ id, label }) => <option key={id} value={id}>{label}</option>)}
            {edit.QUESTION_KINDS.some(({ id }) => id === kind) ? null : <option value={kind}>{edit.kindLabel(kind)}</option>}
          </DashboardSelect>
        </label>
        {words ? null : (
          <div className="space-y-1">
            <span className={caption}>{line && lines.length > 1 ? "Has to be answered (other lines: once they are started)" : "Has to be answered"}</span>
            <DashboardToggle label="Required" checked={edit.isRequired(field)} onCheckedChange={(required) => update({ required })} />
          </div>
        )}
      </div>

      {edit.hasChoices(field) && kind !== "YES_NO" ? (
        <fieldset className="space-y-2">
          <legend className={cn(caption, "mb-1")}>Choices</legend>
          {(field.options ?? []).map((option, at) => (
            <div key={at} className="flex items-center gap-2">
              <input
                id={at ? undefined : spot(field.id, "choices")}
                aria-label={`Choice ${at + 1}`}
                className={input}
                placeholder="Write a choice"
                value={option}
                onChange={(event) => change(edit.renameChoice(sections, field.id, at, event.target.value))}
                onKeyDown={(event) => {
                  if (event.key !== "Enter") return;
                  event.preventDefault();
                  update({ options: [...(field.options ?? []), ""] });
                }}
                // A new empty line is there to be written on.
                autoFocus={at > 0 && at === field.options!.length - 1 && !option}
              />
              <IconButton icon={Cancel01Icon} label={`Remove choice ${at + 1}`} onClick={() => void removeChoice(at)} />
            </div>
          ))}
          <button type="button" id={field.options?.length ? undefined : spot(field.id, "choices")} className="action-link font-sans text-[14px]" onClick={() => update({ options: [...(field.options ?? []), ""] })}>
            + Add a choice
          </button>
        </fieldset>
      ) : null}

      <div className="space-y-2">
        <span className={caption}>When it is asked</span>
        <div className="grid gap-2 sm:grid-cols-2">
          <DashboardSelect
            className={select}
            id={spot(field.id, "when")}
            aria-label="When it is asked"
            value={when?.field ?? ""}
            onChange={(event) => {
              const next = possible.find((one) => one.field.id === event.target.value);
              update({ visibleWhen: next ? { field: next.field.id, equals: next.answers[0] } : event.target.value ? when : null });
            }}
          >
            <option value="">Always</option>
            {when && !chosen ? <option value={when.field}>{other ? `Only after: ${formText(other.label)}` : "Only after a question that is gone"}</option> : null}
            {possible.map((one) => <option key={one.field.id} value={one.field.id}>{`Only after: ${formText(edit.questionText(one.field)) || "a question without text"}`}</option>)}
          </DashboardSelect>
          {when ? (
            <DashboardSelect className={select} aria-label="and the answer is" value={String(when.equals)} onChange={(event) => update({ visibleWhen: { field: when.field, equals: answers.find((answer) => String(answer) === event.target.value) } })}>
              {answers.some((answer) => answer === when.equals) ? null : <option value={String(when.equals)}>{`Is ${answerText(when.equals)}`}</option>}
              {answers.map((answer) => <option key={String(answer)} value={String(answer)}>{`Is ${answerText(answer)}`}</option>)}
            </DashboardSelect>
          ) : null}
        </div>
        {!possible.length && !when ? <p className={caption}>To ask it only sometimes, put a Yes / No, Choose one or Tick box question before it.</p> : null}
      </div>

      {words || edit.hasChoices(field) || ["CHECKBOX", "PHOTO", "SIGNATURE", "DRAWING", "GPS"].includes(field.type) ? null : (
        <label className="block space-y-1">
          <span className={caption}>Help text in the empty box</span>
          <input className={input} value={field.placeholder ?? ""} onChange={(event) => update({ placeholder: event.target.value })} />
        </label>
      )}

      <div className="flex flex-wrap items-center justify-between gap-2 border-t-[0.5px] border-[#3F3F46] pt-3">
        <div className="flex items-center gap-1">
          <IconButton icon={ArrowUp01Icon} label="Move up" disabled={!up} onClick={() => up && change(up)} />
          <IconButton icon={ArrowDown01Icon} label="Move down" disabled={!down} onClick={() => down && change(down)} />
          <IconButton
            icon={Copy01Icon}
            label="Copy the question"
            onClick={() => {
              const copy = edit.copyQuestion(sections, field.id, newKey());
              change(copy.sections);
              onOpen(copy.id, "text");
            }}
          />
          <IconButton icon={Delete02Icon} label="Delete the question" onClick={() => void remove()} />
        </div>
        <DashboardToolbarButton onClick={() => onOpen(null)}>Done</DashboardToolbarButton>
      </div>
      {dialog}
    </div>
  );
}

/** "Add a question here": first the kind of answer, in plain words. */
function AddQuestion({ open, setOpen, onAdd }: { open: boolean; setOpen: (open: boolean) => void; onAdd: (kind: string) => void }) {
  if (!open)
    return (
      <button type="button" aria-expanded={false} onClick={() => setOpen(true)} className="flex w-full items-center justify-center gap-2 rounded-xl border border-dashed border-[#378ADD] px-4 py-3 font-sans text-[14px] text-[#7FB8F5] outline-none hover:bg-[#18181B] focus-visible:ring-1 focus-visible:ring-[#378ADD]">
        <HugeiconsIcon icon={Add01Icon} size={16} strokeWidth={1.5} aria-hidden /> Add a question here
      </button>
    );
  return (
    <div className="space-y-3 rounded-xl border border-dashed border-[#378ADD] p-4 font-sans text-[14px]">
      <div className="flex items-center justify-between gap-3">
        <p className="text-[#FAFAFA]">What kind of answer do you need?</p>
        <IconButton icon={Cancel01Icon} label="Don't add a question" onClick={() => setOpen(false)} />
      </div>
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
        {edit.QUESTION_KINDS.map(({ id, label }, index) => (
          <button
            key={id}
            type="button"
            autoFocus={!index}
            onClick={() => {
              setOpen(false);
              onAdd(id);
            }}
            className="flex min-w-0 items-center gap-2 rounded-lg border-[0.5px] border-[#3F3F46] bg-[#18181B] px-3 py-2 text-left text-[#E4E4E7] outline-none hover:border-[#378ADD] focus-visible:border-[#378ADD]"
          >
            <AnswerIcon kind={id} /> <span className="min-w-0 break-words">{label}</span>
          </button>
        ))}
      </div>
    </div>
  );
}

/** A question that is closed: one button that opens it. */
function ClosedQuestion({ field, all, missing, onOpen }: { field: SafetyFormField; all: SafetyFormField[]; missing: number; onOpen: () => void }) {
  const text = edit.questionText(field);
  const [choices, when] = [choicesText(field), askedWhen(field, all)];
  return (
    <button type="button" onClick={onOpen} className="flex w-full gap-3 rounded-xl border-[0.5px] border-[#27272A] bg-[#18181B] px-4 py-3 text-left outline-none hover:border-[#378ADD] focus-visible:border-[#378ADD]">
      <span className="mt-0.5"><AnswerIcon kind={edit.kindOf(field)} /></span>
      <span className="min-w-0 flex-1 break-words">
        <span className="whitespace-pre-line text-[#FAFAFA]">{text.trim() ? formText(text) : <span className="text-[#FAC775]">No text yet</span>}</span>
        {edit.isRequired(field) ? <span className="text-[#FFB900]"><span aria-hidden> *</span><span className="sr-only"> (required)</span></span> : null}
        {choices ? <span className="block text-[13px] text-[#A1A1AA]">{choices}</span> : null}
        {when ? <span className="block text-[13px] text-[#A1A1AA]">{when}</span> : null}
      </span>
      <span className="flex shrink-0 items-start gap-2 text-[13px] text-[#A1A1AA]">
        <Mark n={missing} /> {answerWord(field)}
      </span>
    </button>
  );
}

/** Building a form: its sections, the questions of one of them, and that section on the phone. */
export function FormEditor({ form, isAdmin, start, onSaved, onLeave }: { form: SafetyFormDetail; isAdmin: boolean; /** What to open first. */ start: PhoneProblem | null; onSaved: (next: SafetyFormDetail) => void; onLeave: () => void }) {
  const live = form.status === "ACTIVE";
  const [title, setTitle] = React.useState(form.title);
  // A new form starts with one section to write in.
  const [sections, setSections] = React.useState<SafetyFormSection[]>(() => (form.sections.length ? form.sections : [{ id: newKey(), title: "", fields: [] }]));
  const [begin] = React.useState(() => placeOf(start, sections));
  const [sectionId, setSectionId] = React.useState(begin.section ?? sections[0]!.id);
  const [openId, setOpenId] = React.useState<string | null>(begin.question);
  const [spotId, setSpotId] = React.useState<{ id: string } | null>(begin.spot);
  // The section where the kinds of answers are open to pick from. "No questions yet" opens them too.
  const [adding, setAdding] = React.useState<string | null>(start && !start.sectionKey ? sections[0]!.id : null);
  const [undo, setUndo] = React.useState<{ said: string; sections: SafetyFormSection[] } | null>(null);
  const [fixing, setFixing] = React.useState<PhoneProblem[] | null>(null);
  const [onPhone, setOnPhone] = React.useState(false);
  const [busy, setBusy] = React.useState(false);
  const [confirm, dialog] = useConfirm();

  const stored = React.useMemo(() => edit.forSaving(sections), [sections]);
  const text = JSON.stringify([title.trim(), stored]);
  const [savedText, setSavedText] = React.useState(text);
  const dirty = text !== savedText;
  const problems = usePhoneCheck(stored, true) ?? form.phoneCheck;

  const askLeave = () => confirm("Leave without saving? Your changes to this form are lost.", { confirmLabel: "Leave without saving", destructive: true });
  useLeaveGuard(dirty && !busy, askLeave);

  const at = Math.max(0, sections.findIndex(({ id }) => id === sectionId));
  const section = sections[at];
  const all = sections.flatMap(({ fields }) => fields);
  const missing = { section: (id: string) => problems.filter((problem) => problem.sectionKey === id).length, question: (id: string) => problems.filter((problem) => problem.fieldKey && edit.shownAs(sections, problem.fieldKey) === id).length };

  const change: Change = (next, said) => {
    setUndo(said ? { said, sections } : null);
    setSections(next);
  };
  const open = (id: string | null, part?: string) => {
    setOpenId(id);
    if (id && part) setSpotId({ id: spot(id, part) });
  };
  const goTo = (id: string) => {
    setSectionId(id);
    setOpenId(null);
  };
  const fix = (problem: PhoneProblem) => {
    setFixing(null);
    if (!problem.sectionKey) return section ? setAdding(section.id) : addSection();
    const place = placeOf(problem, sections);
    if (place.section) setSectionId(place.section);
    setOpenId(place.question);
    setSpotId(place.spot);
  };

  // The cursor goes there once the place is on the page, and after a window that closes gave it back.
  React.useEffect(() => {
    if (!spotId) return;
    const timer = window.setTimeout(() => {
      const place = document.getElementById(spotId.id);
      place?.scrollIntoView({ block: "center" });
      place?.focus({ preventScroll: true });
    }, 50);
    return () => window.clearTimeout(timer);
  }, [spotId]);

  const save = async () => {
    // A form keeps its name when the box was emptied.
    const name = title.trim() || form.title;
    const { data } = await safetyApi.updateForm(form.id, { title: name, sections: stored });
    if (!title.trim()) setTitle(name);
    setSavedText(JSON.stringify([name, stored]));
    onSaved(data);
  };
  const run = async (step: () => Promise<void>) => {
    setBusy(true);
    try {
      await step();
    } catch (err) {
      toastApiError(err);
    } finally {
      setBusy(false);
    }
  };
  const saveDraft = () => run(async () => {
    await save();
    toastSuccess("Form saved");
  });
  /** Saves a draft first, then says what is missing, or asks and publishes. */
  const publish = () => run(async () => {
    const { phoneCheck } = (await safetyApi.checkForm(stored)).data;
    if (phoneCheck.length) {
      setFixing(phoneCheck);
      // What can't be stored yet is in the list as well.
      if (dirty && !live) await save();
      return;
    }
    if (live) {
      if (
        !(await confirm(
          `Publish your changes as ${versionName(form.nextVersion ?? "").toLowerCase()}? Technicians get it at once, and one that is started but not sent has to be looked at again. Forms already filed stay on the version they were filled in on.`,
          { confirmLabel: "Publish the changes" },
        ))
      )
        return;
      await save();
      toastSuccess("Your changes are on the phones");
    } else {
      if (dirty) await save();
      if (!(await confirm(publishWords(form, title), { confirmLabel: "Publish" }))) return;
      onSaved((await safetyApi.publishForm(form.id)).data);
      toastSuccess("It is on the phones now");
    }
    onLeave();
  });
  const close = async () => {
    if (!dirty || (await askLeave())) onLeave();
  };

  const addSection = () => {
    const id = newKey();
    change([...sections, { id, title: "", fields: [] }]);
    goTo(id);
    setSpotId({ id: spot(id, "title") });
  };
  const deleteSection = async () => {
    if (!section) return;
    const count = edit.shownFields(section).length;
    const waiting = edit.waitingFor(sections, section.fields.map(({ id }) => id));
    if (
      count &&
      !(await confirm(
        `Delete ${section.title.trim() ? `the section “${formText(section.title)}”` : "this section"} and its ${questions(count)}?${waiting.length ? ` ${questions(waiting.length)} in other sections ${waiting.length === 1 ? "waits" : "wait"} for an answer in it and will always be asked.` : ""}`,
        { confirmLabel: "Delete the section", destructive: true },
      ))
    )
      return;
    const next = edit.removeSection(sections, section.id);
    change(next, "Section deleted.");
    const near = next[Math.min(at, next.length - 1)];
    if (near) goTo(near.id);
  };
  const [up, down] = section ? [edit.moveSection(sections, section.id, -1), edit.moveSection(sections, section.id, 1)] : [null, null];
  const phone = <PhoneView title={title} sections={sections} at={at} onAt={(index) => goTo(sections[index]!.id)} questionId={openId} />;

  return (
    <div className="space-y-4 font-sans text-[14px] leading-5">
      <div className="sticky top-0 z-20 -mx-3 flex flex-wrap items-center gap-3 border-b-[0.5px] border-[#27272A] bg-shell px-3 py-3 sm:-mx-5 sm:px-5">
        <input aria-label="Name of the form" maxLength={120} value={title} onChange={(event) => setTitle(event.target.value)} className="min-w-0 flex-1 basis-full rounded-lg border-[0.5px] border-transparent bg-transparent px-2 py-1 text-[18px] font-[590] leading-6 text-[#FAFAFA] outline-none hover:border-[#3F3F46] focus:border-[#378ADD] sm:basis-[240px]" />
        <span role="status" className={cn("text-[13px]", dirty ? "text-[#FAC775]" : "text-[#A1A1AA]")}>{busy ? "Saving…" : dirty ? "Not saved yet" : "Saved"}</span>
        {problems.length ? (
          <button type="button" onClick={() => setFixing(problems)} className="rounded-lg border border-[#633806] bg-[#412402] px-3 py-1.5 text-[13px] text-[#FAC775] outline-none hover:bg-[#4d2c04] focus-visible:ring-1 focus-visible:ring-[#FAC775]">
            {things(problems.length)} missing
          </button>
        ) : null}
        <DashboardToolbarButton className="xl:hidden" onClick={() => setOnPhone(true)}>See it on the phone</DashboardToolbarButton>
        <DashboardToolbarButton disabled={busy} onClick={() => void close()}>Close</DashboardToolbarButton>
        {live ? null : <DashboardToolbarButton disabled={!dirty || busy} onClick={() => void saveDraft()}>Save</DashboardToolbarButton>}
        {isAdmin ? (
          <DashboardToolbarButton variant="primary" disabled={busy} onClick={() => (live && !dirty ? toastInfo("Nothing changed yet, so there is nothing to publish.") : void publish())}>
            {live ? "Publish the changes" : "Publish"}
          </DashboardToolbarButton>
        ) : null}
      </div>
      <p className="max-w-3xl text-[#A1A1AA]">
        {live ? `This form is on the phones, so your changes become ${versionName(form.nextVersion ?? "").toLowerCase()} and technicians get it at once. Forms already filed stay on the version they were filled in on.` : "Technicians see nothing of this until the form is published."}
      </p>

      <div className="grid items-start gap-5 lg:grid-cols-[230px_minmax(0,1fr)] xl:grid-cols-[230px_minmax(0,1fr)_340px]">
        <nav aria-label="Sections" className="lg:sticky lg:top-[76px]">
          <div className="flex items-center gap-2 lg:hidden">
            <DashboardSelect className={select} aria-label="Section" value={section?.id ?? ""} onChange={(event) => goTo(event.target.value)}>
              {sections.map((one, index) => <option key={one.id} value={one.id}>{`${index + 1}. ${formText(one.title) || "No name yet"} (${sectionFacts(one, all).count})`}</option>)}
            </DashboardSelect>
            <DashboardToolbarButton onClick={addSection}>Add a section</DashboardToolbarButton>
          </div>
          <ul className="hidden max-h-[calc(100vh-220px)] space-y-0.5 overflow-y-auto lg:block">
            {sections.map((one, index) => {
              const facts = sectionFacts(one, all);
              const on = index === at;
              return (
                <li key={one.id}>
                  <button type="button" aria-current={on || undefined} onClick={() => goTo(one.id)} className={cn("w-full rounded-lg px-3 py-2 text-left outline-none focus-visible:ring-1 focus-visible:ring-[#378ADD]", on ? "bg-[#27272A] text-[#FAFAFA]" : "text-[#D4D4D8] hover:bg-[#18181B]")}>
                    <span className="flex items-start justify-between gap-2">
                      <span className="min-w-0 break-words">{formText(one.title) || <span className="text-[#FAC775]">No name yet</span>}</span>
                      <span className="flex shrink-0 items-center gap-1.5 tabular-nums text-[#A1A1AA]"><Mark n={missing.section(one.id)} /> {facts.count}{facts.lines ? ` × ${facts.lines}` : ""}</span>
                    </span>
                    {facts.when ? <span className="block text-[12px] leading-4 text-[#A1A1AA]">{facts.when}</span> : null}
                  </button>
                </li>
              );
            })}
          </ul>
          <button type="button" onClick={addSection} className="action-link mt-2 hidden px-3 text-[14px] lg:block">+ Add a section</button>
        </nav>

        <div className="min-w-0 space-y-3">
          {section ? (
            <>
              <div className="flex flex-wrap items-center gap-2">
                <input
                  id={spot(section.id, "title")}
                  aria-label="Name of the section"
                  placeholder="Name of the section"
                  value={section.title}
                  onChange={(event) => change(sections.map((one) => (one.id === section.id ? { ...one, title: event.target.value } : one)))}
                  className={cn(input, "flex-1 basis-[200px] text-[16px] font-[590]")}
                />
                <IconButton icon={ArrowUp01Icon} label="Move the section up" disabled={!up} onClick={() => up && change(up)} />
                <IconButton icon={ArrowDown01Icon} label="Move the section down" disabled={!down} onClick={() => down && change(down)} />
                <IconButton icon={Delete02Icon} label="Delete the section" onClick={() => void deleteSection()} />
              </div>
              {sectionFacts(section, all).when ? <p className="text-[13px] text-[#A1A1AA]">{sectionFacts(section, all).when}. A question you add here waits for the same answer.</p> : null}
              <ul className="space-y-2">
                {edit.shownFields(section).map((field) => (
                  <li key={field.id}>
                    {field.id === openId ? (
                      <QuestionEditor field={field} sections={sections} change={change} onOpen={open} />
                    ) : (
                      <ClosedQuestion field={field} all={all} missing={missing.question(field.id)} onOpen={() => open(field.id, "text")} />
                    )}
                  </li>
                ))}
              </ul>
              <AddQuestion
                open={adding === section.id}
                setOpen={(on) => setAdding(on ? section.id : null)}
                onAdd={(kind) => {
                  const key = newKey();
                  change(edit.addQuestion(sections, section.id, kind, key));
                  open(key, "text");
                }}
              />
              {sections[at + 1] ? (
                <button type="button" className="action-link" onClick={() => goTo(sections[at + 1]!.id)}>
                  Next section: {formText(sections[at + 1]!.title) || "no name yet"}
                </button>
              ) : null}
            </>
          ) : (
            <div className="rounded-xl border border-dashed border-[#3F3F46] p-6 text-center text-[#A1A1AA]">
              <p className="mb-3">This form has no sections.</p>
              <DashboardToolbarButton onClick={addSection}>Add a section</DashboardToolbarButton>
            </div>
          )}
          <div role="status" className="sticky bottom-3 z-10">
            {undo ? (
              <p className="mx-auto flex w-fit items-center gap-3 rounded-xl border border-[#3F3F46] bg-[#27272A] px-4 py-2 text-[#FAFAFA] shadow-lg">
                {undo.said}
                <button type="button" className="action-link" onClick={() => { setSections(undo.sections); setUndo(null); }}>Undo</button>
              </p>
            ) : null}
          </div>
        </div>

        <aside aria-label="On the phone" className="hidden xl:sticky xl:top-[76px] xl:block">{phone}</aside>
      </div>

      <DashboardModal open={onPhone} onClose={() => setOnPhone(false)} title="On the phone">{onPhone ? <div data-readable>{phone}</div> : null}</DashboardModal>
      <MissingDialog problems={fixing} sections={sections} onFix={fix} onClose={() => setFixing(null)} />
      {dialog}
    </div>
  );
}

/** What publishing a form that is not on the phones does. */
export function publishWords(form: SafetyFormDetail, title = form.title) {
  const again = form.status === "ARCHIVED" && form.published;
  const who = form.managersOnly ? "admins and supervisors can open it and send it in, and technicians whose job requires it" : "every technician can open it and send it in, and it can be required on jobs";
  return `Put “${formText(title)}” ${again ? "back " : ""}on the phones${form.nextVersion ? ` as ${versionName(form.nextVersion).toLowerCase()}` : ""}? From then on ${who}.`;
}
