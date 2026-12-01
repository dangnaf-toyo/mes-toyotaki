/**
 * ============================================================================
 * supabase-client.js — Khởi tạo Supabase client dùng chung cho mọi trang tĩnh
 * (Giai đoạn "bỏ Google" — thay Apps Script làm giao diện).
 *
 * Cách dùng: nhúng supabase-js từ CDN TRƯỚC file này, rồi nhúng file này:
 *   <script src="https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.120.0/dist/umd/supabase.js"></script>
 *   <script src="../shared/supabase-client.js"></script>
 *
 * Sau đó dùng biến toàn cục `sb` (client) và các hàm `MesAuth.*` bên dưới.
 * ============================================================================
 */

// Production = đúng domain đang phục vụ xưởng (mes.toyotaki.vn; github.io cũ GitHub
// tự chuyển sang). Mọi hostname khác (staging trên Cloudflare Pages, mở file cục bộ,
// localhost khi dev) đều trỏ vào Supabase project staging — không bao giờ vô tình
// đụng dữ liệu thật.
const PROD_HOSTNAMES = ['mes.toyotaki.vn', 'dangnaf-toyo.github.io'];
const IS_PROD = PROD_HOSTNAMES.includes(location.hostname);

const SUPABASE_URL = IS_PROD
  ? 'https://fgghikpzcxjqzahfiiil.supabase.co'
  : 'https://jcjbleugnclzsghfpmvk.supabase.co';

const SUPABASE_ANON_KEY = IS_PROD
  ? 'sb_publishable_WWugFHNNGGQPWZRsMxGyVA_YpsL4v3v'
  : 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImpjamJsZXVnbmNsenNnaGZwbXZrIiwicm9sZSI6ImFub24iLCJpYXQiOjE3ODg4NjU1MTEsImV4cCI6MjEwNDQ0MTUxMX0.8xSvNyRGAAP_r2or4G2DK-bVj1IT5tMwzPKoi00tI0w';

const IS_STAGING = !IS_PROD;

/**
 * T246 — báo lỗi ngắn gọn bằng tiếng Việt, dùng chung MỌI trang.
 * MesLoi.gon(err) nhận lỗi Supabase / Error / chuỗi → câu ngắn cho người dùng.
 * Lỗi kỹ thuật hay gặp (hết phiên / thiếu quyền, mất mạng, máy chủ quá lâu, DB chưa cập nhật)
 * được đổi sang tiếng Việt; lỗi nghiệp vụ (hàm DB tự báo bằng tiếng Việt) giữ nguyên.
 * MesLoi.chiTiet(err) = câu gốc tiếng Anh (để hiện ở mục "Chi tiết kỹ thuật" nếu trang có).
 */
const MesLoi = {
  QUYEN: 'Phiên đăng nhập hết hạn hoặc bạn chưa có quyền. Hãy đăng nhập lại.',
  MANG: 'Mất kết nối mạng. Kiểm tra wifi rồi thử lại.',
  CHAM: 'Máy chủ xử lý quá lâu. Hãy thử lại.',
  THIEU: 'Hệ thống chưa cập nhật xong chức năng này. Báo quản trị viên.',
  /** Trả câu tiếng Việt nếu là lỗi kỹ thuật đã biết, ngược lại null. */
  dich(msg, code) {
    const m = String(msg || ''), c = String(code || '');
    if (c === '42501' || c === 'PGRST301' || /permission denied|row-level security|JWT expired|invalid JWT|not authorized|not authenticated/i.test(m)) return this.QUYEN;
    if (/Failed to fetch|NetworkError|Load failed|network request failed|ERR_INTERNET/i.test(m)) return this.MANG;
    if (c === '57014' || /statement timeout|canceling statement/i.test(m)) return this.CHAM;
    return null;
  },
  gon(err) {
    if (err == null) return 'Có lỗi xảy ra. Hãy thử lại.';
    const m = typeof err === 'string' ? err : (err.message || err.error_description || err.error || String(err));
    const c = String((err && err.code) || '');
    if (c === 'PGRST202' || c === 'PGRST205' || c === '42883' || c === '42P01' || /Could not find the (function|table)|schema cache/i.test(m)) return this.THIEU;
    return this.dich(m, c) || m;
  },
  /** true nếu câu này là câu đã dịch ở trên (trang có bộ dịch riêng thì giữ nguyên, không dịch lần 2). */
  daDich(msg) { return [this.QUYEN, this.MANG, this.CHAM, this.THIEU].includes(String(msg || '')); },
  chiTiet(err) {
    if (err == null || typeof err === 'string') return err || '';
    return err.details && /^\[goc\] /.test(err.details) ? err.details.slice(6) : (err.message || '');
  },
};

// Mọi lời gọi bảng / hàm DB (/rest/v1) đi qua đây: lỗi kỹ thuật đã biết được đổi `message`
// (hết phiên / thiếu quyền, mất mạng, quá thời gian) sang tiếng Việt ngay từ gốc (trang nào cũng hiện `error.message` nên không phải sửa từng trang);
// câu gốc giữ ở `details` (tiền tố "[goc] "), `code` giữ nguyên.
async function mesFetch(input, init) {
  const url = typeof input === 'string' ? input : (input && input.url) || '';
  const laRest = url.indexOf('/rest/v1/') >= 0;
  let res;
  try {
    res = await fetch(input, init);
  } catch (e) {
    if (laRest && e && e.name !== 'AbortError' && MesLoi.dich(e.message)) {
      const e2 = new TypeError(MesLoi.MANG); e2.cause = e; throw e2;
    }
    throw e;
  }
  if (!laRest || res.ok) return res;
  try {
    const body = await res.clone().json();
    const vi = body && typeof body === 'object' && !Array.isArray(body) ? MesLoi.dich(body.message, body.code) : null;
    if (!vi) return res;
    body.details = body.details || ('[goc] ' + body.message);
    body.message = vi;
    const headers = new Headers(res.headers);
    headers.delete('content-length'); headers.delete('content-encoding');
    return new Response(JSON.stringify(body), { status: res.status, statusText: res.statusText, headers });
  } catch (e) { return res; }
}

const sb = supabase.createClient(SUPABASE_URL, SUPABASE_ANON_KEY, { global: { fetch: mesFetch } });

// Cổng đăng nhập chung: MỌI trang nạp file này đều phải đăng nhập mới được xem.
// Ẩn trang ngay, chưa có phiên → chuyển sang login (giữ returnTo); có phiên → hiện.
// Lỗi mạng khi làm mới phiên (wifi xưởng chập chờn) → vẫn hiện trang, không đá ra login.
(function () {
  const loginUrl = new URL('login.html', document.currentScript.src);
  // Staging (Cloudflare) bỏ đuôi .html trên URL → so sánh không đuôi, tránh lặp chuyển hướng.
  const boDuoi = (p) => p.replace(/\.html$/, '');
  if (boDuoi(location.pathname) === boDuoi(loginUrl.pathname)) return;
  const html = document.documentElement;
  html.style.visibility = 'hidden';
  sb.auth.getSession().then(({ data, error }) => {
    if (!data.session && !error) {
      location.replace(loginUrl.pathname + '?returnTo=' + encodeURIComponent(location.href));
      return;
    }
    html.style.visibility = '';
  }, () => { html.style.visibility = ''; });
})();

/** Header cho fetch() thẳng vào REST API: mang token phiên đăng nhập (anon không còn quyền đọc bảng). */
async function sbHeaders() {
  const { data } = await sb.auth.getSession();
  const token = data.session ? data.session.access_token : SUPABASE_ANON_KEY;
  return { apikey: SUPABASE_ANON_KEY, Authorization: 'Bearer ' + token };
}

/**
 * Supabase trả TỐI ĐA 1000 dòng mỗi lần và không báo lỗi khi cắt → bảng lớn phải lấy từng trang.
 * sbTaiHet(mk): mk() tạo truy vấn MỚI mỗi lần gọi, có .order() theo khoá duy nhất (để các trang
 * không trùng/sót). Trả { data, error } như truy vấn thường — thay được trực tiếp `await q`.
 */
async function sbTaiHet(mk) {
  const data = [];
  for (let off = 0; ; off += 1000) {
    const r = await mk().range(off, off + 999);
    if (r.error) return { data: null, error: r.error };
    data.push(...(r.data || []));
    if (!r.data || r.data.length < 1000) return { data, error: null };
  }
}
/**
 * Lọc .in() với danh sách dài (vd hàng trăm mã tem): chia lô để URL không quá dài, gộp kết quả.
 * mk(lo) trả truy vấn cho 1 lô (≤ 150 phần tử); mỗi lô cũng lấy hết trang. Trả { data, error }.
 */
async function sbTaiTheoLo(ds, mk, lo = 150) {
  const data = [];
  for (let i = 0; i < ds.length; i += lo) {
    const r = await sbTaiHet(() => mk(ds.slice(i, i + lo)));
    if (r.error) return r;
    data.push(...r.data);
  }
  return { data, error: null };
}

const MesAuth = {
  /** Trả về session hiện tại (null nếu chưa đăng nhập). */
  async getSession() {
    const { data } = await sb.auth.getSession();
    return data.session;
  },

  /**
   * Bắt buộc đăng nhập mới cho xem trang — gọi ở đầu mỗi trang cần ghi dữ liệu.
   * Nếu chưa đăng nhập, chuyển hướng sang trang login (giữ nguyên URL hiện tại
   * để quay lại sau khi đăng nhập xong).
   * @returns {Promise<object>} session — chỉ resolve khi đã đăng nhập.
   */
  async requireAuth() {
    const session = await this.getSession();
    if (!session) {
      const returnTo = encodeURIComponent(window.location.href);
      window.location.href = 'shared/login.html?returnTo=' + returnTo;
      return new Promise(() => {}); // treo lại, trang đang chuyển hướng
    }
    return session;
  },

  async signOut() {
    // scope 'local': chỉ đăng xuất trình duyệt này. Mặc định 'global' thu hồi
    // phiên của cùng tài khoản trên MỌI máy (trạm quét dùng chung tài khoản
    // bị văng ra giữa ca → RPC chạy như anon → "permission denied").
    await sb.auth.signOut({ scope: 'local' });
    window.location.href = 'shared/login.html';
  },

  /** Tên hiển thị của user hiện tại (email, hoặc rỗng nếu chưa đăng nhập). */
  async getCurrentUserEmail() {
    const session = await this.getSession();
    return session ? session.user.email : null;
  },

  /**
   * "Mã NV_Tên NV" của user hiện tại — dùng ở MỌI nơi hiển thị/ghi "ai đã
   * thao tác" (last_updated_by, người kiểm IPQC, người duyệt KHSX...) THAY
   * VÌ email — tài khoản công nhân đăng nhập bằng mã NV có email nội bộ tự
   * sinh dạng nvXXX@mes.local, không có ý nghĩa để hiển thị. Trả về null
   * nếu chưa đăng nhập; fallback về username/full_name riêng lẻ hoặc email
   * nếu tài khoản chưa khai đủ 2 trường. Cache theo user_id trong phiên
   * trang để khỏi query lại mỗi lần gọi.
   */
  /**
   * Dòng user_roles của người đang đăng nhập (role, username, full_name, email,
   * bo_phan_phu_trach, chuc_danh) — tra 1 LẦN mỗi trang: cache bằng Promise
   * nên navbar + trang gọi đồng thời cũng chỉ 1 lượt mạng (T413). Trả null nếu
   * chưa đăng nhập / chưa có dòng / lỗi (lỗi thì bỏ cache để lần sau thử lại).
   */
  async getMyRow() {
    const session = await this.getSession();
    if (!session) return null;
    const uid = session.user.id;
    if (!this._rowCache || this._rowCache.userId !== uid) {
      const p = sb.from('user_roles')
        .select('user_id,email,full_name,role,username,bo_phan_phu_trach,chuc_danh')
        .eq('user_id', uid).maybeSingle()
        .then(({ data, error }) => {
          if (error) { if (this._rowCache && this._rowCache.p === p) this._rowCache = null; return null; }
          return data || null;
        });
      this._rowCache = { userId: uid, p };
    }
    return this._rowCache.p;
  },

  async getCurrentUserIdentity() {
    const session = await this.getSession();
    if (!session) return null;
    if (this._identityCache && this._identityCache.userId === session.user.id) return this._identityCache.text;
    const data = await this.getMyRow();
    const username = data && data.username ? data.username.trim() : '';
    const fullName = data && data.full_name ? data.full_name.trim() : '';
    const text = (username && fullName) ? (username + '_' + fullName)
      : (username || fullName || (data && data.email) || session.user.email);
    this._identityCache = { userId: session.user.id, text };
    return text;
  },

  /**
   * Tự đổi mật khẩu của tài khoản đang đăng nhập — xác minh mật khẩu cũ bằng
   * cách đăng nhập lại (Supabase không có API kiểm mật khẩu riêng), rồi cập
   * nhật mật khẩu mới. Ném lỗi (throw) nếu mật khẩu cũ sai hoặc mật khẩu mới
   * không hợp lệ — gọi nơi dùng tự bắt try/catch để hiện thông báo.
   */
  async changePassword(oldPassword, newPassword) {
    const session = await this.getSession();
    if (!session) throw new Error('Chưa đăng nhập');
    const { error: verifyErr } = await sb.auth.signInWithPassword({ email: session.user.email, password: oldPassword });
    if (verifyErr) throw new Error('Mật khẩu hiện tại không đúng');
    const { error: updErr } = await sb.auth.updateUser({ password: newPassword });
    if (updErr) throw new Error(updErr.message);
  },
};
