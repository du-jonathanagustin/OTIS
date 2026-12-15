import { builderFields, type BuilderDraft, type BuilderFields } from "../contracts.generated";
import type { MessageRecord } from "../gen/app/v1/models_pb";
import { acknowledgementDefaults, referenceDtg } from "./acknowledgement-format";

type Name = keyof BuilderFields;
type Errors = Partial<Record<Name, string>>;

function initial(office: string, contact: string, message?: MessageRecord): BuilderFields {
  const ref = message && acknowledgementDefaults(message);
  return {
    originator: office,
    serial: "",
    subject: "",
    referenceType: ref?.type ?? "",
    referenceOriginator: ref?.originator ?? "",
    referenceDtg: ref?.dtg ?? "",
    referenceSerial: ref?.serial ?? "",
    contact,
    acknowledgement: "",
    instructions: "",
    remarks: "",
  };
}

function required(fields: BuilderFields) {
  const names = new Set<Name>(["originator", "serial", "subject", "acknowledgement", "remarks"]);
  if (fields.acknowledgement === "YES") names.add("instructions");
  if (
    fields.referenceType ||
    fields.referenceOriginator ||
    fields.referenceDtg ||
    fields.referenceSerial
  ) {
    names.add("referenceType");
    names.add("referenceOriginator");
    names.add("referenceDtg");
  }
  return names;
}

function validTime(value: string) {
  const match = /^(\d\d)(\d\d)(\d\d)Z([A-Z]{3})(\d{4})$/.exec(value);
  if (!match) return false;
  const [, day, hour, minute, month, year] = match;
  const m = "JAN FEB MAR APR MAY JUN JUL AUG SEP OCT NOV DEC".split(" ").indexOf(month!) + 1;
  return (
    referenceDtg(`${year}-${String(m).padStart(2, "0")}-${day}T${hour}:${minute}:00Z`) === value
  );
}

function validate(fields: BuilderFields): Errors {
  const errors: Errors = {};
  for (const key of required(fields)) {
    if (!fields[key].trim()) errors[key] = "Required";
  }
  if (fields.acknowledgement && !["YES", "NO"].includes(fields.acknowledgement)) {
    errors.acknowledgement = "Choose YES or NO.";
  }
  if (fields.acknowledgement === "NO" && fields.instructions) {
    errors.instructions = "Clear instructions or choose YES.";
  }
  if (fields.referenceDtg && !validTime(fields.referenceDtg)) {
    errors.referenceDtg = "Enter a valid UTC time like 151400ZDEC2026.";
  }
  for (const key of Object.keys(builderFields) as Name[]) {
    const text = fields[key];
    if (text.includes("/") || text.includes("\\") || /[\p{Cc}\p{Zl}\p{Zp}]/u.test(text)) {
      errors[key] = "Remove slashes, line breaks and control characters.";
    } else if ([...text].length > builderFields[key].maxLength) {
      errors[key] = `Limit to ${builderFields[key].maxLength} characters.`;
    } else if (text && !text.trim()) {
      errors[key] = "Remove blank spaces.";
    }
  }
  return errors;
}

function preview(f: BuilderFields) {
  const lines = [`MSGID/GENADMIN/${f.originator}/${f.serial}//`, `SUBJ/${f.subject}//`];
  if (f.referenceType || f.referenceOriginator || f.referenceDtg || f.referenceSerial) {
    lines.push(
      `REF/A/${f.referenceType}/${f.referenceOriginator}/${f.referenceDtg}/${f.referenceSerial || "-"}//`,
    );
  }
  if (f.contact) lines.push(`POC/${f.contact}//`);
  lines.push(`AKNLDG/${f.acknowledgement}${f.instructions ? "/INST:" + f.instructions : ""}//`);
  lines.push(`RMKS/${f.remarks}//`);
  return lines.join("\n") + "\n";
}

export const genadmin = {
  id: "genadmin-1" as const satisfies BuilderDraft["profile"],
  label: "GENADMIN · OTIS administrative draft v1",
  fields: builderFields,
  initial,
  required,
  validate,
  preview,
  groups: [
    ["Message header", ["originator", "serial", "subject"]],
    ["Reference A", ["referenceType", "referenceOriginator", "referenceDtg", "referenceSerial"]],
    ["Response and details", ["contact", "acknowledgement", "instructions", "remarks"]],
  ] satisfies [string, Name[]][],
};
