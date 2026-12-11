/**
 * Banner over another member's team play (FR-TEAM-05): "Play của <tên> — Nhân bản về của tôi để sửa" and the
 * copy-out button. The button is a disabled placeholder until "Nhân bản về của tôi" is wired (Task 14.22): pass
 * `action` to replace it.
 */
import type { ReactNode } from 'react';
import { Button } from '@/components/ui';
import { useMemberName, type MembersApi } from '@/features/team/memberName';
import { t } from '@/i18n/vi';

export interface ReadOnlyBannerProps {
  api: MembersApi;
  spaceId: string | undefined;
  createdBy: string | undefined;
  /** The copy-out control; default: a disabled placeholder button. */
  action?: ReactNode;
}

export function ReadOnlyBanner({ api, spaceId, createdBy, action }: ReadOnlyBannerProps): JSX.Element {
  const name = useMemberName(api, spaceId, createdBy) ?? t.editor.readOnly.someone;
  return (
    <div
      role="status"
      data-testid="readonly-banner"
      className="flex flex-wrap items-center gap-2 border-b border-amber-400 bg-amber-50 px-3 py-2 text-sm text-amber-950 dark:border-amber-600 dark:bg-amber-950 dark:text-amber-100"
    >
      <span className="min-w-0 flex-1">{t.editor.readOnly.banner(name)}</span>
      {action ?? (
        <Button data-testid="btn-copy-out" size="sm" disabled>
          {t.editor.readOnly.copyOut}
        </Button>
      )}
    </div>
  );
}
