/** Share links (FR-SHR-01..03): the share dialog and the lists of my links. */
export const share = {
  button: 'Chia sẻ link',
  needOnline: 'Cần đăng nhập và có mạng',
  nPlays: (n: number): string => `${n} play`,
  untitledInstall: 'Install',
  dialog: {
    title: 'Chia sẻ link',
    name: 'Tên link',
    nameInvalid: 'Tên link cần từ 1 đến 100 ký tự.',
    tooMany: 'Một link chứa tối đa 500 play. Hãy bỏ bớt play đã chọn.',
    notesWarning: 'Ghi chú sẽ hiện trong link',
    privacy:
      'Ai có link đều xem được (chỉ xem, không cần tài khoản). Link không bao giờ có tên hay chỉ số cầu thủ.',
    create: 'Tạo link',
    url: 'Link chia sẻ',
    copy: 'Sao chép',
    copied: 'Đã sao chép',
    copyFallback: 'Không sao chép tự động được. Link đã được chọn, hãy nhấn Ctrl+C (hoặc ⌘C).',
    close: 'Đóng',
    cancel: 'Hủy',
  },
  list: {
    title: 'Link chia sẻ của tôi',
    loading: 'Đang tải link…',
    empty: 'Chưa có link chia sẻ nào.',
    onlyMine: 'Chỉ hiện các link do bạn tạo trong đội này.',
    kindInstall: 'Install',
    created: (date: string): string => `Tạo ngày ${date}`,
    revoke: 'Thu hồi',
  },
  revokeConfirm: {
    title: 'Thu hồi link',
    message: (title: string): string => `Thu hồi link "${title}"? Người có link sẽ không xem được nữa.`,
    confirm: 'Thu hồi link',
    cancel: 'Hủy',
  },
  errors: {
    offline: 'Không có mạng. Thử lại khi có kết nối.',
    unauthorized: 'Phiên đăng nhập đã hết. Hãy đăng nhập lại.',
    notSynced:
      'Không tạo được link: có mục chưa được đồng bộ lên máy chủ, đã bị xóa, hoặc quá 500 mục. Đợi đồng bộ xong rồi thử lại.',
    forbidden: 'Bạn không có quyền làm việc này.',
    spaceNotFound: 'Không tìm thấy không gian này (có thể bạn không còn là thành viên).',
    shareNotFound: 'Không tìm thấy link (có thể đã bị thu hồi hoặc bạn không còn trong đội).',
    gone: 'Link đã bị thu hồi.',
    generic: 'Có lỗi xảy ra. Thử lại sau.',
  },
} as const;
