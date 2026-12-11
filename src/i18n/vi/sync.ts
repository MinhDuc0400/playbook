/** Sync engine (FR-SYNC-06, FR-SYNC-07): names given to records it saves on a conflict. */
export const sync = {
  conflictSuffix: ' (xung đột)',
  ownCopySuffix: ' (bản của tôi)',
  settingsName: 'Cài đặt sân',
  status: {
    label: 'Trạng thái đồng bộ',
    synced: 'Đã đồng bộ',
    syncing: 'Đang đồng bộ',
    offlineEmpty: 'Offline',
    offline: (n: number): string => `Offline · ${n} thay đổi chờ`,
    error: 'Lỗi đồng bộ',
  },
  notice: {
    conflictCopy: (names: string): string => `Đã lưu bản xung đột: ${names}`,
    ownCopy: (names: string): string => `Đã lưu bản của bạn: ${names}`,
    rejected: (names: string): string => `Không đồng bộ được: ${names}`,
    spaceRemoved: (names: string): string => `Đã rời không gian: ${names}`,
    updateRequired: 'Có bản mới, tải lại để đồng bộ',
    dismiss: 'Đóng',
  },
} as const;
