import { UserStore } from '../auth/users.js';
import type { Role } from '../documents/access.js';
import { DocumentStore } from '../documents/store.js';
import type { Database } from './database.js';

/**
 * Demo accounts, for trying the app as different people. They're public on purpose (reviewers sign
 * in with them), so nothing private should be kept in them.
 */
const ACCOUNTS = {
  maya: { name: 'Maya Chen', email: 'maya@inkwell.example', password: 'cedar-harbor-9750' },
  omar: { name: 'Omar Haddad', email: 'omar@inkwell.example', password: 'maple-coral-6378' },
  lena: { name: 'Lena Fischer', email: 'lena@inkwell.example', password: 'lantern-willow-2179' },
};
type Person = keyof typeof ACCOUNTS;

type Style = Record<string, string | number | boolean>;
/** A paragraph: its style, then its text, plain or formatted. */
type Paragraph = [Style, ...(string | [string, Style])[]];

const normal: Style = {};
const title: Style = { namedStyle: 'title' };
const heading: Style = { namedStyle: 'h1' };
const list = (type: 'bullet' | 'number' | 'check', listId: string): Style => ({
  list: type,
  listId,
});
const bold: Style = { bold: true };
const italic: Style = { italic: true };
const underline: Style = { underline: true };

/** Between them, each person owns, edits or only views a document. */
const DOCUMENTS: {
  title: string;
  owner: Person;
  people: Partial<Record<Person, Role>>;
  content: Paragraph[];
}[] = [
  {
    title: 'Welcome to Inkwell',
    owner: 'maya',
    people: { omar: 'editor', lena: 'viewer' },
    content: [
      [title, 'Welcome to Inkwell'],
      [
        normal,
        'This document belongs to ',
        ['Maya', bold],
        '. ',
        ['Omar', bold],
        ' can edit it, and ',
        ['Lena', bold],
        ' can only view it.',
      ],
      [heading, 'Try this'],
      [
        list('number', 'kix.welcome-steps'),
        'Open it as Maya here, and as Omar in a private window.',
      ],
      [
        list('number', 'kix.welcome-steps'),
        'Type in both: each sees the other’s text and cursor as it happens.',
      ],
      [
        list('number', 'kix.welcome-steps'),
        'As Maya, click Share and make Omar a viewer: his toolbar goes at once.',
      ],
      [heading, 'Formatting'],
      [
        normal,
        'Text can be ',
        ['bold', bold],
        ', ',
        ['italic', italic],
        ' or ',
        ['underlined', underline],
        ', with headings and lists:',
      ],
      [list('bullet', 'kix.welcome-lists'), 'Bulleted'],
      [{ ...list('bullet', 'kix.welcome-lists'), listLevel: 1 }, 'And nested'],
      [{ ...list('check', 'kix.welcome-checks'), checked: true }, 'Ticked off'],
      [list('check', 'kix.welcome-checks'), 'Still to do'],
    ],
  },
  {
    title: 'Team meeting notes',
    owner: 'omar',
    people: { maya: 'viewer', lena: 'editor' },
    content: [
      [title, 'Team meeting notes'],
      [normal, ['Omar’s document: Lena can edit it, and Maya can only view it.', italic]],
      [heading, 'Decisions'],
      [list('bullet', 'kix.notes-decisions'), 'Launch with ', ['three', bold], ' import formats'],
      [list('bullet', 'kix.notes-decisions'), 'Keep sharing to people who have an account'],
      [heading, 'To do'],
      [{ ...list('check', 'kix.notes-todo'), checked: true }, 'Agree on the launch date'],
      [list('check', 'kix.notes-todo'), 'Write the release notes'],
    ],
  },
];

/** The mutations that fill an empty document (see the web app's editor/mutations.ts). */
function mutations(content: Paragraph[]): object[] {
  let text = '';
  const styles: object[] = [];
  content.forEach(([style, ...runs], i) => {
    if (i > 0) text += '\n';
    for (const run of runs) {
      const [words, sm] = typeof run === 'string' ? [run] : run;
      const si = 1 + text.length;
      text += words;
      if (sm) styles.push({ ty: 'as', st: 'text', si, ei: text.length, sm });
    }
    // The paragraph's mark comes next: the last one's is the mark an empty document has.
    const mark = 1 + text.length;
    if (Object.keys(style).length > 0) {
      styles.push({ ty: 'as', st: 'paragraph', si: mark, ei: mark, sm: style });
    }
  });
  return [{ ty: 'is', ibi: 1, s: text }, ...styles];
}

/**
 * Adds the demo accounts and their documents, leaving alone what's already there (documents are
 * known by their owner and title). Returns what it did, a line each.
 */
export async function seedDemo(db: Database): Promise<string[]> {
  const users = new UserStore(db);
  const documents = new DocumentStore(db);
  const log: string[] = [];
  const ids = {} as Record<Person, string>;
  for (const [person, { name, email, password }] of Object.entries(ACCOUNTS)) {
    const created = await users.create(email, name, password);
    const user = await users.byEmail(email);
    if (!user) throw new Error(`${email} couldn't be created`);
    ids[person as Person] = user.id;
    log.push(`${email}: ${created ? 'created' : 'already there'}`);
  }
  for (const { title, owner, people, content } of DOCUMENTS) {
    const theirs = await documents.list(ids[owner]);
    if (theirs.some((d) => d.access === 'owner' && d.title === title)) {
      log.push(`“${title}”: already there`);
      continue;
    }
    const { id } = await documents.create(title, ids[owner]);
    await documents.append(id, 0, [JSON.stringify(mutations(content))], {
      sessionId: 'seed',
      userId: ids[owner],
      userName: ACCOUNTS[owner].name,
    });
    for (const [person, role] of Object.entries(people)) {
      await documents.share(id, ids[person as Person], role);
    }
    log.push(`“${title}”: created`);
  }
  return log;
}
