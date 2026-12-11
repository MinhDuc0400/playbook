/** Account menu: Google sign-in and sign-out (FR-ACC-01, FR-ACC-02); first sign-in on a device. */
export const account = {
  signIn: 'Đăng nhập bằng Google',
  signOut: 'Đăng xuất',
  offline: 'Ngoại tuyến',
  avatarAlt: 'Ảnh đại diện',
  label: 'Tài khoản',
  signOutConfirm: {
    title: 'Đăng xuất',
    message: (n: number) => `Còn ${n} thay đổi chưa đồng bộ. Đăng xuất và bỏ chúng?`,
    confirm: 'Đăng xuất và bỏ thay đổi',
    cancel: 'Hủy',
  },
  signOutFailed: 'Không đăng xuất được. Thử lại sau.',
  mergeLocal: {
    title: 'Dữ liệu trên máy này',
    message:
      'Tài khoản của bạn đã có dữ liệu. Gộp playbook trên máy này vào tài khoản, hay bỏ nó (dữ liệu trên máy vẫn được giữ, chỉ không đưa vào tài khoản)?',
    merge: 'Gộp dữ liệu trên máy này vào tài khoản',
    drop: 'Bỏ dữ liệu trên máy này',
    failed: 'Không thể chuyển dữ liệu lúc này (có thể đang ngoại tuyến). Thử lại sau.',
  },
} as const;
