import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate';

export const columns = {
  firstName: 'First Name',
  lastName: 'Last Name',
  address: 'Address',
  phone: 'Phone',
  email: 'email',
  package: 'Package',
  price: 'Price',
  connection: 'Purefibre/Copper',
};
export type WorkbookRow = { rowNumber: number; invalidReason?: string } & Partial<
  Record<keyof typeof columns, string>
>;
const MiB = 1024 * 1024;
const fields = Object.entries(columns);
const normalize = (header: string) => header.trim().replace(/\s+/g, ' ').toLowerCase();
const maxRows = 10000;

function readFiles(bytes: Uint8Array, selected: string[]) {
  let total = 0;
  const seen = new Set<string>();
  try {
    return unzipSync(bytes, {
      filter: (entry) => {
        if (!selected.includes(entry.name)) return false;
        total += entry.originalSize;
        if (!entry.originalSize || total > 24 * MiB || seen.has(entry.name)) throw new Error();
        seen.add(entry.name);
        return true;
      },
    });
  } catch {
    throw new Error(
      'Cannot open this workbook. Use an unencrypted .xlsx under 8 MB with no more than 10,000 rows.',
    );
  }
}
function xml(bytes: Uint8Array | undefined) {
  if (!bytes)
    throw new Error('Missing Excel data. Save the template as an .xlsx file and try again.');
  const source = strFromU8(bytes);
  if (/<!DOCTYPE|<!ENTITY/i.test(source))
    throw new Error('Unsupported XML. Save a fresh copy of the Excel template.');
  const doc = new DOMParser().parseFromString(source, 'application/xml');
  if (doc.getElementsByTagName('parsererror').length)
    throw new Error('Damaged worksheet. Save the file again in Excel.');
  return doc;
}
function elements(node: Document | Element, name: string) {
  return Array.from(node.getElementsByTagNameNS('*', name));
}
function cellText(node: Element) {
  return elements(node, 't')
    .map((t) => t.textContent ?? '')
    .join('');
}
export function openWorkbook(bytes: Uint8Array) {
  if (bytes.length > 8 * MiB) throw new Error('Choose a file under 8 MB.');
  const files = readFiles(bytes, ['xl/workbook.xml', 'xl/_rels/workbook.xml.rels']);
  const links = new Map(
    elements(xml(files['xl/_rels/workbook.xml.rels']), 'Relationship')
      .filter(
        (link) =>
          !link.hasAttribute('TargetMode') && link.getAttribute('Type')?.endsWith('/worksheet'),
      )
      .map((link) => [link.getAttribute('Id'), link.getAttribute('Target')]),
  );
  const sheets = elements(xml(files['xl/workbook.xml']), 'sheet').flatMap((sheet) => {
    if ((sheet.getAttribute('state') ?? 'visible') !== 'visible') return [];
    const target = links.get(
      sheet.getAttribute('r:id') ??
        Array.from(sheet.attributes).find((a) => a.localName === 'id')?.value ??
        null,
    );
    if (!target) return [];
    const path = target.startsWith('/') ? target.slice(1) : 'xl/' + target;
    if (!/^xl\/worksheets\/[\w.-]+\.xml$/.test(path)) return [];
    const name = sheet.getAttribute('name') ?? '';
    return /^(example|instructions)$/i.test(name.trim()) ? [] : [{ name, path }];
  });
  if (!sheets.length)
    throw new Error('No visible lead worksheet found. Use the Leads sheet in the template.');
  return {
    sheets,
    read: (path: string) => {
      if (!sheets.some((s) => s.path === path)) throw new Error('Select a visible sheet.');
      const parts = readFiles(bytes, [path, 'xl/sharedStrings.xml']);
      const shared = parts['xl/sharedStrings.xml'];
      const strings = shared ? elements(xml(shared), 'si').map(cellText) : [];
      const rows = elements(xml(parts[path]), 'row');
      const headers = new Map<string, string>();
      const result: WorkbookRow[] = [];
      const numbers = new Set<number>();
      for (const [i, row] of rows.entries()) {
        const rowNumber = Number(row.getAttribute('r') ?? i + 1);
        if (
          !Number.isInteger(rowNumber) ||
          rowNumber < 1 ||
          rowNumber > 1048576 ||
          numbers.has(rowNumber)
        )
          throw new Error('Invalid worksheet row numbers.');
        numbers.add(rowNumber);
        if (i === 0 && rowNumber !== 1) throw new Error('Put the column headers in row 1.');
        const values = new Map<string, string>();
        let invalidReason = '';
        for (const [j, cell] of Array.from(row.children).entries()) {
          if (cell.localName !== 'c') continue;
          const col = cell.getAttribute('r')?.match(/^[A-Z]+/)?.[0] ?? String.fromCharCode(65 + j);
          const type = cell.getAttribute('t') ?? 'n';
          const raw = elements(cell, 'v')[0]?.textContent ?? '';
          const value = (
            type === 'inlineStr'
              ? cellText(cell)
              : type === 's' && raw
                ? (strings[Number(raw)] ?? '')
                : raw
          ).trim();
          if (
            elements(cell, 'f').length ||
            !['n', 's', 'inlineStr', 'str'].includes(type) ||
            (type === 's' && raw && strings[Number(raw)] === undefined)
          ) {
            invalidReason =
              'Column ' +
              col +
              ' contains a formula, error or unsupported value. Paste plain values.';
          }
          if (!value) continue;
          if (values.has(col)) throw new Error('Duplicate cell in row ' + rowNumber + '.');
          values.set(
            col,
            type === 'n' && Number.isFinite(Number(value)) ? String(Number(value)) : value,
          );
        }
        if (i === 0) {
          if (invalidReason) throw new Error('Use plain text headers in row 1.');
          for (const [col, label] of values) {
            const header = normalize(label);
            if (headers.has(header))
              throw new Error('Repeated column: ' + label + '. Use each header once.');
            if (!fields.some(([, name]) => normalize(name) === header))
              throw new Error('Unknown column: ' + label + '. Check the template headers.');
            headers.set(header, col);
          }
          const missing = fields.filter(([, name]) => !headers.has(normalize(name)));
          if (missing.length)
            throw new Error('Missing columns: ' + missing.map(([, name]) => name).join(', ') + '.');
          continue;
        }
        if (!values.size && !invalidReason) continue;
        if (result.length >= maxRows)
          throw new Error('Split your worksheet into files of up to 10,000 leads.');
        if ([...values.keys()].some((col) => ![...headers.values()].includes(col)))
          invalidReason = 'A value is in a column without a header.';
        const cells = Object.fromEntries(
          fields.map(([key, name]) => [key, values.get(headers.get(normalize(name)) ?? '') ?? '']),
        );
        result.push({ rowNumber, ...cells, ...(invalidReason ? { invalidReason } : {}) });
      }
      if (!result.length)
        throw new Error('No leads found. Add leads to the rows below the headers.');
      return result;
    },
  };
}

// Explicit string cells keep the downloaded error report inert when opened in Excel.
export function issueWorkbook(
  issues: readonly { rowNumber: number; status: string; messages: string[] }[],
) {
  const ns = 'http://schemas.openxmlformats.org/';
  const sheet = ns + 'spreadsheetml/2006/main';
  const rel = ns + 'officeDocument/2006/relationships';
  const pkg = ns + 'package/2006/relationships';
  const mime = 'application/vnd.openxmlformats-officedocument.spreadsheetml.';
  const rows = [
    ['Excel row', 'Status', 'Details'],
    ...issues.map((r) => [
      String(r.rowNumber),
      r.status.replaceAll('_', ' '),
      r.messages.join(' · '),
    ]),
  ];
  const escape = (value: string) =>
    value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
  return zipSync({
    '[Content_Types].xml': strToU8(
      `<Types xmlns="${ns}package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Override PartName="/xl/workbook.xml" ContentType="${mime}sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="${mime}worksheet+xml"/></Types>`,
    ),
    '_rels/.rels': strToU8(
      `<Relationships xmlns="${pkg}"><Relationship Id="rId1" Type="${rel}/officeDocument" Target="xl/workbook.xml"/></Relationships>`,
    ),
    'xl/workbook.xml': strToU8(
      `<workbook xmlns="${sheet}" xmlns:r="${rel}"><sheets><sheet name="Issues" sheetId="1" r:id="rId1"/></sheets></workbook>`,
    ),
    'xl/_rels/workbook.xml.rels': strToU8(
      `<Relationships xmlns="${pkg}"><Relationship Id="rId1" Type="${rel}/worksheet" Target="worksheets/sheet1.xml"/></Relationships>`,
    ),
    'xl/worksheets/sheet1.xml': strToU8(
      `<worksheet xmlns="${sheet}"><cols><col min="1" max="1" width="14" customWidth="1"/><col min="2" max="2" width="26" customWidth="1"/><col min="3" max="3" width="90" customWidth="1"/></cols><sheetData>${rows.map((row, i) => '<row r="' + (i + 1) + '">' + row.map((v) => '<c t="inlineStr"><is><t>' + escape(v) + '</t></is></c>').join('') + '</row>').join('')}</sheetData></worksheet>`,
    ),
  });
}
