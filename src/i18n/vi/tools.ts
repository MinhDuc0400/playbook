/** Editor toolbar/tool strings (NFR-UX-04). Owned by T1.8. */
export const tools = {
  toolbar: 'Công cụ vẽ',
  select: 'Chọn',
  place: 'Đặt cầu thủ',
  route: 'Vẽ route',
  man: 'Man',
  zone: 'Zone',
  rush: 'Rush',
  motion: 'Motion',
  option: 'Option route',
  /** What each tool does, shown in the toolbar tooltip. */
  hints: {
    select: 'Chọn và kéo cầu thủ, điểm route. Kéo trên sân trống để chọn nhiều người.',
    place: 'Bấm lên sân để thêm cầu thủ mới.',
    route: 'Bấm một receiver, bấm từng điểm gãy, Enter hoặc double-click để xong. Shift khoá góc 45°.',
    man: 'Bấm một defender rồi bấm receiver để kèm người.',
    zone: 'Chọn một defender rồi bấm lên sân để vẽ vùng phủ. Enter hoặc double-click để xong.',
    rush: 'Bấm một defender để cho rush QB, bấm lại để bỏ.',
    motion: 'Bấm một cầu thủ (không phải QB), bấm từng điểm chạy trước snap, Enter để xong.',
    option: 'Bấm receiver, vẽ thân route rồi Enter, nhánh vs man rồi Enter, nhánh vs zone rồi Enter.',
  },
} as const;
