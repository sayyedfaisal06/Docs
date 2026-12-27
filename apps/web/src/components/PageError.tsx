import { Link, useRouter } from '@tanstack/react-router';
import { useEffect } from 'react';

import { Logo } from './Logo.tsx';
import styles from './OpenError.module.css';

/** Shown for an address with no page, or (`failed`) a page that couldn't be loaded. */
export function PageError({ failed = false }: { failed?: boolean }) {
  const router = useRouter();
  const title = failed ? 'Couldn’t load the page' : 'Page not found';

  useEffect(() => {
    document.title = title;
    return () => {
      document.title = 'Inkwell';
    };
  }, [title]);

  return (
    <main className={styles.page}>
      <div className={styles.card}>
        <Logo size={48} />
        <h1 className={styles.title}>{title}</h1>
        <p className={styles.text}>
          {failed ? 'Check your connection and try again.' : 'There’s nothing at this address.'}
        </p>
        <div className={styles.actions}>
          {failed ? (
            <button
              type="button"
              className={styles.filled}
              onClick={() => void router.invalidate()}
            >
              Try again
            </button>
          ) : (
            <Link to="/" className={styles.filled}>
              Go to home
            </Link>
          )}
        </div>
      </div>
    </main>
  );
}
