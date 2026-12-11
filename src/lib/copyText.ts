/**
 * Copy a link for the user (invites FR-TEAM-02, shares FR-SHR-01): the clipboard when it works, else the field
 * holding the text is focused and selected so Ctrl+C (or ⌘C) copies it.
 */
export type CopyResult = 'copied' | 'fallback';

export async function copyText(text: string, field: HTMLInputElement | null): Promise<CopyResult> {
  try {
    await navigator.clipboard.writeText(text);
    return 'copied';
  } catch {
    field?.focus();
    field?.select();
    return 'fallback';
  }
}
