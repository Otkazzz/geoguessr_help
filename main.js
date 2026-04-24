import { app, BrowserWindow, ipcMain } from 'electron';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: path.join(__dirname, '.env') });

const APP_TITLE = 'Geo Capture - By Otkaz';
app.setName('Geo Capture - By Otkaz');

const SYSTEM_PROMPT = `Tu es un expert en géographie visuelle et reconnaissance de paysages (GeoGuessr).
Tu reçois une capture d'écran ou une photo de paysage urbain ou naturel.
Tu dois estimer le pays et la ville ou la région la plus probable.
Réponds UNIQUEMENT avec un objet JSON (pas de markdown, pas de phrase avant ou après) exactement de la forme:
{"pays":"string","ville":"string","explication_courte":"string","confiance":"faible|moyenne|élevée","alternatives":[{"pays":"string","ville":"string"},{"pays":"string","ville":"string"},{"pays":"string","ville":"string"}]}
Les trois alternatives doivent être des lieux différents de l'hypothèse principale, plausibles au vu de l'image.
Si l'image n'est pas un paysage (texte seul, interface, floue), mets confiance à "faible" et des champs honnêtes.
N'utilise pas de clés en plus ; pas de commentaires JSON ; guillemets doubles pour les chaînes.`;

/** Schéma Gemini (structured output) — réduit fortement les réponses non parsables. */
const GEO_RESPONSE_SCHEMA = {
  type: 'OBJECT',
  properties: {
    pays: { type: 'STRING' },
    ville: { type: 'STRING' },
    explication_courte: { type: 'STRING' },
    confiance: { type: 'STRING' },
    alternatives: {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        properties: {
          pays: { type: 'STRING' },
          ville: { type: 'STRING' },
        },
        required: ['pays', 'ville'],
      },
    },
  },
  required: ['pays', 'ville', 'explication_courte', 'confiance', 'alternatives'],
};

const MEMORY_FILE = () => path.join(app.getPath('userData'), 'geo-user-memory.json');
const MEMORY_MAX_ENTRIES = 40;
const MEMORY_PROMPT_MAX_CHARS = 2800;

async function readMemoryEntries() {
  try {
    const raw = await fs.readFile(MEMORY_FILE(), 'utf8');
    const arr = JSON.parse(raw);
    return Array.isArray(arr) ? arr : [];
  } catch {
    return [];
  }
}

async function formatUserMemoryForSystemPrompt() {
  const arr = await readMemoryEntries();
  if (!arr.length) return '';
  const recent = arr.slice(-14).reverse();
  const lines = recent.map((e) => {
    const loc = [e.pays, e.ville].filter(Boolean).join(' · ') || 'Lieu inconnu';
    const d = String(e.detail || '')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 240);
    return d ? `- ${loc} — ${d}` : `- ${loc} (validé par l'utilisateur)`;
  });
  let block =
    "Rappels issus de validations manuelles de l'utilisateur sur des analyses passées (indices jugés corrects — ne les applique que si l'image actuelle reste cohérente) :\n" +
    lines.join('\n');
  if (block.length > MEMORY_PROMPT_MAX_CHARS) {
    block = block.slice(0, MEMORY_PROMPT_MAX_CHARS) + '…';
  }
  return block;
}

async function appendMemoryEntry(entry) {
  const file = MEMORY_FILE();
  const arr = await readMemoryEntries();
  arr.push({
    ts: Date.now(),
    pays: entry.pays,
    ville: entry.ville,
    detail: entry.detail,
  });
  const trimmed = arr.slice(-MEMORY_MAX_ENTRIES);
  await fs.writeFile(file, JSON.stringify(trimmed, null, 2), 'utf8');
}

function buildUserText({ userFeedback, previousResult }) {
  if (previousResult) {
    return `Analyse précédente (JSON): ${JSON.stringify(previousResult)}
L'utilisateur a indiqué qu'aucune des trois alternatives ni peut-être la proposition principale ne convenait.
Informations supplémentaires fournies par l'utilisateur: ${userFeedback || '(aucune)'}
Révise ton analyse en tenant compte de ces précisions. Réponds avec le même schéma JSON (nouvelle estimation + 3 nouvelles alternatives différentes de la nouvelle estimation principale).`;
  }
  return 'Analyse cette image et devine pays et ville/région. Réponds uniquement avec le JSON demandé.';
}

function normalizeModelText(s) {
  return String(s || '')
    .replace(/^\uFEFF/, '')
    .replace(/[\u201c\u201d\u00ab\u00bb]/g, '"')
    .replace(/[\u2018\u2019]/g, "'");
}

function stripMarkdownFences(s) {
  let t = s.trim();
  const fence = /^```(?:json)?\s*([\s\S]*?)```\s*$/im;
  const m = t.match(fence);
  if (m) t = m[1].trim();
  else if (t.startsWith('```')) {
    t = t.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/i, '');
  }
  return t.trim();
}

function stripJsonComments(s) {
  return s.replace(/\/\/[^\n\r]*/g, '').replace(/\/\*[\s\S]*?\*\//g, '');
}

function fixTrailingCommas(s) {
  return s.replace(/,\s*([}\]])/g, '$1');
}

function fixTrailingCommasDeep(s) {
  let cur = String(s);
  for (let i = 0; i < 8; i++) {
    const next = fixTrailingCommas(cur);
    if (next === cur) break;
    cur = next;
  }
  return cur;
}

/** Extrait le premier objet JSON équilibré (ignore le texte hors JSON). */
function extractFirstBalancedJsonObject(text) {
  const s = text;
  const start = s.indexOf('{');
  if (start < 0) return null;
  let depth = 0;
  let inString = false;
  let escape = false;
  let strQuote = '';

  for (let i = start; i < s.length; i++) {
    const ch = s[i];
    if (inString) {
      if (escape) {
        escape = false;
      } else if (ch === '\\') {
        escape = true;
      } else if (ch === strQuote) {
        inString = false;
      }
      continue;
    }
    if (ch === '"' || ch === "'") {
      inString = true;
      strQuote = ch;
      continue;
    }
    if (ch === '{') depth++;
    else if (ch === '}') {
      depth--;
      if (depth === 0) return s.slice(start, i + 1);
    }
  }
  return null;
}

function normalizeConfianceLabel(raw) {
  const c = String(raw ?? 'moyenne')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');
  if (c.includes('faib')) return 'faible';
  if (c.includes('moy')) return 'moyenne';
  if (c.includes('elev') || c.includes('haut') || c === 'high') return 'élevée';
  if (['faible', 'moyenne', 'elevee'].includes(c)) {
    return c === 'elevee' ? 'élevée' : c;
  }
  return 'moyenne';
}

function tryJsonParseCandidates(jsonish) {
  const attempts = [];
  let t = stripMarkdownFences(normalizeModelText(jsonish));
  attempts.push(t);
  const extracted = extractFirstBalancedJsonObject(t);
  if (extracted && extracted !== t) attempts.push(extracted);
  const uniq = [...new Set(attempts.filter(Boolean))];

  for (let cand of uniq) {
    cand = fixTrailingCommasDeep(stripJsonComments(cand.trim()));
    try {
      return JSON.parse(cand);
    } catch {
      /* continue */
    }
    const ex2 = extractFirstBalancedJsonObject(cand);
    if (ex2 && ex2 !== cand) {
      try {
        return JSON.parse(fixTrailingCommasDeep(stripJsonComments(ex2)));
      } catch {
        /* continue */
      }
    }
  }
  return null;
}

function normalizeGeoResultShape(obj) {
  if (!obj || typeof obj !== 'object') return null;
  const pays = String(obj.pays ?? '').trim() || '—';
  const ville = String(obj.ville ?? '').trim() || '—';
  const explication_courte = String(obj.explication_courte ?? obj.explication ?? '').trim() || '';
  const confiance = normalizeConfianceLabel(obj.confiance);
  let alts = Array.isArray(obj.alternatives) ? obj.alternatives : [];
  alts = alts
    .map((a) => ({
      pays: String(a?.pays ?? '').trim() || '—',
      ville: String(a?.ville ?? '').trim() || '—',
    }))
    .filter((a) => a.pays !== '—' || a.ville !== '—');
  while (alts.length < 3) alts.push({ pays: '—', ville: '—' });
  return {
    pays,
    ville,
    explication_courte,
    confiance,
    alternatives: alts.slice(0, 3),
  };
}

function parseGeoResponseJson(raw) {
  if (!raw?.trim()) throw new Error('Réponse vide du modèle');
  const parsed = tryJsonParseCandidates(raw);
  const shaped = normalizeGeoResultShape(parsed);
  if (!shaped) throw new Error('Le modèle n’a pas renvoyé un JSON valide. Réessayez.');
  return shaped;
}

function extractGeminiText(data) {
  const parts = data.candidates?.[0]?.content?.parts;
  if (!parts?.length) {
    const block = data.promptFeedback?.blockReason;
    if (block) throw new Error(`Contenu bloqué par Gemini (${block}). Essayez une autre image.`);
    throw new Error('Réponse vide ou refusée par Gemini.');
  }
  return parts.map((p) => p.text || '').join('').trim();
}

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

/** Quota « free tier » à 0 pour un modèle = souvent indisponible sans facturation, pas une simple limite de débit. */
function isLikelyZeroFreeTier(msg) {
  return /limit:\s*0\b/i.test(String(msg));
}

function parseRetryDelayMs(message) {
  const m = /retry in ([\d.]+)\s*s/i.exec(String(message));
  if (!m) return null;
  return Math.min(35_000, Math.ceil(parseFloat(m[1]) * 1000) + 400);
}

async function geminiGenerateOnce(model, apiKey, body) {
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(apiKey)}`;
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({}));
  return { ok: res.ok, status: res.status, data };
}

/** Dernier recours : appel texte seul pour reformater en JSON (schéma si l’API l’accepte). */
async function geminiRepairJsonText(apiKey, model, brokenSnippet) {
  const snippet = String(brokenSnippet || '').slice(0, 12_000);
  const parts = [
    {
      text:
        'Tu reçois une sortie probablement cassée ou entourée de texte. ' +
        'Rends UNIQUEMENT un objet JSON valide avec les clés pays, ville, explication_courte, confiance (faible|moyenne|élevée), alternatives (tableau de 3 objets {pays, ville}). ' +
        'Pas de markdown, pas de texte autour.\n\n---\n' +
        snippet,
    },
  ];

  const buildRepairBody = (useSchema) => {
    const gen = {
      maxOutputTokens: 1024,
      temperature: 0.1,
    };
    if (useSchema) {
      gen.responseMimeType = 'application/json';
      gen.responseSchema = GEO_RESPONSE_SCHEMA;
    }
    return {
      contents: [{ role: 'user', parts }],
      generationConfig: gen,
    };
  };

  let { ok, status, data } = await geminiGenerateOnce(model, apiKey, buildRepairBody(true));
  if (!ok && status === 400 && isJsonSchemaOrMimeRejected(data.error?.message)) {
    ({ ok, status, data } = await geminiGenerateOnce(model, apiKey, buildRepairBody(false)));
  }
  if (!ok) {
    const msg = data.error?.message || JSON.stringify(data).slice(0, 300);
    throw new Error(`Réparation JSON (${status}): ${msg}`);
  }
  const text = extractGeminiText(data);
  return parseGeoResponseJson(text);
}

/** Plus le score est élevé, plus le modèle est essayé en priorité (Flash avant Pro). */
function modelPriorityScore(id) {
  const s = String(id);
  if (/gemini-2\.5.*flash/i.test(s)) return 600;
  if (/2\.0.*flash-lite/i.test(s)) return 560;
  if (/gemini-2\.0.*flash(?!-lite)/i.test(s)) return 520;
  if (/gemini-1\.5.*flash/i.test(s)) return 480;
  if (/gemini-1\.5.*pro/i.test(s)) return 420;
  if (/gemini.*flash/i.test(s)) return 400;
  if (/gemini.*pro/i.test(s)) return 350;
  return 200;
}

let cachedGeminiModelIds = null;
let cachedGeminiModelIdsAt = 0;
const GEMINI_MODEL_LIST_TTL_MS = 45 * 60 * 1000;

/**
 * Liste les modèles réellement disponibles pour cette clé (évite les 404 sur des noms inventés).
 */
async function fetchGeminiModelIdsForKey(apiKey) {
  const now = Date.now();
  if (cachedGeminiModelIds?.length && now - cachedGeminiModelIdsAt < GEMINI_MODEL_LIST_TTL_MS) {
    return cachedGeminiModelIds;
  }

  const ids = [];
  let pageToken = '';

  for (let page = 0; page < 8; page++) {
    const u = new URL('https://generativelanguage.googleapis.com/v1beta/models');
    u.searchParams.set('key', apiKey);
    u.searchParams.set('pageSize', '100');
    if (pageToken) u.searchParams.set('pageToken', pageToken);

    const res = await fetch(u);
    if (!res.ok) {
      return cachedGeminiModelIds?.length ? cachedGeminiModelIds : null;
    }

    const data = await res.json().catch(() => ({}));
    for (const m of data.models || []) {
      const methods = m.supportedGenerationMethods || [];
      if (!methods.includes('generateContent')) continue;
      const full = m.name || '';
      const short = full.replace(/^models\//, '');
      if (!short || !/^gemini/i.test(short)) continue;
      if (/embedding|embed-?image|rag/i.test(short)) continue;
      ids.push(short);
    }

    pageToken = data.nextPageToken;
    if (!pageToken) break;
  }

  if (!ids.length) return null;

  ids.sort((a, b) => modelPriorityScore(b) - modelPriorityScore(a) || a.localeCompare(b));
  cachedGeminiModelIds = ids;
  cachedGeminiModelIdsAt = now;
  return ids;
}

function buildTryOrder(configured, discovered) {
  const fromApi = Array.isArray(discovered) && discovered.length ? [...discovered] : null;
  const fallbackStatic = ['gemini-2.0-flash', 'gemini-1.5-flash', 'gemini-1.5-pro'];
  const base = fromApi || fallbackStatic;

  const ordered = [];
  const push = (id) => {
    const t = String(id || '').trim();
    if (t && !ordered.includes(t)) ordered.push(t);
  };

  push(configured);
  for (const id of base) push(id);

  return ordered.slice(0, 18);
}

/**
 * Google Gemini — https://aistudio.google.com/apikey
 * Les noms de modèles changent ; on interroge l’API ListModels puis on essaie dans l’ordre.
 */
function isJsonSchemaOrMimeRejected(msg) {
  const s = String(msg || '');
  return /responseSchema|response_schema|responseMimeType|response_mime_type|invalid value.*generation|JSON schema|unsupported.*json/i.test(
    s
  );
}

function buildGeoVisionBody(systemText, userText, imageBase64, mimeType, useStructuredJson) {
  const gen = {
    maxOutputTokens: 1152,
    temperature: 0.22,
  };
  if (useStructuredJson) {
    gen.responseMimeType = 'application/json';
    gen.responseSchema = GEO_RESPONSE_SCHEMA;
  }
  return {
    systemInstruction: { parts: [{ text: systemText }] },
    contents: [
      {
        role: 'user',
        parts: [
          { text: userText },
          {
            inlineData: {
              mimeType: mimeType || 'image/png',
              data: imageBase64,
            },
          },
        ],
      },
    ],
    generationConfig: gen,
  };
}

async function callGemini({ imageBase64, mimeType, userFeedback, previousResult }) {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) {
    throw new Error(
      'Clé manquante. Dans .env : GEMINI_API_KEY=votre_clé (gratuit sur Google AI Studio → Créer une clé API)'
    );
  }

  const configured = process.env.GEMINI_MODEL?.trim();
  const discovered = await fetchGeminiModelIdsForKey(apiKey);
  const models = buildTryOrder(configured, discovered);

  const memoryBlock = await formatUserMemoryForSystemPrompt();
  const systemText = memoryBlock ? `${SYSTEM_PROMPT}\n\n${memoryBlock}` : SYSTEM_PROMPT;
  const userText = buildUserText({ userFeedback, previousResult });

  let useStructuredJson = true;
  let body = buildGeoVisionBody(systemText, userText, imageBase64, mimeType, useStructuredJson);

  let lastDetail = '';

  for (const model of models) {
    body = buildGeoVisionBody(systemText, userText, imageBase64, mimeType, useStructuredJson);
    let retriedAfterDelay = false;
    let downgradedSchemaForModel = false;

    for (;;) {
      const { ok, status, data } = await geminiGenerateOnce(model, apiKey, body);

      if (ok) {
        const raw = extractGeminiText(data);
        try {
          return parseGeoResponseJson(raw);
        } catch (e) {
          try {
            return await geminiRepairJsonText(apiKey, model, raw);
          } catch (e2) {
            lastDetail = `[${model}] JSON: ${e.message} ; reparation: ${e2.message}`;
            break;
          }
        }
      }

      const msg = data.error?.message || JSON.stringify(data).slice(0, 600);
      lastDetail = `[${model}] ${status}: ${msg}`;

      if (status === 400 && useStructuredJson && isJsonSchemaOrMimeRejected(msg) && !downgradedSchemaForModel) {
        useStructuredJson = false;
        downgradedSchemaForModel = true;
        body = buildGeoVisionBody(systemText, userText, imageBase64, mimeType, false);
        continue;
      }

      if (status === 429) {
        const delay = parseRetryDelayMs(msg);
        const zeroTier = isLikelyZeroFreeTier(msg);
        if (delay && !zeroTier && !retriedAfterDelay) {
          retriedAfterDelay = true;
          await sleep(delay);
          continue;
        }
      }

      if (status === 404) {
        lastDetail += ' (modèle inconnu pour cette API, on essaie le suivant.)';
      }

      break;
    }
  }

  throw new Error(
    `${lastDetail}\n\n` +
      "Si le message indique « limit: 0 », Google n'a pas attribué de quota gratuit à ce modèle pour votre clé (ce n'est pas toujours « payer » : c'est souvent une restriction du compte). " +
      `Modèles essayés : ${models.join(', ')}. Attendez 1–2 minutes, essayez une autre clé sur AI Studio, ou activez la facturation sur le projet Google Cloud lié à la clé.`
  );
}

ipcMain.handle('analyze-image', async (_event, payload) => {
  const { imageBase64, mimeType, userFeedback, previousResult } = payload || {};
  if (!imageBase64) throw new Error('Image manquante');
  return callGemini({ imageBase64, mimeType, userFeedback, previousResult });
});

ipcMain.handle('save-validation', async (_event, payload) => {
  const pays = String(payload?.pays || '').trim();
  const ville = String(payload?.ville || '').trim();
  const detail = String(payload?.detail || '').trim().slice(0, 600);
  if (!pays && !ville) throw new Error('Lieu invalide');
  await appendMemoryEntry({
    pays: pays || '—',
    ville: ville || '—',
    detail: detail || "Lieu validé par l'utilisateur.",
  });
  return { ok: true };
});

/** Géocodage Nominatim (OSM) — User-Agent requis par la politique d’usage. */
ipcMain.handle('geocode-place', async (_event, payload) => {
  const pays = String(payload?.pays || '').trim();
  const ville = String(payload?.ville || '').trim();
  const queryRaw = String(payload?.query || '').trim();
  const query =
    queryRaw ||
    [ville, pays]
      .filter(Boolean)
      .join(', ')
      .trim()
      .slice(0, 240);
  if (query.length < 2) return null;

  const url = new URL('https://nominatim.openstreetmap.org/search');
  url.searchParams.set('q', query);
  url.searchParams.set('format', 'json');
  url.searchParams.set('limit', '1');

  const res = await fetch(url.toString(), {
    headers: {
      Accept: 'application/json',
      'Accept-Language': 'fr',
      'User-Agent': 'GeoCapture-By-Otkaz/1.0 (Electron desktop app; https://github.com/)',
    },
  });

  if (!res.ok) {
    const t = await res.text().catch(() => '');
    throw new Error(`Géocodage Nominatim (${res.status}): ${t.slice(0, 200)}`);
  }

  const arr = await res.json().catch(() => []);
  if (!Array.isArray(arr) || !arr[0]) return null;

  const hit = arr[0];
  const lat = parseFloat(hit.lat);
  const lon = parseFloat(hit.lon);
  if (Number.isNaN(lat) || Number.isNaN(lon)) return null;

  return {
    lat,
    lon,
    label: String(hit.display_name || query).slice(0, 400),
  };
});

function createWindow() {
  const win = new BrowserWindow({
    width: 920,
    height: 780,
    minWidth: 640,
    minHeight: 560,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
    },
    title: APP_TITLE,
  });

  win.loadFile(path.join(__dirname, 'renderer', 'index.html'));
}

app.whenReady().then(createWindow);

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});

app.on('activate', () => {
  if (BrowserWindow.getAllWindows().length === 0) createWindow();
});
