import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { strFromU8, strToU8, zipSync, unzipSync } from 'fflate';
import { describe, it, expect } from 'vitest';
import { openWorkbook, issueWorkbook } from './import-workbook';

const template = readFileSync(resolve(__dirname, '../../../public/CRM-Leads-Template.xlsx'));
const path = 'xl/worksheets/sheet1.xml';
function example(change: (s: string) => string = (s) => s) {
  const parts = unzipSync(template);
  const sheet = parts['xl/worksheets/sheet2.xml'];
  if (!sheet) throw new Error('Missing example');
  parts[path] = strToU8(change(strFromU8(sheet)));
  return zipSync(parts);
}
describe('Lead import workbook', () => {
  it('offers only the blank Leads sheet, never imports the example or instructions', () => {
    const book = openWorkbook(template);
    expect(book.sheets).toEqual([{ name: 'Leads', path }]);
    expect(() => book.read(path)).toThrow(/No leads/);
    expect(() => book.read('xl/worksheets/sheet2.xml')).toThrow(/visible/);
  });
  it('reads plain Excel numbers, blank emails and text phones with case-insensitive header mapping', () => {
    const book = openWorkbook(
      example((s) => s.replace('First Name', ' LAST   NAME ').replace('Last Name', 'first name')),
    );
    const rows = book.read(path);
    expect(rows).toHaveLength(3);
    expect(rows[0]).toMatchObject({
      rowNumber: 2,
      firstName: 'Chen',
      lastName: 'Taylor',
      phone: '4035550101',
      price: '79.5',
    });
    expect(rows[1]).toMatchObject({ email: '', price: '0' });
  });
  it('rejects repeated or unknown headers, invalid archives and non-value cells', () => {
    expect(() => openWorkbook(example((s) => s.replace('First Name', 'email'))).read(path)).toThrow(
      /Repeated/,
    );
    expect(() => openWorkbook(example((s) => s.replace('First Name', 'Agent'))).read(path)).toThrow(
      /Unknown/,
    );
    expect(() => openWorkbook(new Uint8Array([0]))).toThrow();
    const formula = example((s) => s.replace('<v>79.5</v>', '<f>1+1</f><v>2</v>'));
    expect(openWorkbook(formula).read(path)[0]?.invalidReason).toMatch(/formula/);
  });
  it('handles shared strings and excludes hidden sheets regardless of their position', () => {
    const parts = unzipSync(example());
    const workbook = parts['xl/workbook.xml'];
    if (!workbook || !parts[path]) throw new Error('Missing worksheet');
    parts['xl/workbook.xml'] = strToU8(
      strFromU8(workbook)
        .replace('name="Example"', 'name="Old"')
        .replace('name="Old" sheetId="2" state="visible"', 'name="Old" sheetId="2" state="hidden"'),
    );
    parts['xl/sharedStrings.xml'] = strToU8('<sst><si><t>First Name</t></si></sst>');
    parts[path] = strToU8(
      strFromU8(parts[path]).replace('t="inlineStr"><is><t>First Name</t></is>', 't="s"><v>0</v>'),
    );
    const book = openWorkbook(zipSync(parts));
    expect(book.sheets).toHaveLength(1);
    expect(book.read(path)[0]?.firstName).toBe('Taylor');
  });
  it('writes issue descriptions as inert Excel text and retains source row numbers', () => {
    const issue = issueWorkbook([
      { rowNumber: 16, status: 'invalid', messages: ['=1+1 & <test>'] },
    ]);
    const sheet = strFromU8(unzipSync(issue)[path] ?? new Uint8Array());
    expect(sheet).toContain('>16<');
    expect(sheet).toContain('=1+1 &amp; &lt;test&gt;');
    expect(sheet).not.toContain('<f>');
  });
});
