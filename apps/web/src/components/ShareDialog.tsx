import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { isAxiosError } from 'axios';
import type { FormEvent, ReactNode } from 'react';
import { useId, useState } from 'react';
import { Icon } from '@inkwell/ui/Icon';
import { colorIndex, currentUser, initials, PERSON_COLORS } from '@inkwell/ui/user';

import { getSharing, sharePerson, unsharePerson } from '../lib/documents.ts';
import type { Role } from '../lib/documents.ts';
import { Dropdown } from './Dropdown.tsx';
import type { DropdownOption } from './Dropdown.tsx';
import styles from './ShareDialog.module.css';

const ROLES: DropdownOption<Role>[] = [
  { value: 'viewer', label: 'Viewer' },
  { value: 'editor', label: 'Editor' },
];

/** A person's role, or taking their access away, as Google Docs' menu by each person has them. */
const PERSON_CHOICES: DropdownOption<Role | 'remove'>[] = [
  ...ROLES,
  { value: 'remove', label: 'Remove access', divider: true },
];

interface ShareDialogProps {
  documentId: string;
  title: string;
  /** The owner changes who has access; editors only see it. */
  canShare: boolean;
  /** Who has access changed. */
  onChange: () => void;
  onClose: () => void;
}

/**
 * Share: the owner adds people by email as viewers or editors, and changes or removes their access.
 * Editors see who has access.
 */
export function ShareDialog({ documentId, title, canShare, onChange, onClose }: ShareDialogProps) {
  const titleId = useId();
  const queryClient = useQueryClient();
  const queryKey = ['sharing', documentId];
  const sharing = useQuery({ queryKey, queryFn: () => getSharing(documentId) });
  const [email, setEmail] = useState('');
  const [role, setRole] = useState<Role>('editor');
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  const change = useMutation({
    mutationFn: (run: () => Promise<void>) => run(),
    onSuccess: async () => {
      setError(null);
      onChange();
      await queryClient.invalidateQueries({ queryKey });
    },
    onError: (failure) => setError(errorMessage(failure)),
  });

  function add(event: FormEvent) {
    event.preventDefault();
    const address = email.trim();
    if (!address) return;
    change.mutate(() => sharePerson(documentId, address, role), {
      onSuccess: () => setEmail(''),
    });
  }

  function copyLink() {
    const link = `${window.location.origin}/document/d/${encodeURIComponent(documentId)}/edit`;
    navigator.clipboard.writeText(link).then(
      () => {
        setCopied(true);
        setTimeout(() => setCopied(false), 2000);
      },
      () => setError('The browser didn’t allow copying. Copy the address from the address bar.'),
    );
  }

  const open = (dialog: HTMLDialogElement | null) => {
    if (dialog && !dialog.open) dialog.showModal();
  };
  const me = currentUser();
  const data = sharing.data;

  return (
    <dialog
      ref={open}
      className={styles.dialog}
      aria-labelledby={titleId}
      onClose={onClose}
      onKeyDown={(event) => event.stopPropagation()}
    >
      <h2 id={titleId} className={styles.title}>
        Share “{title}”
      </h2>

      {canShare && (
        <form className={styles.add} onSubmit={add} noValidate>
          <input
            className={styles.email}
            type="email"
            placeholder="Add someone by email"
            aria-label="Add someone by email"
            value={email}
            maxLength={254}
            onChange={(event) => setEmail(event.target.value)}
            autoFocus
          />
          <Dropdown
            label="Role for the person added"
            value={role}
            options={ROLES}
            onChange={setRole}
            align="end"
          />
          <button
            type="submit"
            className={styles.filled}
            disabled={!email.trim() || change.isPending}
          >
            {change.isPending ? 'Saving…' : 'Share'}
          </button>
        </form>
      )}
      <p className={styles.error} role="alert">
        {error ?? (sharing.isError ? 'Who has access couldn’t be loaded.' : null)}
      </p>

      <h3 className={styles.heading}>People with access</h3>
      {sharing.isPending && <p className={styles.text}>Loading…</p>}
      <ul className={styles.people} aria-label="People with access">
        {data && (
          <Person {...data.owner} you={data.owner.id === me.id}>
            <span className={styles.role}>Owner</span>
          </Person>
        )}
        {data?.people.map((person) => (
          <Person key={person.id} {...person} you={person.id === me.id}>
            {canShare ? (
              <Dropdown
                label={`Access for ${person.email}`}
                value={person.role}
                options={PERSON_CHOICES}
                disabled={change.isPending}
                align="end"
                onChange={(value) =>
                  change.mutate(() =>
                    value === 'remove'
                      ? unsharePerson(documentId, person.id)
                      : sharePerson(documentId, person.email, value),
                  )
                }
              />
            ) : (
              <span className={styles.role}>
                {ROLES.find((option) => option.value === person.role)?.label}
              </span>
            )}
          </Person>
        ))}
      </ul>
      <p className={styles.note}>
        {canShare
          ? 'Only the people listed can open this document. No email is sent: it appears under “Shared with me” on their home page, or send them the link.'
          : 'Only the owner can change who has access.'}
      </p>

      <div className={styles.actions}>
        <button type="button" className={styles.outlined} onClick={copyLink}>
          <Icon name="link" />
          {copied ? 'Link copied' : 'Copy link'}
        </button>
        <button type="button" className={styles.filled} onClick={onClose}>
          Done
        </button>
      </div>
    </dialog>
  );
}

/** A person with access: their avatar, name and email, and their access at the right. */
function Person({
  id,
  name,
  email,
  you,
  children,
}: {
  id: string;
  name: string;
  email: string;
  you: boolean;
  children: ReactNode;
}) {
  return (
    <li className={styles.person}>
      <span
        className={styles.avatar}
        style={{ background: PERSON_COLORS[colorIndex(id)] }}
        aria-hidden="true"
      >
        {initials(name)}
      </span>
      <span className={styles.who}>
        <span className={styles.name}>{you ? `${name} (you)` : name}</span>
        <span className={styles.detail}>{email}</span>
      </span>
      {children}
    </li>
  );
}

/** What to say when a change to sharing fails: the server's reason, else that it can't be reached. */
function errorMessage(error: unknown): string {
  if (isAxiosError<{ error?: { message?: string } }>(error)) {
    const message = error.response?.data?.error?.message;
    if (message) return message;
  }
  return 'Couldn’t reach the server. Try again.';
}
