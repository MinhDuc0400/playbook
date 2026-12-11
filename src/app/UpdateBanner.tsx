/** Shown when a new build is ready; reload applies it (NFR-OFF-01). */
import { useEffect, useRef, useState } from 'react';
import { t } from '@/i18n/vi';
import { registerPwa } from './pwa';

export function UpdateBanner(): JSX.Element | null {
  const [ready, setReady] = useState(false);
  const reloadRef = useRef<(reload: boolean) => void>(() => {});
  useEffect(() => {
    reloadRef.current = registerPwa(() => setReady(true));
  }, []);
  if (!ready) return null;
  return (
    <div role="status" className="flex items-center gap-3 bg-emerald-900 px-3 py-2 text-sm text-white">
      <span>{t.pwa.updateReady}</span>
      <button
        type="button"
        className="rounded bg-white px-2 py-1 text-emerald-900"
        onClick={() => reloadRef.current(true)}
      >
        {t.pwa.reload}
      </button>
    </div>
  );
}
