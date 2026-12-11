// games.mjs — the book of games the editor pages can manage. Edited by hand (there is no "create game" button).
// Imports nothing, so config files can read it without import cycles.
//
// game.sites   every web address of the game's cluster. A site with `module` is managed by that module (today: the
//              news split of 3qdc); a site without one is only listed so the overview can show it — no admin part.
//              Either `hosts` (a whole host name) or `path` (a folder of the main host).
// game.modules the parts switched on for this game, each with its own settings ({} = nothing to set).
//              'tin-tuc' may list `cats`: the sections this game's articles use (default: all of news-config CATS).
// Game ids: lowercase letters, digits and dashes, 2-24 characters, never digits only (so an id can never be mistaken for a
// year such as 2026 in an address).
export const GAME_ID_RE = /^(?![0-9]+$)[a-z0-9][a-z0-9-]{1,23}$/;

export const GAMES = [
  {
    id: '3qdc',
    name: '3Q Đại Chiến',
    logo: '/3qdc-vi/home/logo-3qdc.webp',
    sites: [
      { id: 'chinh', name: 'Trang chính', hint: '3qdc.wanmeivn.com — trang chủ, /tin-tuc', hosts: ['3qdc.wanmeivn.com'], module: 'tin-tuc' },
      { id: 'phu', name: 'Trang phụ', hint: '3qdaichien.wanmeivn.com', hosts: ['3qdaichien.wanmeivn.com'], module: 'tin-tuc' },
      { id: 'phieu', name: 'Trang sự kiện', hint: 'phieubengoan.3qdc.wanmeivn.com — người chơi tham gia sự kiện', hosts: ['phieubengoan.3qdc.wanmeivn.com'], module: null },
      { id: 'wiki', name: 'Wiki hướng dẫn', hint: '/wiki/', path: '/wiki/', module: null },
      { id: 'hoi-dap', name: 'Hỏi đáp', hint: '/hoi-dap/', path: '/hoi-dap/', module: null },
      { id: 'duyet', name: 'Duyệt thẻ (nội bộ)', hint: '/duyet/', path: '/duyet/', module: null },
      { id: 'privacy', name: 'Chính sách bảo mật', hint: '/privacy', path: '/privacy', module: null },
    ],
    modules: {
      'tin-tuc': {
        // artwork the article editor offers for covers and pictures
        imageLibrary: [
          '/3qdc-vi/home/anh-nen-slogan-vi.webp',
          '/3qdc-vi/home/tin-tuc-banner-1-vi.webp',
          '/3qdc-vi/home/tinh-nang-1-vi.webp',
          '/3qdc-vi/home/tinh-nang-2-vi.png',
          '/3qdc-vi/home/tinh-nang-3-vi.webp',
          '/3qdc-vi/home/tinh-nang-4-vi.png',
          '/3qdc-vi/home/tinh-nang-5-vi.png',
        ],
        uploadUrl: '/tin-tuc-anh',
        cats: ['thong-bao', 'su-kien', 'cam-nang'],
      },
      // background music: 3qdc's files stay in overrides/home/nhac (the home page reads that folder directly)
      'nhac': {},
      'dang-ky-som': {},
      'phieu-be-ngoan': {},
    },
  },
  {
    id: 'skystory',
    name: 'Thiên Không Kỳ Truyện',
    logo: '',
    // trang chủ tĩnh /srv/tkkt/site (Caddy chuyển /api/tin-tuc, /tin-tuc/*, /tin-tuc-anh/* về đây); game chơi web ở web.skystory.wanmeivn.com (VPS .23)
    sites: [
      { id: 'chinh', name: 'Trang chủ', hint: 'skystory.wanmeivn.com — trang chủ, tin tức', hosts: ['skystory.wanmeivn.com'], module: 'tin-tuc' },
      { id: 'game', name: 'Chơi trên web', hint: 'web.skystory.wanmeivn.com (VPS .23)', hosts: ['web.skystory.wanmeivn.com'], module: null },
    ],
    modules: {
      'tin-tuc': { imageLibrary: [], uploadUrl: '/tin-tuc-anh', cats: ['thong-bao', 'su-kien', 'cam-nang'] },
      // the songs are in data/games/skystory/nhac/bai; the home page reads them at /api/nhac (Caddy sends it here)
      'nhac': {},
    },
  },
  {
    id: 'hoanmythegioi',
    name: 'Tiên Ma Vô Giới',
    logo: '',
    // trang chủ tĩnh đặt ở máy .21 (/opt/tienmavogioi/trang-chu; nginx .21 chuyển các đường API về đây theo IP .40, Host tienmavogioi.com); khối Sự kiện đọc /api/tin-tuc?muc=su-kien (Caddy chuyển /api/tin-tuc, /tin-tuc-anh/* về
    // đây). Không có trang tin: sự kiện mở đọc ngay trên trang chủ. Bảng xếp hạng: Claude của một thành viên gửi lên qua MCP,
    // trang chủ đọc /api/bang-xep-hang (cũng Caddy chuyển về đây).
    sites: [
      { id: 'chinh', name: 'Trang chủ', hint: 'tienmavogioi.com (trang tĩnh đặt ở máy .21) — bảng Sự kiện, Bảng xếp hạng', hosts: ['tienmavogioi.com', 'www.tienmavogioi.com', 'hoanmythegioi.wanmeivn.com'], module: 'tin-tuc' },
    ],
    modules: {
      // Thư viện: trang tienmavogioi.com/thu-vien/ (đặt ở .21) đọc /api/tin-tuc?muc=thu-vien
      'tin-tuc': { imageLibrary: [], uploadUrl: '/tin-tuc-anh', cats: ['su-kien', 'thu-vien'] },
      'bang-xep-hang': {},
      'nhac': {}, // no default songs: the owner adds them
    },
  },
];

export const gameById = (id) => GAMES.find((g) => g.id === id) || null;
// the game a request belongs to, from its Host header; an unknown host is the main site of 3qdc (as it always was)
export function gameOfHost(host) {
  const h = String(host || '').toLowerCase().replace(/:\d+$/, '');
  return GAMES.find((g) => (g.sites || []).some((s) => (s.hosts || []).includes(h))) || gameById('3qdc');
}
