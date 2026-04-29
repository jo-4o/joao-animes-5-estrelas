const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const os = require('os');
const { spawnSync } = require('child_process');
const initSqlJs = require('sql.js');

const PORT = process.env.PORT || 4321;
const HOST = '127.0.0.1';

const DEFAULT_USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:109.0) Gecko/20100101 Firefox/121.0';
const ALLANIME_REFERER = 'https://allmanga.to';
const ALLANIME_BASE = 'allanime.day';
const ALLANIME_API = `https://api.${ALLANIME_BASE}`;
const ALLANIME_KEY = crypto
  .createHash('sha256')
  .update('Xot36i3lK3:v1')
  .digest();
let upstreamCookie = '';
let cookieSource = 'none';
let upstreamUserAgent = DEFAULT_USER_AGENT;
let userAgentSource = 'default';
let sqlEnginePromise;

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.svg': 'image/svg+xml',
};

function sendJson(res, statusCode, payload) {
  const data = JSON.stringify(payload);
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  res.end(data);
}

function sendFile(res, filePath) {
  const ext = path.extname(filePath);
  const type = MIME_TYPES[ext] || 'application/octet-stream';

  fs.readFile(filePath, (err, data) => {
    if (err) {
      sendJson(res, 404, { error: 'Not found' });
      return;
    }

    res.writeHead(200, {
      'Content-Type': type,
      'Cache-Control': 'no-store',
    });
    res.end(data);
  });
}

async function getSqlEngine() {
  if (!sqlEnginePromise) {
    sqlEnginePromise = initSqlJs();
  }
  return sqlEnginePromise;
}

function cookieHeaderToMap(header) {
  const map = new Map();
  if (!header) {
    return map;
  }

  header
    .split(';')
    .map((part) => part.trim())
    .filter(Boolean)
    .forEach((part) => {
      const idx = part.indexOf('=');
      if (idx <= 0) {
        return;
      }
      const key = part.slice(0, idx).trim();
      const value = part.slice(idx + 1).trim();
      if (key) {
        map.set(key, value);
      }
    });

  return map;
}

function mergeSetCookieFromResponse(response) {
  const getSetCookie = response?.headers?.getSetCookie;
  const setCookieList = typeof getSetCookie === 'function' ? getSetCookie.call(response.headers) : [];
  if (!setCookieList || !setCookieList.length) {
    return;
  }

  const map = cookieHeaderToMap(upstreamCookie);

  for (const line of setCookieList) {
    const firstPart = String(line || '').split(';')[0] || '';
    const idx = firstPart.indexOf('=');
    if (idx <= 0) {
      continue;
    }

    const key = firstPart.slice(0, idx).trim();
    const value = firstPart.slice(idx + 1).trim();
    if (!key) {
      continue;
    }

    map.set(key, value);
  }

  upstreamCookie = [...map.entries()].map(([k, v]) => `${k}=${v}`).join('; ');
}

async function fetchJson(url, options = {}) {
  const response = await fetch(url, options);
  mergeSetCookieFromResponse(response);
  if (!response.ok) {
    throw new Error(`Request failed (${response.status})`);
  }
  return response.json();
}

async function fetchText(url, options = {}) {
  const response = await fetch(url, options);
  mergeSetCookieFromResponse(response);
  if (!response.ok) {
    throw new Error(`Request failed (${response.status})`);
  }
  return response.text();
}

function buildUpstreamHeaders(extra = {}) {
  const headers = {
    Referer: ALLANIME_REFERER,
    'User-Agent': upstreamUserAgent,
    ...extra,
  };

  if (upstreamCookie) {
    headers.Cookie = upstreamCookie;
  }

  return headers;
}

function dpapiUnprotect(inputBuffer) {
  const script = [
    'Add-Type -AssemblyName System.Security;',
    '$b64=[Console]::In.ReadToEnd();',
    '$in=[Convert]::FromBase64String($b64);',
    '$out=[System.Security.Cryptography.ProtectedData]::Unprotect($in,$null,[System.Security.Cryptography.DataProtectionScope]::CurrentUser);',
    '[Console]::Out.Write([Convert]::ToBase64String($out));',
  ].join('');

  const proc = spawnSync('powershell', ['-NoProfile', '-NonInteractive', '-Command', script], {
    encoding: 'utf8',
    input: inputBuffer.toString('base64'),
  });

  if (proc.status !== 0) {
    throw new Error((proc.stderr || 'Unable to decrypt cookie with DPAPI').trim());
  }

  return Buffer.from((proc.stdout || '').trim(), 'base64');
}

function getBrowserUserDataDir(browser) {
  const localAppData = process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local');
  const appData = process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming');

  if (browser === 'firefox') {
    return path.join(appData, 'Mozilla', 'Firefox', 'Profiles');
  }

  if (browser === 'edge') {
    return path.join(localAppData, 'Microsoft', 'Edge', 'User Data');
  }

  return path.join(localAppData, 'Google', 'Chrome', 'User Data');
}

function getProfileDirectories(userDataDir) {
  const children = fs.readdirSync(userDataDir, { withFileTypes: true });
  const profiles = children
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .filter((name) => name === 'Default' || /^Profile\s+\d+$/i.test(name));

  return profiles.map((name) => path.join(userDataDir, name));
}

function getFirefoxProfileDirectories(userDataDir) {
  const children = fs.readdirSync(userDataDir, { withFileTypes: true });
  return children
    .filter((entry) => entry.isDirectory())
    .map((entry) => path.join(userDataDir, entry.name));
}

function getChromiumMasterKey(userDataDir) {
  const localStatePath = path.join(userDataDir, 'Local State');
  const localState = JSON.parse(fs.readFileSync(localStatePath, 'utf8'));
  const encryptedKeyB64 = localState?.os_crypt?.encrypted_key;

  if (!encryptedKeyB64) {
    throw new Error('Browser master key not found in Local State');
  }

  const encryptedKey = Buffer.from(encryptedKeyB64, 'base64');
  const dpapiBlob = encryptedKey.subarray(5);
  return dpapiUnprotect(dpapiBlob);
}

function decryptChromiumCookie(encryptedValue, masterKey) {
  if (!encryptedValue || !encryptedValue.length) {
    return '';
  }

  const prefix = encryptedValue.subarray(0, 3).toString('utf8');
  if (prefix === 'v10' || prefix === 'v11') {
    const nonce = encryptedValue.subarray(3, 15);
    const cipherTag = encryptedValue.subarray(15);
    const ciphertext = cipherTag.subarray(0, cipherTag.length - 16);
    const authTag = cipherTag.subarray(cipherTag.length - 16);
    const decipher = crypto.createDecipheriv('aes-256-gcm', masterKey, nonce);
    decipher.setAuthTag(authTag);
    return Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString('utf8');
  }

  return dpapiUnprotect(encryptedValue).toString('utf8');
}

async function readCookiesFromDb(dbPath) {
  const SQL = await getSqlEngine();
  const tempDb = path.join(os.tmpdir(), `ani-cli-cookies-${Date.now()}-${Math.random().toString(16).slice(2)}.db`);

  fs.copyFileSync(dbPath, tempDb);
  const dbBuffer = fs.readFileSync(tempDb);

  let db;
  try {
    db = new SQL.Database(dbBuffer);
    const result = db.exec(
      "SELECT host_key, name, value, encrypted_value FROM cookies WHERE host_key LIKE '%allmanga.to%' OR host_key LIKE '%allanime.day%' OR host_key LIKE '%api.allanime.day%'"
    );
    if (!result.length) {
      return [];
    }

    const rows = result[0].values;
    return rows.map((row) => ({
      hostKey: String(row[0] || ''),
      name: String(row[1] || ''),
      value: String(row[2] || ''),
      encryptedValue: row[3],
    }));
  } finally {
    if (db) {
      db.close();
    }
    fs.rmSync(tempDb, { force: true });
  }
}

async function importCookiesFromBrowser(browser) {
  if (process.platform !== 'win32') {
    throw new Error('Automatic browser cookie import is currently implemented for Windows only.');
  }

  const browserId = browser === 'edge' ? 'edge' : browser === 'firefox' ? 'firefox' : 'chrome';
  const userDataDir = getBrowserUserDataDir(browserId);
  if (!fs.existsSync(userDataDir)) {
    throw new Error(`${browserId} user data folder not found`);
  }

  const isFirefox = browserId === 'firefox';
  const masterKey = isFirefox ? null : getChromiumMasterKey(userDataDir);
  const profiles = isFirefox ? getFirefoxProfileDirectories(userDataDir) : getProfileDirectories(userDataDir);
  const cookiesByName = new Map();
  let scannedProfiles = 0;

  for (const profileDir of profiles) {
    const dbPath = isFirefox
      ? path.join(profileDir, 'cookies.sqlite')
      : path.join(profileDir, 'Network', 'Cookies');
    if (!fs.existsSync(dbPath)) {
      continue;
    }

    scannedProfiles += 1;
    const rows = isFirefox
      ? await (async () => {
          const SQL = await getSqlEngine();
          const tempDb = path.join(
            os.tmpdir(),
            `ani-cli-ff-cookies-${Date.now()}-${Math.random().toString(16).slice(2)}.db`
          );

          fs.copyFileSync(dbPath, tempDb);
          const dbBuffer = fs.readFileSync(tempDb);

          let db;
          try {
            db = new SQL.Database(dbBuffer);
            const result = db.exec(
              "SELECT host, name, value FROM moz_cookies WHERE host LIKE '%allmanga.to%' OR host LIKE '%allanime.day%'"
            );
            if (!result.length) {
              return [];
            }

            return result[0].values.map((row) => ({
              hostKey: String(row[0] || ''),
              name: String(row[1] || ''),
              value: String(row[2] || ''),
              encryptedValue: null,
            }));
          } finally {
            if (db) {
              db.close();
            }
            fs.rmSync(tempDb, { force: true });
          }
        })()
      : await readCookiesFromDb(dbPath);

    for (const row of rows) {
      if (!row.name) {
        continue;
      }

      let cookieValue = row.value;
      if (!isFirefox && !cookieValue && row.encryptedValue && row.encryptedValue.length) {
        try {
          cookieValue = decryptChromiumCookie(Buffer.from(row.encryptedValue), masterKey);
        } catch {
          cookieValue = '';
        }
      }

      if (cookieValue) {
        cookiesByName.set(row.name, cookieValue);
      }
    }
  }

  if (!scannedProfiles) {
    throw new Error(`No browser profiles found for ${browserId}`);
  }

  const cookieHeader = [...cookiesByName.entries()]
    .map(([name, value]) => `${name}=${value}`)
    .join('; ');

  if (!cookieHeader) {
    throw new Error(
      `No allmanga/allanime cookies found in ${browserId}. Open the site in ${browserId}, complete captcha/login if needed, then retry.`
    );
  }

  upstreamCookie = cookieHeader;
  cookieSource = `import:${browserId}`;
  return {
    browser: browserId,
    cookieCount: cookiesByName.size,
    scannedProfiles,
  };
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    let raw = '';

    req.on('data', (chunk) => {
      raw += chunk;
      if (raw.length > 1024 * 1024) {
        reject(new Error('Payload too large'));
      }
    });

    req.on('end', () => {
      if (!raw.trim()) {
        resolve({});
        return;
      }

      try {
        resolve(JSON.parse(raw));
      } catch {
        reject(new Error('Invalid JSON payload'));
      }
    });

    req.on('error', () => reject(new Error('Request stream error')));
  });
}

function decodeSourceId(encoded) {
  const map = {
    '79': 'A',
    '7a': 'B',
    '7b': 'C',
    '7c': 'D',
    '7d': 'E',
    '7e': 'F',
    '7f': 'G',
    '70': 'H',
    '71': 'I',
    '72': 'J',
    '73': 'K',
    '74': 'L',
    '75': 'M',
    '76': 'N',
    '77': 'O',
    '68': 'P',
    '69': 'Q',
    '6a': 'R',
    '6b': 'S',
    '6c': 'T',
    '6d': 'U',
    '6e': 'V',
    '6f': 'W',
    '60': 'X',
    '61': 'Y',
    '62': 'Z',
    '59': 'a',
    '5a': 'b',
    '5b': 'c',
    '5c': 'd',
    '5d': 'e',
    '5e': 'f',
    '5f': 'g',
    '50': 'h',
    '51': 'i',
    '52': 'j',
    '53': 'k',
    '54': 'l',
    '55': 'm',
    '56': 'n',
    '57': 'o',
    '48': 'p',
    '49': 'q',
    '4a': 'r',
    '4b': 's',
    '4c': 't',
    '4d': 'u',
    '4e': 'v',
    '4f': 'w',
    '40': 'x',
    '41': 'y',
    '42': 'z',
    '08': '0',
    '09': '1',
    '0a': '2',
    '0b': '3',
    '0c': '4',
    '0d': '5',
    '0e': '6',
    '0f': '7',
    '00': '8',
    '01': '9',
    '15': '-',
    '16': '.',
    '67': '_',
    '46': '~',
    '02': ':',
    '17': '/',
    '07': '?',
    '1b': '#',
    '63': '[',
    '65': ']',
    '78': '@',
    '19': '!',
    '1c': '$',
    '1e': '&',
    '10': '(',
    '11': ')',
    '12': '*',
    '13': '+',
    '14': ',',
    '03': ';',
    '05': '=',
    '1d': '%',
  };

  const chunks = encoded.match(/../g) || [];
  const decoded = chunks.map((chunk) => map[chunk] || '').join('');
  return decoded.replace('/clock', '/clock.json');
}

function decodeToBeParsed(blob) {
  const data = Buffer.from(blob, 'base64');
  const iv = data.subarray(1, 13);
  const ctr = Buffer.concat([iv, Buffer.from([0x00, 0x00, 0x00, 0x02])]);
  const encrypted = data.subarray(13, data.length - 16);

  const decipher = crypto.createDecipheriv('aes-256-ctr', ALLANIME_KEY, ctr);
  const plain = Buffer.concat([decipher.update(encrypted), decipher.final()]).toString('utf8');

  const results = [];
  const regex = /"sourceUrl":"--([^"]+)".*?"sourceName":"([^"]+)"/g;
  let match;
  while ((match = regex.exec(plain)) !== null) {
    results.push({ sourceName: match[2], sourceUrl: match[1] });
  }
  return results;
}

function parseSourcesFromApiResponse(apiResponse) {
  // New APQ format: data.tobeparsed directly
  if (apiResponse?.data?.tobeparsed) {
    return decodeToBeParsed(apiResponse.data.tobeparsed);
  }

  // Old POST format: data.episode.sourceUrls with tobeparsed encoded in URL
  const blob = apiResponse?.data?.episode?.sourceUrls?.find((entry) => entry.sourceUrl?.includes('tobeparsed'));
  if (blob && blob.sourceUrl.includes('tobeparsed=')) {
    const encoded = blob.sourceUrl.split('tobeparsed=')[1];
    return decodeToBeParsed(encoded);
  }

  const sourceUrls = apiResponse?.data?.episode?.sourceUrls || [];
  return sourceUrls
    .filter((entry) => entry?.sourceUrl && entry?.sourceName)
    .map((entry) => ({
      sourceName: String(entry.sourceName),
      sourceUrl: String(entry.sourceUrl).replace(/^--/, ''),
    }));
}

function providerUrlByName(sources, providerNameRegex) {
  const source = sources.find((item) => providerNameRegex.test(item.sourceName));
  if (!source) {
    return null;
  }

  return decodeSourceId(source.sourceUrl);
}

async function getLinks(providerPath) {
  // Fast4speed (Yt-mp4) is a direct mp4 URL — no fetch/parse needed.
  if (providerPath.includes('tools.fast4speed.rsvp')) {
    return [{
      quality: '1080',
      url: providerPath,
      type: 'direct',
      referrer: ALLANIME_REFERER,
    }];
  }

  // Decoded path may already be a fully-qualified URL or just a path on allanime.day.
  const fullProviderUrl = providerPath.startsWith('http')
    ? providerPath
    : `https://${ALLANIME_BASE}${providerPath}`;

  let sourceResp;
  try {
    sourceResp = await fetchText(fullProviderUrl, {
      headers: buildUpstreamHeaders(),
    });
  } catch {
    return [];
  }

  const qualityMatches = [...sourceResp.matchAll(/"link":"([^"]+)".*?"resolutionStr":"([^"]+)"/g)];
  const hlsMatches = [...sourceResp.matchAll(/"hls","url":"([^"]+)".*?"hardsub_lang":"en-US"/g)];

  let links = qualityMatches.map((m) => ({
    quality: m[2],
    url: m[1],
    type: 'direct',
  }));

  if (hlsMatches.length > 0) {
    const hlsUrl = hlsMatches[0][1];
    if (hlsUrl.includes('master.m3u8')) {
      const refMatch = sourceResp.match(/"Referer":"([^"]+)"/);
      const m3u8Ref = refMatch ? refMatch[1] : ALLANIME_REFERER;
      const playlist = await fetchText(hlsUrl, {
        headers: buildUpstreamHeaders({ Referer: m3u8Ref }),
      });

      const lines = playlist.split(/\r?\n/);
      for (let i = 0; i < lines.length; i += 1) {
        const line = lines[i];
        if (!line.startsWith('#EXT-X-STREAM-INF')) {
          continue;
        }

        const resolution = (line.match(/x(\d+)/) || [])[1] || 'hls';
        const next = lines[i + 1] || '';
        if (!next || next.startsWith('#')) {
          continue;
        }

        const base = hlsUrl.slice(0, hlsUrl.lastIndexOf('/') + 1);
        const fullUrl = next.startsWith('http') ? next : `${base}${next}`;

        links.push({
          quality: resolution,
          url: fullUrl,
          type: 'm3u8',
          referrer: m3u8Ref,
        });
      }
    }
  }

  if (providerPath.includes('tools.fast4speed.rsvp')) {
    // already handled above
  }

  return links;
}

function selectQuality(links, quality) {
  if (!links.length) {
    return null;
  }

  const normalized = String(quality || 'best').toLowerCase();
  const sorted = links.slice().sort((a, b) => Number(b.quality) - Number(a.quality));

  if (normalized === 'best') {
    return sorted[0];
  }

  if (normalized === 'worst') {
    return sorted[sorted.length - 1];
  }

  return links.find((item) => String(item.quality).toLowerCase().includes(normalized)) || sorted[0];
}

function normalizeShow(item, mode = 'sub') {
  if (!item || !item._id) return null;
  const episodes = item.availableEpisodes?.[mode] || 0;
  return {
    id: item._id,
    title: item.englishName || item.name,
    nativeTitle: item.name,
    thumbnail: item.thumbnail || null,
    description: stripHtml(item.description),
    score: typeof item.score === 'number' ? item.score : null,
    genres: Array.isArray(item.genres) ? item.genres : [],
    type: item.type || null,
    status: item.status || null,
    season: item.season ? `${item.season.quarter || ''} ${item.season.year || ''}`.trim() : null,
    year: item.season?.year || item.airedStart?.year || null,
    episodes,
  };
}

function stripHtml(text) {
  if (!text) return '';
  return String(text)
    .replace(/<br\s*\/?>(\s*\n)?/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&apos;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .trim();
}

const SHOW_FIELDS =
  '_id name englishName thumbnail description score genres type status season airedStart availableEpisodes';
const SHOW_FIELDS_DETAIL =
  '_id name englishName thumbnail description score genres type status season airedStart availableEpisodes';

async function searchAnime(query, mode = 'sub') {
  const gql =
    `query( $search: SearchInput $limit: Int $page: Int $translationType: VaildTranslationTypeEnumType $countryOrigin: VaildCountryOriginEnumType ) { shows( search: $search limit: $limit page: $page translationType: $translationType countryOrigin: $countryOrigin ) { edges { ${SHOW_FIELDS} } }}`;

  const payload = {
    variables: {
      search: { allowAdult: false, allowUnknown: false, query },
      limit: 40,
      page: 1,
      translationType: mode,
      countryOrigin: 'ALL',
    },
    query: gql,
  };

  const data = await fetchJson(`${ALLANIME_API}/api`, {
    method: 'POST',
    headers: buildUpstreamHeaders({ 'Content-Type': 'application/json' }),
    body: JSON.stringify(payload),
  });

  const edges = data?.data?.shows?.edges || [];
  return edges
    .map((item) => normalizeShow(item, mode))
    .filter((item) => item && item.episodes > 0);
}

async function getShowDetail(showId, mode = 'sub') {
  const gql = `query ($showId: String!) { show( _id: $showId ) { ${SHOW_FIELDS_DETAIL} availableEpisodesDetail } }`;
  const data = await fetchJson(`${ALLANIME_API}/api`, {
    method: 'POST',
    headers: buildUpstreamHeaders({ 'Content-Type': 'application/json' }),
    body: JSON.stringify({ variables: { showId }, query: gql }),
  });
  const show = data?.data?.show;
  if (!show) return null;
  const detail = normalizeShow(show, mode);
  const list = show.availableEpisodesDetail?.[mode] || [];
  detail.episodeList = list.map((v) => String(v)).sort((a, b) => Number(a) - Number(b));
  return detail;
}

async function getPopularRow(dateRange, mode = 'sub', size = 18, page = 1) {
  const gql = `query($type: VaildPopularTypeEnumType! $size: Int! $dateRange: Int! $page: Int) { queryPopular(type: $type size: $size dateRange: $dateRange page: $page) { recommendations { anyCard { ${SHOW_FIELDS} } } } }`;
  const payload = {
    variables: { type: 'anime', size, dateRange, page },
    query: gql,
  };
  const data = await fetchJson(`${ALLANIME_API}/api`, {
    method: 'POST',
    headers: buildUpstreamHeaders({ 'Content-Type': 'application/json' }),
    body: JSON.stringify(payload),
  });
  const recs = data?.data?.queryPopular?.recommendations || [];
  return recs
    .map((r) => normalizeShow(r.anyCard, mode))
    .filter((s) => s && s.episodes > 0);
}

async function getHomeRows(mode = 'sub') {
  const rows = [
    { id: 'today', title: 'Trending Today', dateRange: 1, page: 1 },
    { id: 'week', title: 'Trending This Week', dateRange: 7, page: 1 },
    { id: 'month', title: 'Popular This Month', dateRange: 30, page: 1 },
    { id: 'more', title: 'Discover More', dateRange: 30, page: 2 },
    { id: 'hidden', title: 'Hidden Gems', dateRange: 30, page: 3 },
  ];
  const results = await Promise.all(
    rows.map(async (row) => {
      try {
        const items = await getPopularRow(row.dateRange, mode, 18, row.page);
        return { id: row.id, title: row.title, items };
      } catch {
        return { id: row.id, title: row.title, items: [] };
      }
    })
  );
  return results.filter((r) => r.items.length > 0);
}

async function getEpisodes(showId, mode = 'sub') {
  const gql = 'query ($showId: String!) { show( _id: $showId ) { _id availableEpisodesDetail }}';

  const payload = {
    variables: { showId },
    query: gql,
  };

  const data = await fetchJson(`${ALLANIME_API}/api`, {
    method: 'POST',
    headers: buildUpstreamHeaders({ 'Content-Type': 'application/json' }),
    body: JSON.stringify(payload),
  });

  const list = data?.data?.show?.availableEpisodesDetail?.[mode] || [];
  return list
    .map((value) => String(value))
    .sort((a, b) => Number(a) - Number(b));
}

async function resolveEpisodeStream(showId, episode, mode = 'sub', quality = 'best') {
  const gql =
    'query ($showId: String!, $translationType: VaildTranslationTypeEnumType!, $episodeString: String!) { episode( showId: $showId translationType: $translationType episodeString: $episodeString ) { episodeString sourceUrls }}';

  const queryHash = 'd405d0edd690624b66baba3068e0edc3ac90f1597d898a1ec8db4e5c43c00fec';
  const variables = { showId, translationType: mode, episodeString: String(episode) };
  const extensions = { persistedQuery: { version: 1, sha256Hash: queryHash } };
  const apqUrl =
    `${ALLANIME_API}/api?variables=${encodeURIComponent(JSON.stringify(variables))}` +
    `&extensions=${encodeURIComponent(JSON.stringify(extensions))}`;

  // Primary: GET with APQ + Origin bypass (ani-cli v4.14 method)
  const requestEpisodeApq = async () =>
    fetchJson(apqUrl, {
      method: 'GET',
      headers: buildUpstreamHeaders({ Origin: 'https://youtu-chan.com' }),
    });

  // Fallback: classic POST with full query body
  const requestEpisodePost = async () =>
    fetchJson(`${ALLANIME_API}/api`, {
      method: 'POST',
      headers: buildUpstreamHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify({ variables, query: gql }),
    });

  let apiResponse = await requestEpisodeApq();

  // If APQ returns NEED_CAPTCHA, retry with POST fallback
  if (apiResponse?.errors?.[0]?.message === 'NEED_CAPTCHA') {
    apiResponse = await requestEpisodePost();
  }

  const upstreamError = apiResponse?.errors?.[0]?.message;

  if (upstreamError) {
    throw new Error(`Upstream error: ${upstreamError}`);
  }

  const sources = parseSourcesFromApiResponse(apiResponse);
  const providers = [
    providerUrlByName(sources, /Default/),
    providerUrlByName(sources, /Yt-mp4/),
    providerUrlByName(sources, /S-mp4/),
    providerUrlByName(sources, /Luf-Mp4/),
  ].filter(Boolean);

  const allLinksNested = await Promise.all(providers.map((providerPath) => getLinks(providerPath).catch(() => [])));
  const links = allLinksNested.flat();

  const selected = selectQuality(links, quality);
  if (!selected) {
    throw new Error('No valid stream source found for this episode.');
  }

  return {
    selected,
    available: links,
  };
}

function routeApi(req, res, url) {
  if (url.pathname === '/api/session' && req.method === 'GET') {
    sendJson(res, 200, {
      cookieConfigured: Boolean(upstreamCookie),
      source: cookieSource,
      userAgentSource,
    });
    return;
  }

  if (url.pathname === '/api/session/cookie' && req.method === 'POST') {
    readJsonBody(req)
      .then((payload) => {
        const cookie = String(payload.cookie || '').trim();
        const browserUA = String(payload.userAgent || '').trim();
        upstreamCookie = cookie;
        cookieSource = cookie ? 'manual' : 'none';
        if (browserUA) {
          upstreamUserAgent = browserUA;
          userAgentSource = 'browser';
        } else if (!cookie) {
          upstreamUserAgent = DEFAULT_USER_AGENT;
          userAgentSource = 'default';
        }
        sendJson(res, 200, {
          ok: true,
          cookieConfigured: Boolean(upstreamCookie),
          source: cookieSource,
          userAgentSource,
        });
      })
      .catch((err) => sendJson(res, 400, { error: err.message }));
    return;
  }

  if (url.pathname === '/api/session/import' && req.method === 'POST') {
    readJsonBody(req)
      .then((payload) => {
        const browserUA = String(payload.userAgent || '').trim();
        if (browserUA) {
          upstreamUserAgent = browserUA;
          userAgentSource = 'browser';
        }

        return importCookiesFromBrowser(String(payload.browser || 'chrome').toLowerCase());
      })
      .then((result) =>
        sendJson(res, 200, {
          ok: true,
          cookieConfigured: Boolean(upstreamCookie),
          source: cookieSource,
          userAgentSource,
          ...result,
        })
      )
      .catch((err) => sendJson(res, 400, { error: err.message }));
    return;
  }

  if (req.method !== 'GET') {
    sendJson(res, 405, { error: 'Method not allowed' });
    return;
  }

  if (url.pathname === '/api/search') {
    const q = (url.searchParams.get('q') || '').trim();
    const mode = (url.searchParams.get('mode') || 'sub').toLowerCase();

    if (!q) {
      sendJson(res, 400, { error: 'Missing query parameter: q' });
      return;
    }

    searchAnime(q, mode)
      .then((items) => sendJson(res, 200, { items }))
      .catch((err) => sendJson(res, 500, { error: err.message }));
    return;
  }

  if (url.pathname === '/api/episodes') {
    const id = (url.searchParams.get('id') || '').trim();
    const mode = (url.searchParams.get('mode') || 'sub').toLowerCase();

    if (!id) {
      sendJson(res, 400, { error: 'Missing query parameter: id' });
      return;
    }

    getEpisodes(id, mode)
      .then((episodes) => sendJson(res, 200, { episodes }))
      .catch((err) => sendJson(res, 500, { error: err.message }));
    return;
  }

  if (url.pathname === '/api/show') {
    const id = (url.searchParams.get('id') || '').trim();
    const mode = (url.searchParams.get('mode') || 'sub').toLowerCase();
    if (!id) {
      sendJson(res, 400, { error: 'Missing query parameter: id' });
      return;
    }
    getShowDetail(id, mode)
      .then((show) => {
        if (!show) return sendJson(res, 404, { error: 'Show not found' });
        sendJson(res, 200, show);
      })
      .catch((err) => sendJson(res, 500, { error: err.message }));
    return;
  }

  if (url.pathname === '/api/home') {
    const mode = (url.searchParams.get('mode') || 'sub').toLowerCase();
    getHomeRows(mode)
      .then((rows) => sendJson(res, 200, { rows }))
      .catch((err) => sendJson(res, 500, { error: err.message }));
    return;
  }

  if (url.pathname === '/api/proxy') {
    const target = url.searchParams.get('url');
    const referer = url.searchParams.get('ref') || ALLANIME_REFERER;
    if (!target || !/^https?:\/\//i.test(target)) {
      sendJson(res, 400, { error: 'Missing or invalid url parameter' });
      return;
    }

    const upstreamHeaders = {
      'User-Agent': upstreamUserAgent,
      Referer: referer,
      Origin: new URL(referer).origin,
    };
    if (req.headers.range) upstreamHeaders.Range = req.headers.range;

    fetch(target, { method: req.method === 'HEAD' ? 'HEAD' : 'GET', headers: upstreamHeaders, redirect: 'follow' })
      .then(async (upstream) => {
        const passHeaders = ['content-length', 'content-range', 'accept-ranges', 'cache-control', 'last-modified', 'etag'];
        const headers = { 'Access-Control-Allow-Origin': '*' };
        for (const h of passHeaders) {
          const v = upstream.headers.get(h);
          if (v) headers[h.replace(/(^|-)([a-z])/g, (_, p, c) => p + c.toUpperCase())] = v;
        }
        // Force a sensible Content-Type so browsers don't ORB-block the response.
        const upstreamCt = (upstream.headers.get('content-type') || '').toLowerCase();
        const lowerUrl = target.toLowerCase().split('?')[0];
        let ct = upstreamCt;
        if (!ct || ct.includes('octet-stream') || ct.includes('text/plain')) {
          if (lowerUrl.endsWith('.m3u8')) ct = 'application/vnd.apple.mpegurl';
          else if (lowerUrl.endsWith('.ts')) ct = 'video/mp2t';
          else if (lowerUrl.endsWith('.webm')) ct = 'video/webm';
          else ct = 'video/mp4';
        }
        headers['Content-Type'] = ct;
        if (!headers['Accept-Ranges']) headers['Accept-Ranges'] = 'bytes';

        res.writeHead(upstream.status, headers);
        if (req.method === 'HEAD' || !upstream.body) {
          res.end();
          return;
        }
        const { Readable } = require('stream');
        Readable.fromWeb(upstream.body).pipe(res);
      })
      .catch((err) => {
        if (!res.headersSent) sendJson(res, 502, { error: `Proxy failed: ${err.message}` });
        else res.end();
      });
    return;
  }

  if (url.pathname === '/api/stream') {
    const id = (url.searchParams.get('id') || '').trim();
    const episode = (url.searchParams.get('episode') || '').trim();
    const mode = (url.searchParams.get('mode') || 'sub').toLowerCase();
    const quality = (url.searchParams.get('quality') || 'best').trim();

    if (!id || !episode) {
      sendJson(res, 400, { error: 'Missing query parameters: id and episode' });
      return;
    }

    resolveEpisodeStream(id, episode, mode, quality)
      .then((stream) => sendJson(res, 200, stream))
      .catch((err) => sendJson(res, 500, { error: err.message }));
    return;
  }

  sendJson(res, 404, { error: 'API route not found' });
}

const server = http.createServer((req, res) => {
  const url = new URL(req.url, `http://${req.headers.host}`);

  if (url.pathname.startsWith('/api/')) {
    routeApi(req, res, url);
    return;
  }

  const publicDir = path.join(__dirname, 'public');
  const target = url.pathname === '/' ? '/index.html' : url.pathname;
  const safePath = path.normalize(target).replace(/^([.][.][/\\])+/, '');
  const filePath = path.join(publicDir, safePath);

  if (url.pathname === '/favicon.ico') {
    res.writeHead(204);
    res.end();
    return;
  }

  sendFile(res, filePath);
});

server.listen(PORT, HOST, () => {
  console.log(`ani-cli web local running at http://${HOST}:${PORT}`);
});
