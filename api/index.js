const crypto = require('crypto');

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

const MIXIN_KEY_ENC_TAB = [
  46, 47, 18, 2, 53, 8, 23, 32, 15, 50, 10, 31, 58, 3, 45, 35,
  27, 43, 5, 49, 33, 9, 42, 19, 29, 28, 14, 39, 12, 38, 41, 13,
  37, 48, 7, 16, 24, 55, 40, 61, 26, 17, 0, 1, 60, 51, 30, 4,
  22, 25, 54, 21, 56, 59, 6, 63, 57, 62, 11, 36, 20, 34, 44, 52
];

let WC = { k: '', t: 0 };

function md5(s) {
  return crypto.createHash('md5').update(s, 'utf8').digest('hex');
}

function pickKey(u) {
  return String(u || '').split('/').pop().split('.')[0];
}

function mixinKey(orig) {
  let o = '';
  for (let i = 0; i < 32; i++) o += orig[MIXIN_KEY_ENC_TAB[i]];
  return o;
}

function hdr(cookie) {
  return {
    'User-Agent': UA,
    'Referer': 'https://www.bilibili.com/',
    'Origin': 'https://www.bilibili.com',
    'Accept': 'application/json, text/plain, */*',
    'Accept-Language': 'zh-CN,zh;q=0.9',
    'Cookie': 'SESSDATA=' + (cookie || '')
  };
}

async function wbi(cookie) {
  if (WC.k && Date.now() - WC.t < 600000) return WC.k;
  const r = await fetch('https://api.bilibili.com/x/web-interface/nav', { headers: hdr(cookie) });
  const j = await r.json();
  if (!j || !j.data || !j.data.wbi_img) throw new Error('WBI key 失败 code=' + (j && j.code));
  WC.k = mixinKey(pickKey(j.data.wbi_img.img_url) + pickKey(j.data.wbi_img.sub_url));
  WC.t = Date.now();
  return WC.k;
}

function sign(p, mk) {
  const o = Object.assign({}, p, { wts: Math.floor(Date.now() / 1000) });
  const q = Object.keys(o).sort().map(function (k) {
    return encodeURIComponent(k) + '=' + encodeURIComponent(String(o[k]).replace(/[!'()*]/g, ''));
  }).join('&');
  return q + '&w_rid=' + md5(q + mk);
}

const QN = [
  [127, '超清 8K', '7680x4320', 1],
  [126, '杜比视界', '3840x2160', 1],
  [125, 'HDR 真彩', '3840x2160', 1],
  [120, '超清 4K', '3840x2160', 1],
  [116, '高清 1080P60', '1920x1080', 1],
  [112, '高清 1080P+', '1920x1080', 1],
  [80, '高清 1080P', '1920x1080', 0],
  [74, '高清 720P60', '1280x720', 1],
  [64, '高清 720P', '1280x720', 0],
  [32, '清晰 480P', '852x480', 0],
  [16, '流畅 360P', '640x360', 0]
];

async function vinfo(cookie, bvid) {
  const r = await fetch('https://api.bilibili.com/x/web-interface/view?bvid=' + encodeURIComponent(bvid), { headers: hdr(cookie) });
  const j = await r.json();
  if (!j || j.code !== 0 || !j.data) throw new Error('视频信息失败: ' + ((j && j.message) || ''));
  const d = j.data;
  return {
    bvid: d.bvid,
    avid: String(d.aid),
    cid: String(d.cid),
    title: d.title,
    cover: d.pic,
    duration: d.duration,
    owner: d.owner && d.owner.name,
    ownerMid: d.owner && d.owner.mid ? String(d.owner.mid) : '',
    ownerFace: d.owner && d.owner.face
  };
}

async function purl(cookie, v, qn) {
  const mk = await wbi(cookie);
  const q = sign({ bvid: v.bvid, cid: v.cid, qn: qn || 127, fnval: 4048, fnver: 0, fourk: 1, platform: 'pc' }, mk);
  const r = await fetch('https://api.bilibili.com/x/player/wbi/playurl?' + q, { headers: hdr(cookie) });
  return await r.json();
}

function pickUrl(e) {
  const a = [].concat(e && e.base_url ? [e.base_url] : [], (e && e.backup_url) || []).filter(Boolean);
  const g = a.find(function (u) {
    return u.indexOf(':8082/') < 0 && u.indexOf('mcdn') < 0 &&
           u.indexOf('szbdyd') < 0 && u.indexOf('mountaintoys') < 0;
  });
  return g || a[0] || '';
}

function pick(dash, qn) {
  const vs = (dash && dash.video) || [];
  const as = (dash && dash.audio) || [];
  let video = vs.find(function (x) { return Number(x.id) === Number(qn); });
  if (!video && vs.length) video = vs.slice().sort(function (a, b) { return Number(b.id) - Number(a.id); })[0];
  const audio = as.slice().sort(function (a, b) { return (b.bandwidth || 0) - (a.bandwidth || 0); })[0];
  return { video: video, audio: audio };
}

async function getUrls(cookie, bvid, qn) {
  const v = await vinfo(cookie, bvid);
  const j = await purl(cookie, v, qn);
  const h = (j && (j.data || j.result)) || {};
  if (!h.dash) throw new Error('无 dash 流 code=' + (j && j.code) + ' ' + ((j && j.message) || ''));
  const p = pick(h.dash, qn);
  if (!p.video) throw new Error('无可用流');
  return {
    ok: true,
    videoUrl: pickUrl(p.video),
    audioUrl: p.audio ? pickUrl(p.audio) : '',
    quality: Number(p.video.id),
    resolution: (p.video.width || 0) + 'x' + (p.video.height || 0),
    kbps: Math.round((p.video.bandwidth || 0) / 1000),
    codec: p.video.codecid,
    title: v.title || '',
    bvid: v.bvid,
    qn: qn,
    info: { bvid: v.bvid, title: v.title, cover: v.cover, owner: v.owner }
  };
}

async function tiers(cookie, v) {
  const j = await purl(cookie, v, 127);
  const h = (j && (j.data || j.result)) || {};
  const acc = Array.isArray(h.accept_quality) ? h.accept_quality.map(Number) : [];
  const real = new Set(((h.dash && h.dash.video) || []).map(function (x) { return Number(x.id); }));
  const out = [];
  for (const row of QN) {
    const qn = row[0], declared = acc.includes(qn), avail = real.has(qn);
    if (!declared && !avail) continue;
    out.push({
      qn: qn,
      name: row[1],
      res: row[2],
      vipOnly: row[3] === 1,
      declared: declared,
      available: avail,
      reason: avail ? '' : (declared ? '需要更高账号权限' : '该视频无此档位')
    });
  }
  return out;
}

function J(res, st, o) {
  res.statusCode = st || 200;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Cache-Control', 'no-store');
  res.end(JSON.stringify(o));
}

module.exports = async function (req, res) {
  const u = new URL(req.url, 'http://127.0.0.1');
  const p = u.pathname;

  const TOKEN = String(process.env.SHARE_TOKEN || '').trim().toUpperCase();
  const SESS = String(process.env.SESSDATA || '').trim();

  try {
    if (p === '/' || p === '/ping' || p === '/api/ping') {
      const o = {
        ok: true,
        hasToken: !!TOKEN,
        hasSessdata: !!SESS,
        time: new Date().toISOString()
      };

      if (SESS) {
        try {
          const r = await fetch('https://api.bilibili.com/x/web-interface/nav', { headers: hdr(SESS) });
          const t = await r.text();
          try {
            const j = JSON.parse(t);
            o.bili = {
              code: j.code,
              message: j.message || '',
              login: !!(j.data && j.data.isLogin),
              vip: !!(j.data && j.data.vipStatus === 1),
              uname: (j && j.data && j.data.uname) || ''
            };
          } catch (e) {
            o.bili = {
              notJson: true,
              status: r.status,
              ctype: r.headers.get('content-type'),
              head: t.slice(0, 200)
            };
          }
        } catch (e) {
          o.bili = { error: String((e && e.message) || e) };
        }
      }

      return J(res, 200, o);
    }

    const tk = String(u.searchParams.get('token') || '').trim().toUpperCase();
    if (!TOKEN) return J(res, 500, { ok: false, error: '未设置 SHARE_TOKEN' });
    if (!SESS) return J(res, 500, { ok: false, error: '未设置 SESSDATA' });
    if (tk !== TOKEN) return J(res, 403, { ok: false, error: '令牌不正确' });

    const bvid = String(u.searchParams.get('bvid') || '').trim();
    if (!bvid) return J(res, 400, { ok: false, error: '缺少 bvid' });

    if (p === '/api/share/info') {
      const info = await vinfo(SESS, bvid);
      return J(res, 200, { ok: true, info: info, tiers: await tiers(SESS, info) });
    }

    if (p === '/api/share/playurl') {
      return J(res, 200, await getUrls(SESS, bvid, Number(u.searchParams.get('qn') || 0)));
    }

    return J(res, 404, { ok: false, error: '未知路径 ' + p });

  } catch (e) {
    return J(res, 200, { ok: false, error: String((e && e.message) || e) });
  }
};
