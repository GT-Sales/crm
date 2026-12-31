import {
  LEAD_IMPORT_SOURCE,
  leadContactSchema,
  type LeadImportCounts,
  type LeadImportRow,
  type LeadImportRowResult,
} from '@gt-sales/contracts';
import { z } from 'zod';

const payloadSchema = z.object({
  firstName: z.string(),
  lastName: z.string(),
  leadSource: z.literal(LEAD_IMPORT_SOURCE),
  streetAddress: z.string().optional(),
  currentPackage: z.string().optional(),
  currentPrice: z.number().optional(),
  connectionAvailability: z.string().optional(),
});

export const preparedLeadSchema = z.object({
  fullName: z.string(),
  email: z.string().optional(),
  phone: z.string().optional(),
  payload: payloadSchema,
});

export type PreparedLead = z.infer<typeof preparedLeadSchema>;

export type ClassifiedRow = LeadImportRowResult & { pendingLead?: PreparedLead };

export interface ContactKeys {
  emails: ReadonlySet<string>;
  phones: ReadonlySet<string>;
}

export const leadImportPhoneKey = (phone: string): string => {
  const digits = phone.replace(/[^0-9]/g, '').replace(/^00/, '');
  if (/^1[0-9]{10}$/.test(digits)) return digits.slice(1);
  return digits;
};

const clean = (value: string | undefined): string | undefined =>
  value?.trim().replace(/\s+/g, ' ') || undefined;

function preparedRow(row: LeadImportRow): ClassifiedRow {
  const messages: string[] = [];
  if (row.invalidReason) messages.push('The spreadsheet contains an unsupported cell in this row.');

  function text(value: string | undefined, label: string, maxLength: number) {
    const trimmed = clean(value);
    if (trimmed && (trimmed.length > maxLength || /\p{Cc}/u.test(trimmed))) {
      messages.push(`${label} must contain at most ${maxLength} characters of plain text.`);
    }
    return trimmed;
  }

  const firstName = text(row.firstName, 'First Name', 80);
  const lastName = text(row.lastName, 'Last Name', 79);
  if (!firstName) messages.push('First Name is required.');
  if (!lastName) messages.push('Last Name is required.');

  const email = row.email?.trim().toLowerCase() || undefined;
  const phone = clean(row.phone === undefined ? undefined : String(row.phone));
  if (email && (!leadContactSchema.shape.email.safeParse(email).success || /\p{Cc}/u.test(email))) {
    messages.push('Email must be a valid address.');
  }
  if (
    phone &&
    (phone.length > 40 ||
      !/^\+?[0-9(). -]+$/.test(phone) ||
      !/^[0-9]{7,15}$/.test(leadImportPhoneKey(phone)) ||
      (typeof row.phone === 'number' && !Number.isSafeInteger(row.phone)))
  ) {
    messages.push('Phone must be a valid number with 7 to 15 digits.');
  }
  if (!email && !phone) messages.push('Enter a phone number or email address.');

  const streetAddress = text(row.address, 'Address', 200);
  const currentPackage = text(row.package, 'Package', 120);
  const connection = text(row.connection, 'Purefibre/Copper', 120);
  const connectionAvailability =
    connection?.toLowerCase() === 'no service'
      ? 'No service'
      : connection?.toLowerCase() === 'purefibre'
        ? 'Purefibre'
        : connection;

  let currentPrice: number | undefined;
  const price = row.price === undefined ? '' : String(row.price).trim();
  if (price !== '') {
    if (!/^\d+(?:\.\d{1,2})?$/.test(price) || Number(price) > 1_000_000) {
      messages.push('Price must be between 0 and 1,000,000 CAD, with up to two decimal places.');
    } else {
      currentPrice = Number(price);
    }
  }

  if (messages.length || !firstName || !lastName) {
    return { rowNumber: row.rowNumber, status: 'invalid', messages };
  }

  return {
    rowNumber: row.rowNumber,
    status: 'unique',
    messages,
    pendingLead: {
      fullName: `${firstName} ${lastName}`,
      email,
      phone,
      payload: {
        firstName,
        lastName,
        leadSource: LEAD_IMPORT_SOURCE,
        streetAddress,
        currentPackage,
        currentPrice,
        connectionAvailability,
      },
    },
  };
}

export function prepareLeadImportRows(rows: readonly LeadImportRow[]): ClassifiedRow[] {
  return rows.map(preparedRow).sort((a, b) => a.rowNumber - b.rowNumber);
}

export function duplicateMatch(lead: PreparedLead, keys: ContactKeys): string | undefined {
  const email = lead.email !== undefined && keys.emails.has(lead.email);
  const phone = lead.phone !== undefined && keys.phones.has(leadImportPhoneKey(lead.phone));
  return email && phone ? 'email and phone' : email ? 'email' : phone ? 'phone' : undefined;
}

export function classifyLeadImportRows(
  rows: ClassifiedRow[],
  existing: ContactKeys,
): ClassifiedRow[] {
  const emails = new Set<string>();
  const phones = new Set<string>();
  return rows.map((row) => {
    const lead = row.pendingLead;
    if (!lead) return row;
    const inCrm = duplicateMatch(lead, existing);
    const inFile = duplicateMatch(lead, { emails, phones });
    // A skipped row cannot establish a new duplicate key. Shared numbers in
    // two otherwise unrelated rows should not cause a third lead to be lost.
    if (inCrm) {
      return {
        rowNumber: row.rowNumber,
        messages: [`A CRM lead in this workspace already has this ${inCrm}.`],
        status: 'duplicate_existing',
      };
    }
    if (inFile) {
      return {
        rowNumber: row.rowNumber,
        messages: [`An earlier row has the same ${inFile}.`],
        status: 'duplicate_in_file',
      };
    }
    if (lead.email) emails.add(lead.email);
    if (lead.phone) phones.add(leadImportPhoneKey(lead.phone));
    return row;
  });
}

export function countLeadImportRows(rows: readonly LeadImportRowResult[]): LeadImportCounts {
  const counts: LeadImportCounts = {
    total: rows.length,
    unique: 0,
    duplicateExisting: 0,
    duplicateInFile: 0,
    invalid: 0,
  };
  for (const row of rows) {
    if (row.status === 'duplicate_existing') counts.duplicateExisting += 1;
    else if (row.status === 'duplicate_in_file') counts.duplicateInFile += 1;
    else counts[row.status] += 1;
  }
  return counts;
}
