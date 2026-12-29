"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { DashboardSelect, cn } from "@dark-horse-safety/ui";
import { hrApi } from "@/lib/hr-api";
import { settingsApi, type FormSection } from "@/lib/settings-api";
import { toastApiError, toastError, toastSuccess } from "@/lib/toast";
import { useSetHeaderPageTitle } from "@/features/app-shell/header-actions-context";
import { AdminOnlyNote, LockedFields, useIsAdmin } from "./settings-frame";

type Condition = { fieldId: string; operator: string; value: string };
type FieldSettings = {
  required: boolean;
  hidden: boolean;
  readOnly: boolean;
  style: string;
  format: string;
  defaultValue: string;
  systemDefault: string;
  choices: string[];
  mirrorField: string;
  referenceImage: string;
  display: string;
  mapZoom: string;
  allowDrawing: string;
  imageSource: string;
  titlePhoto: boolean;
  photoSize: string;
  allowUnsecured: boolean;
  signatureSize: string;
  maxLength: string;
  fieldMask: string;
  showOnPdf: string;
  showOnWeb: string;
  pageBreak: boolean;
  formVisible: boolean;
  forceVisible: boolean;
  emailSubject: boolean;
  emailBody: boolean;
  pdfFileName: boolean;
  submissionName: boolean;
  exportLabel: string;
  receiptLabel: string;
  accuracy: string;
  timeoutMs: string;
  forceAccuracy: boolean;
  referenceSource: string;
  referenceColumn: string;
  referenceScreen: string;
  referenceField: string;
  conditions: Condition[];
};
type ScreenSettings = {
  style: string;
  showFieldsOnPdf: string;
  showFieldsOnWeb: string;
  showScreenName: boolean;
  pageBreakAfter: boolean;
  conditions: Condition[];
};
type BuilderField = { id: string; label: string; kind: string; placeholder: string; settings: FieldSettings };
type BuilderSection = { id: string; title: string; required: boolean; screen: ScreenSettings; fields: BuilderField[] };
type Selection = { sectionId: string; fieldId: string | null };
type Tab = "LIBRARY" | "FIELD" | "SCREEN";

const VISIBILITY = ["ALWAYS", "NEVER", "WHEN FILLED"];
const OPERATORS = ["IS", "IS NOT", "CONTAINS"];
const LIBRARY: Array<{ title: string; items: string[] }> = [
  { title: "Text & number", items: ["TEXT", "NUMBER", "STATIC TEXT", "CALCULATOR", "RATING"] },
  { title: "Choices", items: ["DROPDOWNS", "SINGLE CHOICE", "MULTIPLE CHOICES"] },
  { title: "Multimedia", items: ["PHOTO", "SIGNATURE", "DRAWING", "STATIC IMAGE"] },
  { title: "Time, date, location", items: ["DATE", "TIME", "GPS"] },
  { title: "Other", items: ["CHECKBOX", "LINK", "MIRROR", "BARCODE"] },
];

function fieldDefaults(kind: string): FieldSettings {
  const choice = kind === "SINGLE CHOICE" || kind === "MULTIPLE CHOICES" || kind === "DROPDOWNS" || kind === "CHOICE";
  return {
    required: false,
    hidden: false,
    readOnly: false,
    style: kind === "TEXT" ? "SINGLE-LINE" : kind === "PHOTO" || kind === "DRAWING" || kind === "GPS" ? "SMALL MAP" : choice ? "RADIO" : "DEFAULT",
    format: "NONE",
    defaultValue: "",
    systemDefault: "NONE",
    choices: choice ? ["OPTION 1", "OPTION 2"] : [],
    mirrorField: "",
    referenceImage: "",
    display: "SMALL MAP",
    mapZoom: "CLOSE",
    allowDrawing: "SINGLE",
    imageSource: "100",
    titlePhoto: false,
    photoSize: "ALWAYS",
    allowUnsecured: false,
    signatureSize: "SMALL",
    maxLength: "",
    fieldMask: "",
    showOnPdf: "ALWAYS",
    showOnWeb: "ALWAYS",
    pageBreak: false,
    formVisible: false,
    forceVisible: false,
    emailSubject: false,
    emailBody: false,
    pdfFileName: false,
    submissionName: false,
    exportLabel: "",
    receiptLabel: "",
    accuracy: "100",
    timeoutMs: "10000",
    forceAccuracy: false,
    referenceSource: "",
    referenceColumn: "",
    referenceScreen: "",
    referenceField: "",
    conditions: [],
  };
}

function screenDefaults(): ScreenSettings {
  return { style: "LABELS ABOVE", showFieldsOnPdf: "ALWAYS", showFieldsOnWeb: "ALWAYS", showScreenName: false, pageBreakAfter: false, conditions: [] };
}

function readJson<T extends object>(raw: string | undefined, fallback: T): T {
  if (!raw) return fallback;
  try {
    const parsed = JSON.parse(raw) as Partial<T>;
    return { ...fallback, ...parsed };
  } catch {
    return fallback;
  }
}

function toBuilder(section: FormSection): BuilderSection {
  return {
    id: section.id,
    title: section.title,
    required: section.required,
    screen: readJson(section.config, screenDefaults()),
    fields: section.fields.map((field) => ({
      id: field.id,
      label: field.label,
      kind: field.kind === "DROPDOWN" ? "DROPDOWNS" : field.kind === "CHOICE" ? "SINGLE CHOICE" : field.kind,
      placeholder: field.placeholder,
      settings: readJson(field.config, fieldDefaults(field.kind)),
    })),
  };
}

function toPayload(sections: BuilderSection[]): FormSection[] {
  return sections.map((section) => ({
    id: section.id,
    title: section.title,
    required: section.required,
    config: JSON.stringify(section.screen),
    fields: section.fields.map((field) => ({
      id: field.id,
      label: field.label,
      kind: field.kind,
      placeholder: field.placeholder,
      config: JSON.stringify(field.settings),
    })),
  }));
}

function newField(kind: string): BuilderField {
  return { id: `fld-${Date.now().toString(36)}`, label: `NEW ${kind}`, kind, placeholder: "", settings: fieldDefaults(kind) };
}

function panelFor(kind: string) {
  if (["SINGLE CHOICE", "MULTIPLE CHOICES", "DROPDOWNS", "CHOICE"].includes(kind)) return "choice";
  if (["TEXT", "NUMBER", "STATIC TEXT"].includes(kind)) return "text";
  if (kind === "MIRROR") return "mirror";
  if (kind === "PHOTO" || kind === "DRAWING") return "photo";
  if (kind === "SIGNATURE") return "signature";
  if (kind === "STATIC IMAGE") return "image";
  if (kind === "GPS") return "gps";
  return "standard";
}

export function FormBuilderPage() {
  const isAdmin = useIsAdmin();
  const router = useRouter();
  useSetHeaderPageTitle("FORMS");
  const [title, setTitle] = React.useState("FORM");
  const [sections, setSections] = React.useState<BuilderSection[]>([]);
  const [ready, setReady] = React.useState(false);
  const [tab, setTab] = React.useState<Tab>("LIBRARY");
  const [selection, setSelection] = React.useState<Selection | null>(null);
  const [employees, setEmployees] = React.useState<string[]>([]);

  React.useEffect(() => {
    void settingsApi.formDraft().then((res) => {
      if (res.data) {
        setTitle(res.data.title);
        setSections(res.data.sections.map(toBuilder));
      }
      setReady(true);
    }).catch(toastApiError);
    void hrApi.listEmployees({ page: 1, pageSize: 40 }).then((res) => {
      setEmployees(res.data.items.map((row) => row.name).filter(Boolean));
    }).catch(() => setEmployees([]));
  }, []);

  const selectedSection = sections.find((section) => section.id === selection?.sectionId) ?? null;
  const selectedField = selectedSection?.fields.find((field) => field.id === selection?.fieldId) ?? null;

  function patchSection(id: string, patch: Partial<BuilderSection>) {
    setSections((current) => current.map((section) => section.id === id ? { ...section, ...patch } : section));
  }
  function patchScreen(id: string, patch: Partial<ScreenSettings>) {
    setSections((current) => current.map((section) => section.id === id ? { ...section, screen: { ...section.screen, ...patch } } : section));
  }
  function patchField(sectionId: string, fieldId: string, patch: Partial<BuilderField>) {
    setSections((current) => current.map((section) => section.id === sectionId
      ? { ...section, fields: section.fields.map((field) => field.id === fieldId ? { ...field, ...patch } : field) }
      : section));
  }
  function patchSettings(sectionId: string, fieldId: string, patch: Partial<FieldSettings>) {
    setSections((current) => current.map((section) => section.id === sectionId
      ? { ...section, fields: section.fields.map((field) => field.id === fieldId ? { ...field, settings: { ...field.settings, ...patch } } : field) }
      : section));
  }

  function addField(kind: string) {
    const field = newField(kind);
    if (!sections.length) {
      const section: BuilderSection = { id: `sec-${Date.now().toString(36)}`, title: "NAME", required: true, screen: screenDefaults(), fields: [field] };
      setSections([section]);
      setSelection({ sectionId: section.id, fieldId: field.id });
    } else {
      const target = sections.find((section) => section.id === selection?.sectionId) ?? sections[sections.length - 1];
      setSections(sections.map((section) => section.id === target.id ? { ...section, fields: [...section.fields, field] } : section));
      setSelection({ sectionId: target.id, fieldId: field.id });
    }
    setTab("FIELD");
  }

  async function generate() {
    if (!title.trim() || sections.some((section) => !section.title.trim())) {
      toastError("Title is required on the form and each screen");
      return;
    }
    try {
      const saved = await settingsApi.saveFormDraft({ title, sections: toPayload(sections) });
      toastSuccess(saved.data.mobileCode ? `Form generated · ${saved.data.mobileCode}` : "Form generated");
      router.push("/settings/forms");
    } catch (error) {
      toastApiError(error);
    }
  }

  if (!ready) return <p className="p-6 font-sans text-[13px] uppercase text-[#71717B]">Loading form...</p>;

  return (
    <div className="flex min-h-[calc(100dvh-88px)] items-start">
      <div className="min-w-0 flex-1 space-y-4 p-4">
        <div className="flex items-center justify-between">
          <button type="button" onClick={() => router.push("/settings/forms")} className="rounded-[8px] bg-[#27272A] px-3 py-1.5 font-sans text-[12px] uppercase text-[#E4E4E7]">← Cancel</button>
          {isAdmin ? <button type="button" onClick={() => void generate()} className="rounded-[8px] bg-white px-4 py-1.5 font-sans text-[12px] font-[590] uppercase text-black">Generate</button> : null}
        </div>
        <AdminOnlyNote />

        <LockedFields locked={!isAdmin} className="space-y-4">
        <section className="rounded-lg border-[0.5px] border-[#27272A] bg-[#1A1A1C] p-4">
          <div className="flex items-start gap-3">
            <LockIcon />
            <div className="min-w-0 flex-1">
              <p className="font-sans text-[12px] uppercase text-[#8E8E93]">Title</p>
              <input value={title} onChange={(event) => setTitle(event.target.value.toUpperCase())} className="mt-1 w-full bg-transparent font-sans text-[18px] font-[590] uppercase text-[#E4E4E7] outline-none" />
            </div>
          </div>
        </section>

        {sections.map((section) => (
          <ScreenCard
            key={section.id}
            section={section}
            employees={employees}
            selected={selection?.sectionId === section.id ? selection.fieldId : undefined}
            onSelectSection={() => { setSelection({ sectionId: section.id, fieldId: null }); setTab("SCREEN"); }}
            onSelectField={(fieldId) => { setSelection({ sectionId: section.id, fieldId }); setTab("FIELD"); }}
            onTitle={(value) => patchSection(section.id, { title: value.toUpperCase() })}
            onRequired={() => patchSection(section.id, { required: !section.required })}
            onRemoveField={(fieldId) => patchSection(section.id, { fields: section.fields.filter((field) => field.id !== fieldId) })}
            onRemoveChoice={(fieldId, choice) => {
              const field = section.fields.find((item) => item.id === fieldId);
              if (!field) return;
              patchSettings(section.id, fieldId, { choices: field.settings.choices.filter((item) => item !== choice) });
            }}
            onAdd={() => {
              const field = newField("TEXT");
              patchSection(section.id, { fields: [...section.fields, field] });
              setSelection({ sectionId: section.id, fieldId: field.id });
              setTab("FIELD");
            }}
          />
        ))}

        <button
          type="button"
          onClick={() => {
            const section = { id: `sec-${Date.now().toString(36)}`, title: "NAME", required: true, screen: screenDefaults(), fields: [] };
            setSections((current) => [...current, section]);
            setSelection({ sectionId: section.id, fieldId: null });
            setTab("SCREEN");
          }}
          className="mx-auto block rounded-[8px] border-[0.5px] border-[#27272A] px-4 py-2 font-sans text-[12px] uppercase text-[#E4E4E7]"
        >
          + Add another section
        </button>
        </LockedFields>
      </div>

      {isAdmin ? <aside className="sticky top-0 flex h-[calc(100dvh-88px)] w-[300px] shrink-0 flex-col overflow-y-auto border-l-[0.5px] border-[#27272A] bg-[#121214]">
        <div className="flex gap-1 border-b-[0.5px] border-[#27272A] px-2 py-2">
          {(["LIBRARY", "FIELD", "SCREEN"] as const).map((item) => (
            <button key={item} type="button" onClick={() => setTab(item)} className={cn("min-w-0 flex-1 truncate rounded-[8px] px-1.5 py-1 font-sans text-[12px] uppercase", tab === item ? "bg-white text-black" : "text-[#E4E4E7]")}>
              {item === "LIBRARY" ? "Field library" : item === "FIELD" ? "Field setting" : "Screen setting"}
            </button>
          ))}
        </div>
        {tab === "LIBRARY" ? <Library onAdd={addField} /> : null}
        {tab === "FIELD" ? selectedSection && selectedField
          ? <FieldSetting field={selectedField} fields={sections.flatMap((section) => section.fields)} onLabel={(label) => patchField(selectedSection.id, selectedField.id, { label })} onKind={(kind) => patchField(selectedSection.id, selectedField.id, { kind, settings: { ...fieldDefaults(kind), ...selectedField.settings, style: fieldDefaults(kind).style, choices: fieldDefaults(kind).choices } })} onSettings={(patch) => patchSettings(selectedSection.id, selectedField.id, patch)} />
          : <Empty note="Select a field on the form" /> : null}
        {tab === "SCREEN" ? selectedSection
          ? <ScreenSetting section={selectedSection} fields={sections.flatMap((section) => section.fields)} onTitle={(value) => patchSection(selectedSection.id, { title: value })} onScreen={(patch) => patchScreen(selectedSection.id, patch)} />
          : <Empty note="Select a screen on the form" /> : null}
      </aside> : null}
    </div>
  );
}

function ScreenCard({ section, employees, selected, onSelectSection, onSelectField, onTitle, onRequired, onRemoveField, onRemoveChoice, onAdd }: {
  section: BuilderSection;
  employees: string[];
  selected: string | null | undefined;
  onSelectSection: () => void;
  onSelectField: (fieldId: string) => void;
  onTitle: (value: string) => void;
  onRequired: () => void;
  onRemoveField: (fieldId: string) => void;
  onRemoveChoice: (fieldId: string, choice: string) => void;
  onAdd: () => void;
}) {
  return (
    <section className="rounded-lg border-[0.5px] border-[#27272A] bg-[#1A1A1C] p-4">
      <div className="mb-3 flex items-start gap-3">
        <Grip />
        <button type="button" onClick={onSelectSection} className="min-w-0 flex-1 text-left">
          <p className="font-sans text-[12px] uppercase text-[#8E8E93]">Title</p>
          <input value={section.title} onChange={(event) => onTitle(event.target.value)} onClick={(event) => event.stopPropagation()} className="mt-0.5 w-full bg-transparent font-sans text-[13px] font-[590] uppercase text-[#E4E4E7] outline-none" />
        </button>
        <div className="flex items-center gap-2">
          <span className="font-sans text-[12px] uppercase text-[#8E8E93]">Required</span>
          <Toggle on={section.required} onClick={onRequired} />
        </div>
      </div>
      <div className="space-y-3 pl-6">
        {section.fields.map((field) => (
          <div key={field.id} className={cn("rounded-lg p-1", selected === field.id && "ring-1 ring-white/40")}>
            <div className="mb-1 flex items-center justify-between gap-2">
              <button type="button" onClick={() => onSelectField(field.id)} className="font-sans text-[12px] uppercase text-[#E4E4E7]">{field.label}</button>
              <button type="button" onClick={() => onRemoveField(field.id)} className="text-[#8E8E93]" aria-label="Remove field"><Trash /></button>
            </div>
            <FieldPreview field={field} employees={employees} onRemoveChoice={(choice) => onRemoveChoice(field.id, choice)} />
          </div>
        ))}
      </div>
      <button type="button" onClick={onAdd} className="mt-3 w-full font-sans text-[12px] uppercase text-[#E4E4E7]">+ Add another field</button>
    </section>
  );
}

function FieldPreview({ field, employees, onRemoveChoice }: { field: BuilderField; employees: string[]; onRemoveChoice: (choice: string) => void }) {
  const box = "h-9 w-full rounded-md border-[0.5px] border-[#27272A] bg-[#27272A] px-3 font-sans text-[12px] uppercase text-[#8E8E93]";
  const employeeList = field.settings.referenceSource === "EMPLOYEES" || field.label.includes("EMPLOYEE");
  if (field.kind === "SINGLE CHOICE" || field.kind === "MULTIPLE CHOICES" || field.kind === "CHOICE") {
    return (
      <div className="space-y-1">
        {field.settings.choices.map((choice) => (
          <div key={choice} className="flex items-center justify-between gap-2 font-sans text-[13px] uppercase text-[#E4E4E7]">
            <span className="flex items-center gap-2"><span className="inline-block h-3.5 w-3.5 rounded-full border-[0.5px] border-white/40" />{choice}</span>
            <button type="button" onClick={() => onRemoveChoice(choice)} className="text-[#8E8E93]">–</button>
          </div>
        ))}
      </div>
    );
  }
  if (field.kind === "DROPDOWNS" || field.kind === "DROPDOWN") {
    const options = employeeList && employees.length ? employees : field.settings.choices;
    return (
      <DashboardSelect aria-label={field.label} className={box} defaultValue="">
        <option value="">{field.placeholder || field.label}</option>
        {options.map((option) => <option key={option}>{option}</option>)}
      </DashboardSelect>
    );
  }
  if (field.kind === "RATING") {
    return <p className="font-sans text-[16px] tracking-[0.2em] text-[#E4E4E7]">☆ ☆ ☆ ☆ ☆</p>;
  }
  if (field.kind === "SIGNATURE") {
    return (
      <div className="rounded-lg border-[0.5px] border-[#27272A] bg-black p-3">
        <div className="flex items-center justify-between text-[12px] uppercase text-[#E4E4E7]"><span>✎</span><span>Clear</span></div>
        <div className="h-14" />
        <div className="flex items-center justify-between">
          <span className="rounded-md border-[0.5px] border-[#27272A] px-2 py-1 text-[12px] uppercase text-[#E4E4E7]">↑ Upload image</span>
          <span className="rounded-md bg-[#27272A] px-2 py-1 text-[12px] uppercase text-[#E4E4E7]">Submit →</span>
        </div>
      </div>
    );
  }
  if (field.kind === "PHOTO" || field.kind === "DRAWING" || field.kind === "STATIC IMAGE") {
    return <div className={`${box} flex items-center justify-center`}>↑ Upload image</div>;
  }
  if (field.kind === "CHECKBOX") {
    return <span className="inline-block h-4 w-4 rounded border-[0.5px] border-white/30" />;
  }
  if (field.kind === "STATIC TEXT") {
    return <p className="font-sans text-[13px] uppercase text-[#E4E4E7]">{field.label}</p>;
  }
  return <input readOnly className={box} placeholder={field.placeholder || field.label} />;
}

function Library({ onAdd }: { onAdd: (kind: string) => void }) {
  return (
    <div className="space-y-4 p-3">
      {LIBRARY.map((group) => (
        <div key={group.title}>
          <p className="mb-2 font-sans text-[12px] uppercase tracking-[0.08em] text-[#8E8E93]">{group.title}</p>
          <div className="space-y-1.5">
            {group.items.map((item) => (
              <button key={item} type="button" onClick={() => onAdd(item)} className="flex w-full items-center gap-2 rounded-md bg-[#27272A] px-3 py-2 text-left font-sans text-[12px] uppercase text-[#E4E4E7] hover:bg-[#343438]">
                <FieldGlyph kind={item} /> {item}
              </button>
            ))}
          </div>
        </div>
      ))}
    </div>
  );
}

function FieldSetting({ field, fields, onLabel, onKind, onSettings }: {
  field: BuilderField;
  fields: BuilderField[];
  onLabel: (label: string) => void;
  onKind: (kind: string) => void;
  onSettings: (patch: Partial<FieldSettings>) => void;
}) {
  const panel = panelFor(field.kind);
  const [draftChoice, setDraftChoice] = React.useState("");
  return (
    <div>
      <Group title="Standard">
        <Row label="Label"><input className={railInput} value={field.label} onChange={(event) => onLabel(event.target.value.toUpperCase())} /></Row>
        <Row label="Type">
          <DashboardSelect className={railInput} value={field.kind} onChange={(event) => onKind(event.target.value)}>
            {LIBRARY.flatMap((group) => group.items).map((kind) => <option key={kind}>{kind}</option>)}
          </DashboardSelect>
        </Row>
        {panel === "choice" ? <Row label="Style"><Select value={field.settings.style} options={["RADIO", "BUTTONS"]} onChange={(style) => onSettings({ style })} /></Row> : null}
        {panel === "text" ? (
          <>
            <Row label="Style"><Segment value={field.settings.style} options={["SINGLE-LINE", "MULTI-LINE"]} onChange={(style) => onSettings({ style })} /></Row>
            <Row label="Format"><Select value={field.settings.format} options={["NONE", "NUMBER", "PHONE", "EMAIL", "CURRENCY"]} onChange={(format) => onSettings({ format })} /></Row>
            <Row label="Default value"><input className={railInput} value={field.settings.defaultValue} onChange={(event) => onSettings({ defaultValue: event.target.value.toUpperCase() })} /></Row>
            <Row label="System default"><Select value={field.settings.systemDefault} options={["NONE", "CURRENT USER", "CURRENT DATE", "WORK ORDER"]} onChange={(systemDefault) => onSettings({ systemDefault })} /></Row>
          </>
        ) : null}
        {panel === "mirror" ? <Row label="Mirror field"><Select value={field.settings.mirrorField || "SELECT"} options={["SELECT", ...fields.filter((item) => item.id !== field.id).map((item) => item.label)]} onChange={(mirrorField) => onSettings({ mirrorField: mirrorField === "SELECT" ? "" : mirrorField })} /></Row> : null}
        {panel === "photo" ? <Row label="Style"><Select value={field.settings.style} options={["SMALL MAP", "LARGE", "ORIGINAL"]} onChange={(style) => onSettings({ style })} /></Row> : null}
        {panel === "image" ? <Row label="Reference image"><Select value={field.settings.referenceImage || "SELECT"} options={["SELECT", "COMPANY LOGO", "SITE MAP"]} onChange={(referenceImage) => onSettings({ referenceImage: referenceImage === "SELECT" ? "" : referenceImage })} /></Row> : null}
        {panel === "gps" ? (
          <>
            <Row label="Display"><Select value={field.settings.display} options={["SMALL MAP", "LARGE MAP", "COORDINATES"]} onChange={(display) => onSettings({ display })} /></Row>
            <Row label="Map zoom"><Select value={field.settings.mapZoom} options={["CLOSE", "MEDIUM", "FAR"]} onChange={(mapZoom) => onSettings({ mapZoom })} /></Row>
          </>
        ) : null}
        {panel !== "mirror" && panel !== "image" ? <Row label="Required"><Toggle on={field.settings.required} onClick={() => onSettings({ required: !field.settings.required })} /></Row> : null}
        {panel === "text" ? <Row label="Read only"><Toggle on={field.settings.readOnly} onClick={() => onSettings({ readOnly: !field.settings.readOnly })} /></Row> : null}
        {panel === "photo" ? (
          <>
            <Row label="Allow drawing"><Segment value={field.settings.allowDrawing} options={["SINGLE", "MULTIPLE"]} onChange={(allowDrawing) => onSettings({ allowDrawing })} /></Row>
            <Row label="Hidden"><Toggle on={field.settings.hidden} onClick={() => onSettings({ hidden: !field.settings.hidden })} /></Row>
          </>
        ) : null}
        {panel === "gps" || panel === "standard" ? <Row label="Hidden"><Toggle on={field.settings.hidden} onClick={() => onSettings({ hidden: !field.settings.hidden })} /></Row> : null}
      </Group>

      {panel === "choice" ? (
        <Group title="Choices">
          <Row label="Submission label">
            <input
              className={railInput}
              placeholder="TYPE YOUR CHOICE HERE AND PRESS ENTER"
              value={draftChoice}
              onChange={(event) => setDraftChoice(event.target.value.toUpperCase())}
              onKeyDown={(event) => {
                if (event.key !== "Enter" || !draftChoice.trim()) return;
                event.preventDefault();
                onSettings({ choices: [...field.settings.choices, draftChoice.trim()] });
                setDraftChoice("");
              }}
            />
          </Row>
          <Row label="Default value"><Select value={field.settings.defaultValue || "BLANK"} options={["BLANK", ...field.settings.choices]} onChange={(defaultValue) => onSettings({ defaultValue: defaultValue === "BLANK" ? "" : defaultValue })} /></Row>
        </Group>
      ) : null}

      {panel === "text" ? (
        <Group title="Reference data">
          <Row label="Source"><Select value={field.settings.referenceSource || "SELECT"} options={["SELECT", "EMPLOYEES", "WORK ORDERS", "CUSTOMERS"]} onChange={(referenceSource) => onSettings({ referenceSource: referenceSource === "SELECT" ? "" : referenceSource })} /></Row>
          <Row label="Column"><Select value={field.settings.referenceColumn || "SELECT"} options={["SELECT", "NAME", "CODE", "TRUCK"]} onChange={(referenceColumn) => onSettings({ referenceColumn: referenceColumn === "SELECT" ? "" : referenceColumn })} /></Row>
          <Row label="Screen"><Select value={field.settings.referenceScreen || "SELECT"} options={["SELECT", ...new Set(fields.map((item) => item.label))]} onChange={(referenceScreen) => onSettings({ referenceScreen: referenceScreen === "SELECT" ? "" : referenceScreen })} /></Row>
          <Row label="Field"><Select value={field.settings.referenceField || "SELECT"} options={["SELECT", ...fields.map((item) => item.label)]} onChange={(referenceField) => onSettings({ referenceField: referenceField === "SELECT" ? "" : referenceField })} /></Row>
        </Group>
      ) : null}

      <ConditionGroup label={`Show ${field.label} when`} conditions={field.settings.conditions} fields={fields} onChange={(conditions) => onSettings({ conditions })} />

      {panel === "text" ? (
        <Group title="Advanced">
          <Row label="Max character length"><input className={railInput} value={field.settings.maxLength} onChange={(event) => onSettings({ maxLength: event.target.value })} /></Row>
          <Row label="Field mask"><input className={railInput} value={field.settings.fieldMask} onChange={(event) => onSettings({ fieldMask: event.target.value.toUpperCase() })} /></Row>
          <Visibility settings={field.settings} onSettings={onSettings} />
          <Row label="Page break after"><Toggle on={field.settings.pageBreak} onClick={() => onSettings({ pageBreak: !field.settings.pageBreak })} /></Row>
          <Row label="Form visible"><Toggle on={field.settings.formVisible} onClick={() => onSettings({ formVisible: !field.settings.formVisible })} /></Row>
          <Row label="Place value in email subject"><Toggle on={field.settings.emailSubject} onClick={() => onSettings({ emailSubject: !field.settings.emailSubject })} /></Row>
          <Row label="Place value in email body"><Toggle on={field.settings.emailBody} onClick={() => onSettings({ emailBody: !field.settings.emailBody })} /></Row>
          <Row label="Place value in PDF file name"><Toggle on={field.settings.pdfFileName} onClick={() => onSettings({ pdfFileName: !field.settings.pdfFileName })} /></Row>
          <Row label="Place value in submission name"><Toggle on={field.settings.submissionName} onClick={() => onSettings({ submissionName: !field.settings.submissionName })} /></Row>
          <Labels settings={field.settings} onSettings={onSettings} />
        </Group>
      ) : null}
      {panel === "mirror" ? (
        <Group title="Advance">
          <Visibility settings={field.settings} onSettings={onSettings} />
          <Row label="Force visible"><Toggle on={field.settings.forceVisible} onClick={() => onSettings({ forceVisible: !field.settings.forceVisible })} /></Row>
          <Row label="Page break after"><Toggle on={field.settings.pageBreak} onClick={() => onSettings({ pageBreak: !field.settings.pageBreak })} /></Row>
          <Row label="Place value in email subject"><Toggle on={field.settings.emailSubject} onClick={() => onSettings({ emailSubject: !field.settings.emailSubject })} /></Row>
          <Row label="Place value in email body"><Toggle on={field.settings.emailBody} onClick={() => onSettings({ emailBody: !field.settings.emailBody })} /></Row>
          <Row label="Place value in PDF file name"><Toggle on={field.settings.pdfFileName} onClick={() => onSettings({ pdfFileName: !field.settings.pdfFileName })} /></Row>
          <Row label="Place value in submission name"><Toggle on={field.settings.submissionName} onClick={() => onSettings({ submissionName: !field.settings.submissionName })} /></Row>
        </Group>
      ) : null}
      {panel === "photo" ? (
        <Group title="Advance">
          <Row label="Image source"><Select value={field.settings.imageSource} options={["100", "CAMERA", "LIBRARY"]} onChange={(imageSource) => onSettings({ imageSource })} /></Row>
          <Row label="Title photo"><Toggle on={field.settings.titlePhoto} onClick={() => onSettings({ titlePhoto: !field.settings.titlePhoto })} /></Row>
          <Row label="Photo size"><Select value={field.settings.photoSize} options={["ALWAYS", "SMALL", "MEDIUM", "LARGE"]} onChange={(photoSize) => onSettings({ photoSize })} /></Row>
          <Row label="Allow unsecured access"><Toggle on={field.settings.allowUnsecured} onClick={() => onSettings({ allowUnsecured: !field.settings.allowUnsecured })} /></Row>
          <Visibility settings={field.settings} onSettings={onSettings} />
          <Labels settings={field.settings} onSettings={onSettings} submission />
        </Group>
      ) : null}
      {panel === "signature" ? (
        <Group title="Advance">
          <Row label="Page break after"><Toggle on={field.settings.pageBreak} onClick={() => onSettings({ pageBreak: !field.settings.pageBreak })} /></Row>
          <Row label="Signature size"><Select value={field.settings.signatureSize} options={["SMALL", "MEDIUM", "LARGE"]} onChange={(signatureSize) => onSettings({ signatureSize })} /></Row>
          <Visibility settings={field.settings} onSettings={onSettings} />
          <Labels settings={field.settings} onSettings={onSettings} />
        </Group>
      ) : null}
      {panel === "gps" ? (
        <Group title="Advance">
          <Row label="Accuracy (m)"><input className={railInput} value={field.settings.accuracy} onChange={(event) => onSettings({ accuracy: event.target.value })} /></Row>
          <Row label="Timeout (ms)"><input className={railInput} value={field.settings.timeoutMs} onChange={(event) => onSettings({ timeoutMs: event.target.value })} /></Row>
          <Row label="Force accuracy"><Toggle on={field.settings.forceAccuracy} onClick={() => onSettings({ forceAccuracy: !field.settings.forceAccuracy })} /></Row>
          <Visibility settings={field.settings} onSettings={onSettings} />
          <Row label="Page break after"><Toggle on={field.settings.pageBreak} onClick={() => onSettings({ pageBreak: !field.settings.pageBreak })} /></Row>
          <Row label="Export label"><input className={railInput} value={field.settings.exportLabel} onChange={(event) => onSettings({ exportLabel: event.target.value.toUpperCase() })} /></Row>
        </Group>
      ) : null}
      {panel === "standard" ? (
        <Group title="Advance">
          <Visibility settings={field.settings} onSettings={onSettings} />
          <Row label="Export label"><input className={railInput} value={field.settings.exportLabel} onChange={(event) => onSettings({ exportLabel: event.target.value.toUpperCase() })} /></Row>
        </Group>
      ) : null}
    </div>
  );
}

function ScreenSetting({ section, fields, onTitle, onScreen }: {
  section: BuilderSection;
  fields: BuilderField[];
  onTitle: (value: string) => void;
  onScreen: (patch: Partial<ScreenSettings>) => void;
}) {
  return (
    <div>
      <Group title="Standard">
        <Row label="Label"><input className={railInput} value={section.title} onChange={(event) => onTitle(event.target.value.toUpperCase())} /></Row>
        <Row label="Style"><Select value={section.screen.style} options={["LABELS ABOVE", "LABELS LEFT"]} onChange={(style) => onScreen({ style })} /></Row>
        <Row label="Show all fields on PDF"><Select value={section.screen.showFieldsOnPdf} options={VISIBILITY} onChange={(showFieldsOnPdf) => onScreen({ showFieldsOnPdf })} /></Row>
        <Row label="Show all fields on web"><Select value={section.screen.showFieldsOnWeb} options={VISIBILITY} onChange={(showFieldsOnWeb) => onScreen({ showFieldsOnWeb })} /></Row>
        <Row label="Show screen name"><Toggle on={section.screen.showScreenName} onClick={() => onScreen({ showScreenName: !section.screen.showScreenName })} /></Row>
        <Row label="Page break after"><Toggle on={section.screen.pageBreakAfter} onClick={() => onScreen({ pageBreakAfter: !section.screen.pageBreakAfter })} /></Row>
      </Group>
      <ConditionGroup label="Show this screen when" conditions={section.screen.conditions} fields={fields} onChange={(conditions) => onScreen({ conditions })} />
    </div>
  );
}

function Visibility({ settings, onSettings }: { settings: FieldSettings; onSettings: (patch: Partial<FieldSettings>) => void }) {
  return (
    <>
      <Row label="Show this field on PDF"><Select value={settings.showOnPdf} options={VISIBILITY} onChange={(showOnPdf) => onSettings({ showOnPdf })} /></Row>
      <Row label="Show this field on web"><Select value={settings.showOnWeb} options={VISIBILITY} onChange={(showOnWeb) => onSettings({ showOnWeb })} /></Row>
    </>
  );
}

function Labels({ settings, onSettings, submission }: { settings: FieldSettings; onSettings: (patch: Partial<FieldSettings>) => void; submission?: boolean }) {
  return (
    <>
      <Row label="Export label"><input className={railInput} value={settings.exportLabel} onChange={(event) => onSettings({ exportLabel: event.target.value.toUpperCase() })} /></Row>
      <Row label="Receipt label"><input className={railInput} value={settings.receiptLabel} onChange={(event) => onSettings({ receiptLabel: event.target.value.toUpperCase() })} /></Row>
      {submission ? <Row label="Submission label"><input className={railInput} value={settings.defaultValue} onChange={(event) => onSettings({ defaultValue: event.target.value.toUpperCase() })} /></Row> : null}
    </>
  );
}

function ConditionGroup({ label, conditions, fields, onChange }: { label: string; conditions: Condition[]; fields: BuilderField[]; onChange: (conditions: Condition[]) => void }) {
  const names = fields.map((field) => field.label);
  return (
    <Group title="Condition">
      <p className="font-sans text-[12px] uppercase text-[#8E8E93]">{label}</p>
      {conditions.map((condition, index) => (
        <div key={`${condition.fieldId}-${index}`} className="flex items-center gap-1">
          <DashboardSelect aria-label="Field" className={railInput} value={condition.fieldId} onChange={(event) => onChange(conditions.map((item, itemIndex) => itemIndex === index ? { ...item, fieldId: event.target.value } : item))}>
            <option value="">Field</option>
            {names.map((name) => <option key={name}>{name}</option>)}
          </DashboardSelect>
          <DashboardSelect aria-label="Rule" className={railInput} value={condition.operator} onChange={(event) => onChange(conditions.map((item, itemIndex) => itemIndex === index ? { ...item, operator: event.target.value } : item))}>
            {OPERATORS.map((operator) => <option key={operator}>{operator}</option>)}
          </DashboardSelect>
          <input className={railInput} placeholder="Value" value={condition.value} onChange={(event) => onChange(conditions.map((item, itemIndex) => itemIndex === index ? { ...item, value: event.target.value.toUpperCase() } : item))} />
          <button type="button" onClick={() => onChange(conditions.filter((_, itemIndex) => itemIndex !== index))} className="text-[#8E8E93]" aria-label="Remove condition"><Trash /></button>
        </div>
      ))}
      <button type="button" onClick={() => onChange([...conditions, { fieldId: "", operator: "IS", value: "" }])} className="w-full rounded-md border-[0.5px] border-[#27272A] py-1.5 font-sans text-[12px] uppercase text-[#E4E4E7]">+ Add condition</button>
    </Group>
  );
}

function Group({ title, children }: { title: string; children: React.ReactNode }) {
  const [open, setOpen] = React.useState(true);
  return (
    <section className="border-b-[0.5px] border-[#27272A]">
      <button type="button" onClick={() => setOpen((value) => !value)} className="flex w-full items-center justify-between px-3 py-2 font-sans text-[12px] uppercase text-[#E4E4E7]">
        {title} <span className="text-[#8E8E93]">{open ? "⌃" : "⌄"}</span>
      </button>
      {open ? <div className="space-y-2 px-3 pb-3">{children}</div> : null}
    </section>
  );
}

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className="grid grid-cols-[92px_1fr] items-center gap-2">
      <span className="font-sans text-[12px] uppercase leading-tight text-[#8E8E93]">{label}</span>
      {children}
    </label>
  );
}

function Select({ value, options, onChange }: { value: string; options: string[]; onChange: (value: string) => void }) {
  return (
    <DashboardSelect className={railInput} value={options.includes(value) ? value : options[0]} onChange={(event) => onChange(event.target.value)}>
      {options.map((option) => <option key={option}>{option}</option>)}
    </DashboardSelect>
  );
}

function Segment({ value, options, onChange }: { value: string; options: string[]; onChange: (value: string) => void }) {
  return (
    <div className="flex overflow-hidden rounded-md bg-[#27272A]">
      {options.map((option) => (
        <button key={option} type="button" onClick={() => onChange(option)} className={cn("flex-1 px-1 py-1 font-sans text-[12px] uppercase", value === option ? "bg-white text-black" : "text-[#E4E4E7]")}>{option}</button>
      ))}
    </div>
  );
}

function Toggle({ on, onClick }: { on: boolean; onClick: () => void }) {
  return (
    <button type="button" onClick={onClick} className={cn("h-5 w-9 rounded-full", on ? "bg-white" : "bg-[#27272A]")} aria-pressed={on}>
      <span className={cn("block h-4 w-4 rounded-full bg-black", on ? "ml-4" : "ml-0.5")} />
    </button>
  );
}

function Empty({ note }: { note: string }) {
  return <p className="p-4 font-sans text-[12px] uppercase text-[#8E8E93]">{note}</p>;
}

const railInput = "h-8 w-full rounded-md border-[0.5px] border-[#27272A] bg-[#27272A] px-2 font-sans text-[12px] uppercase text-[#E4E4E7] outline-none";

function LockIcon() {
  return (
    <span className="mt-1 inline-flex h-7 w-7 items-center justify-center rounded-md bg-[#27272A] text-[#E4E4E7]">
      <svg viewBox="0 0 16 16" className="h-3.5 w-3.5" aria-hidden="true"><rect x="3" y="7" width="10" height="7" rx="1.5" fill="none" stroke="currentColor" strokeWidth="1.4" /><path d="M5 7V5a3 3 0 0 1 6 0v2" fill="none" stroke="currentColor" strokeWidth="1.4" /></svg>
    </span>
  );
}
function Grip() {
  return <span className="mt-2 grid grid-cols-2 gap-0.5 text-[#71717B]" aria-hidden="true">{Array.from({ length: 6 }, (_, index) => <span key={index} className="h-1 w-1 rounded-full bg-current" />)}</span>;
}
function Trash() {
  return <svg viewBox="0 0 16 16" className="h-3.5 w-3.5" aria-hidden="true"><path d="M3 4h10M6 4V3h4v1M5 4l.5 9h5L11 4" fill="none" stroke="currentColor" strokeWidth="1.3" /></svg>;
}
function FieldGlyph({ kind }: { kind: string }) {
  const mark = kind === "TEXT" ? "T" : kind === "NUMBER" ? "#" : kind === "RATING" ? "★" : kind === "PHOTO" ? "▣" : kind === "SIGNATURE" ? "✎" : kind === "GPS" ? "⌖" : kind === "DATE" ? "▦" : kind === "CHECKBOX" ? "☑" : "•";
  return <span className="inline-flex h-4 w-4 items-center justify-center text-[12px] text-[#E4E4E7]">{mark}</span>;
}
