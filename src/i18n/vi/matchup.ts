/** Strings still shared by the sim views (Freestyle trial, QB mode panel). */
export const matchup = {
  simError: 'Không chạy được mô phỏng',
  qb: {
    toggle: 'QB tự ném',
    toggleHelp:
      'Bạn làm QB: play chạy lại từ đầu, QB không tự ném. Bấm Q/W/E/R/T (hoặc click receiver) khi play đang chạy để ném cho receiver theo thứ tự đọc, đúng tại thời điểm bấm; hoặc chọn người nhận để QB ném lúc người đó open nhất.',
    title: 'QB tự ném',
    hint: 'Bấm Q/W/E/R/T để ném',
    clickHint: 'hoặc bấm vào receiver',
    keyLegend: 'Phím',
    rethrowHint:
      'Muốn đổi? Tua thanh thời gian, rồi bấm phím hoặc receiver khác: bóng được ném lại tại thời điểm đó.',
    target: 'Receiver',
    time: 'Thời điểm ném',
    score: 'Điểm đọc lúc ném',
    separation: 'Separation lúc ném',
    retry: 'Thử lại',
    exit: 'Thoát',
    bestHelp:
      'QB chờ và ném đúng lúc người này open nhất (separation lớn nhất khi bóng tới, còn trong tầm ném và phía trước LOS), rồi chạy lại từ đầu.',
    bestNone: 'Không có thời điểm ném hợp lệ cho người này',
    bestTime: (t: number, sep: number): string =>
      `Ném lúc open nhất: ${t.toFixed(2)} s (separation ${sep.toFixed(1)} yd khi bóng tới)`,
  },
} as const;
