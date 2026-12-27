import { isAxiosError } from 'axios';
import { documentFromHtml, SUBTITLE_CLASS, TITLE_CLASS } from '../editor/clipboard.ts';
import { PARAGRAPH_END, SECTION_START } from '../editor/mutations.ts';
import type { Mutation } from '../editor/mutations.ts';
import { createDocumentWith } from './documents.ts';
import type { DocumentSummary } from './documents.ts';

/** What can be imported, for the file picker. */
export const IMPORT_ACCEPT = '.txt,.md,.markdown,.docx';
const MAX_FILE_MB = 5;
/** Longer documents would be slow to edit (about 200 pages of text). */
const MAX_CHARACTERS = 500_000;
export const IMPORT_HINT = `.txt, .md or .docx, up to ${MAX_FILE_MB} MB`;

/** A file that can't be imported; the message says why, for the person importing it. */
export class ImportError extends Error {}

export interface ImportedFile {
  title: string;
  /** The mutations that fill an empty document with the file's content. */
  ops: Mutation[];
}

/**
 * Reads a text, Markdown or Word file as a new document, in the browser: the file itself isn't
 * uploaded. Markdown and Word go through HTML, read as pasted HTML is, so nothing in a file can run
 * or reach the page: only text and the formatting the editor has are taken from it.
 */
export async function readImport(file: File): Promise<ImportedFile> {
  const extension = /\.([^.]+)$/.exec(file.name)?.[1].toLowerCase() ?? '';
  const read = READERS[extension];
  if (extension === 'doc') {
    throw new ImportError('Older Word files (.doc) can’t be imported. Save it as .docx first.');
  }
  if (!read)
    throw new ImportError(`“${file.name}” can’t be imported. Choose a .txt, .md or .docx file.`);
  if (file.size > MAX_FILE_MB * 1024 * 1024) {
    throw new ImportError(`“${file.name}” is larger than ${MAX_FILE_MB} MB.`);
  }
  const ops = await read(new Uint8Array(await file.arrayBuffer()), file.name);
  const insert = ops?.[0];
  if (!ops || insert?.ty !== 'is' || !insert.s.trim()) {
    throw new ImportError(`“${file.name}” has no text in it.`);
  }
  if (insert.s.length > MAX_CHARACTERS) {
    throw new ImportError(
      `“${file.name}” is too long: documents can have up to ${MAX_CHARACTERS.toLocaleString()} characters.`,
    );
  }
  const title = file.name
    .slice(0, -extension.length - 1)
    .trim()
    .slice(0, 200);
  return { title: title || 'Untitled document', ops };
}

/** Makes a new document from a file. */
export async function importDocument(file: File): Promise<DocumentSummary> {
  const { title, ops } = await readImport(file);
  try {
    return await createDocumentWith(title, ops);
  } catch (error) {
    if (isAxiosError(error) && error.response?.status === 413) {
      throw new ImportError(
        `“${file.name}” has too much formatting to import at once. Try it in smaller parts.`,
      );
    }
    throw error;
  }
}

type Reader = (bytes: Uint8Array<ArrayBuffer>, name: string) => Promise<Mutation[] | null>;

const readText: Reader = async (bytes, name) => {
  const text = decode(bytes, name)
    .replace(/\r\n?/g, PARAGRAPH_END)
    .replace(/[\v\f]/g, '')
    .replaceAll(SECTION_START, '')
    // The file's last line ends in the paragraph mark a document already has.
    .replace(/\n$/, '');
  return text ? [{ ty: 'is', ibi: 1, s: text }] : null;
};

const readMarkdown: Reader = async (bytes, name) => {
  const { marked } = await import('marked');
  return documentFromHtml(await marked.parse(decode(bytes, name), { gfm: true }), 'trimmed');
};

const readWord: Reader = async (bytes, name) => {
  const { default: mammoth } = await import('mammoth');
  try {
    const { value } = await mammoth.convertToHtml(
      { arrayBuffer: bytes.buffer },
      {
        // Beyond Mammoth's own (headings, lists, bold, italic, strikethrough, …).
        styleMap: [
          'u => u',
          `p[style-name='Title'] => p.${TITLE_CLASS}:fresh`,
          `p[style-name='Subtitle'] => p.${SUBTITLE_CLASS}:fresh`,
        ],
        // Pictures aren't imported, so don't spend time reading them.
        convertImage: mammoth.images.imgElement(async () => ({ src: '' })),
      },
    );
    return documentFromHtml(value, 'kept');
  } catch {
    throw new ImportError(
      `“${name}” couldn’t be read. It may be damaged, protected with a password, or not a Word document.`,
    );
  }
};

const READERS: Partial<Record<string, Reader>> = {
  txt: readText,
  md: readMarkdown,
  markdown: readMarkdown,
  docx: readWord,
};

/** A text file's text: UTF-8 or UTF-16 as it says it is, else Windows' Western European. */
function decode(bytes: Uint8Array, name: string): string {
  const [a, b] = bytes;
  let text: string;
  if (a === 0xff && b === 0xfe) text = new TextDecoder('utf-16le').decode(bytes);
  else if (a === 0xfe && b === 0xff) text = new TextDecoder('utf-16be').decode(bytes);
  else {
    try {
      text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    } catch {
      text = new TextDecoder('windows-1252').decode(bytes);
    }
  }
  if (text.includes('\0')) throw new ImportError(`“${name}” isn’t a text file.`);
  return text;
}
