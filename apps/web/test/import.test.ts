import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { sliceFromHtml } from '../src/editor/clipboard.ts';
import { DocModel } from '../src/editor/model.ts';
import { ImportError, readImport } from '../src/lib/import.ts';

const fixture = readFileSync(join(import.meta.dirname, 'fixtures/sample.docx'));

function file(name: string, content: string | Uint8Array): File {
  const bytes = Uint8Array.from(
    typeof content === 'string' ? new TextEncoder().encode(content) : content,
  );
  const result = new File([bytes], name);
  // jsdom's File can't be read this way yet.
  result.arrayBuffer = async () => bytes.buffer;
  return result;
}

/** What importing a file gives: each paragraph's text, style, and formatted runs. */
async function imported(name: string, content: string | Uint8Array) {
  const { title, ops } = await readImport(file(name, content));
  const model = new DocModel();
  for (const op of ops) model.apply(op);
  const text = model.text;
  const paragraphs = [];
  for (let start = 1; start < text.length;) {
    const end = text.indexOf('\n', start);
    const { listId: _, ...style } = model.paragraphStyleAt(end);
    const runs: Record<string, object> = {};
    for (let i = start; i < end;) {
      let next = i + 1;
      while (next < end && model.textStyleAt(next) === model.textStyleAt(i)) next++;
      const run = model.textStyleAt(i);
      if (Object.keys(run).length > 0) runs[text.slice(i, next)] = { ...run };
      i = next;
    }
    paragraphs.push({ text: text.slice(start, end), style, runs });
    start = end + 1;
  }
  return { title, paragraphs, texts: paragraphs.map((p) => p.text) };
}

describe('importing text', () => {
  it('keeps every line, and names the document after the file', async () => {
    const result = await imported('Meeting notes.v2.txt', 'One\r\n\r\n  <b>Two</b>\n');
    expect(result.title).toBe('Meeting notes.v2');
    expect(result.texts).toEqual(['One', '', '  <b>Two</b>']);
  });

  it('reads UTF-16 and Windows text', async () => {
    expect((await imported('a.txt', Buffer.from('\ufeffhéllo', 'utf16le'))).texts).toEqual([
      'héllo',
    ]);
    expect((await imported('a.txt', Buffer.from('caf\xe9', 'latin1'))).texts).toEqual(['café']);
  });
});

describe('importing Markdown', () => {
  it('keeps headings, formatting and nested lists', async () => {
    const { paragraphs } = await imported(
      'a.md',
      '# Plan\n\nSome **bold**, *italic* and <u>underlined</u> text.\n\n- One\n  - Inner\n- Two\n\n1. First\n\n## End',
    );
    expect(paragraphs).toEqual([
      { text: 'Plan', style: { namedStyle: 'h1' }, runs: {} },
      {
        text: 'Some bold, italic and underlined text.',
        style: {},
        runs: { bold: { bold: true }, italic: { italic: true }, underlined: { underline: true } },
      },
      { text: 'One', style: { list: 'bullet' }, runs: {} },
      { text: 'Inner', style: { list: 'bullet', listLevel: 1 }, runs: {} },
      { text: 'Two', style: { list: 'bullet' }, runs: {} },
      { text: 'First', style: { list: 'number' }, runs: {} },
      { text: 'End', style: { namedStyle: 'h2' }, runs: {} },
    ]);
  });

  it('keeps checklists, code lines and table cells', async () => {
    const { paragraphs, texts } = await imported(
      'a.md',
      '- [x] Done\n- [ ] Not yet\n\n```\na\n  b\n```\n\n| A | B |\n|---|---|\n| 1 | 2 |\n',
    );
    expect(texts).toEqual(['Done', 'Not yet', 'a\v  b', 'A\tB', '1\t2']);
    expect(paragraphs[0].style).toEqual({ list: 'check', checked: true });
    expect(paragraphs[1].style).toEqual({ list: 'check' });
  });

  it('takes no scripts from the file', async () => {
    const { texts } = await imported(
      'a.md',
      'Hi <img src=x onerror="alert(1)"> there\n\n<script>alert(2)</script>\n\nBye',
    );
    expect(texts.join('|')).not.toContain('alert');
    expect(texts.at(-1)).toBe('Bye');
  });
});

describe('importing Word', () => {
  it('keeps the title, headings, formatting, lists and table text', async () => {
    const { title, paragraphs } = await imported('sample.docx', fixture);
    expect(title).toBe('sample');
    expect(paragraphs).toEqual([
      { text: 'Project brief', style: { namedStyle: 'title' }, runs: {} },
      { text: 'Goals', style: { namedStyle: 'h1' }, runs: {} },
      {
        text: 'Plain, bold, italic and underlined.',
        style: {},
        runs: { bold: { bold: true }, italic: { italic: true }, underlined: { underline: true } },
      },
      { text: 'Steps', style: { namedStyle: 'h2' }, runs: {} },
      { text: 'Apples', style: { list: 'bullet' }, runs: {} },
      { text: 'Green ones', style: { list: 'bullet', listLevel: 1 }, runs: {} },
      { text: 'First', style: { list: 'number' }, runs: {} },
      { text: 'Second', style: { list: 'number' }, runs: {} },
      { text: 'Name\tRole', style: {}, runs: {} },
      { text: 'Maya\tOwner', style: {}, runs: {} },
      { text: 'Last line, héllo — 你好', style: {}, runs: {} },
    ]);
  });
});

describe('files that can’t be imported', () => {
  it.each([
    ['photo.png', 'x', 'can’t be imported'],
    ['noextension', 'x', 'can’t be imported'],
    ['old.doc', 'x', 'Save it as .docx'],
    ['empty.txt', ' \n ', 'no text'],
    ['empty.md', '', 'no text'],
    ['fake.docx', 'not a zip', 'couldn’t be read'],
    ['binary.txt', 'a\0b', 'isn’t a text file'],
    ['long.txt', 'a'.repeat(500_001), 'too long'],
    ['big.txt', new Uint8Array(5 * 1024 * 1024 + 1), 'larger than 5 MB'],
  ])('says why for %s', async (name, content, message) => {
    const error = await readImport(file(name, content)).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ImportError);
    expect((error as Error).message).toContain(message);
  });
});

describe('pasting', () => {
  it('keeps the spaces at the ends of part of a line', () => {
    expect(sliceFromHtml('<span> and <b>more</b> </span>')?.[0]).toEqual({
      ty: 'is',
      ibi: 0,
      s: ' and more ',
    });
  });
});
