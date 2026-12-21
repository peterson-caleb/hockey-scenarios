import { GRADE_WORDS, inArea } from './grade';
import { RINK_PRESETS } from './rink';
import { buildTrack } from './timeline';
import type { Area, Drill, Frame, XY } from './types';

// Import checks from spec section 12 "Save and import behavior" and section 11
// operating limits. Errors name the branch and field. Nothing is written unless
// the whole file passes.

export const MAX_FILE_BYTES = 2 * 1024 * 1024;
export const LIMITS = { actors: 12, branches: 8, repMs: 30_000, anchorsPerObject: 100 };

export interface Issue {
  path: string;
  message: string;
}

export interface ValidationResult {
  ok: boolean;
  errors: Issue[];
  warnings: Issue[];
}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const isXY = (v: unknown): v is XY => Array.isArray(v) && v.length === 2 && isNum(v[0]) && isNum(v[1]);
const isStr = (v: unknown): v is string => typeof v === 'string' && v.trim().length > 0;

export function validateDrill(raw: unknown): ValidationResult {
  const errors: Issue[] = [];
  const warnings: Issue[] = [];
  const err = (path: string, message: string) => errors.push({ path, message });
  const warn = (path: string, message: string) => warnings.push({ path, message });

  if (!isObj(raw)) return { ok: false, errors: [{ path: '', message: 'File is not a JSON object.' }], warnings };
  const d = raw as Partial<Drill> & Record<string, unknown>;

  if (d.schemaVersion !== 1) {
    if (isNum(d.schemaVersion) && d.schemaVersion > 1)
      err('schemaVersion', `This file uses schema ${d.schemaVersion}. This build reads schema 1 only. Update the app to open it.`);
    else err('schemaVersion', 'Must be 1.');
    return { ok: false, errors, warnings };
  }
  if (!isStr(d.id)) err('id', 'Required stable drill ID.');
  if (!(Number.isInteger(d.revision) && (d.revision as number) > 0)) err('revision', 'Must be a positive integer.');
  if (!isStr(d.title)) err('title', 'Required.');
  if (typeof d.objective !== 'string') err('objective', 'Required (coach-only text).');
  if (!isStr(d.setup)) err('setup', 'Required neutral setup shown to the player.');
  if (typeof d.mirrorAllowed !== 'boolean') err('mirrorAllowed', 'Must be true or false.');
  if (!(isNum(d.speed) && d.speed > 0)) err('speed', 'Must be a positive number.');
  if (!(d.timerMs === null || (Number.isInteger(d.timerMs) && (d.timerMs as number) > 0)))
    err('timerMs', 'Must be null or a positive integer.');
  else if (d.timerMs !== null) warn('timerMs', 'Spec 12 says the pilot requires null (unlimited response time). This trial ignores the timer.');

  // rink
  const rink = d.rink;
  if (!isObj(rink)) err('rink', 'Required.');
  else {
    if (!['full', 'half', 'cross', 'breakout'].includes(rink.view as string)) err('rink.view', 'Must be full, half, cross or breakout.');
    if (!(isNum(rink.widthFt) && rink.widthFt > 0)) err('rink.widthFt', 'Must be a positive number.');
    if (!(isNum(rink.lengthFt) && rink.lengthFt > 0)) err('rink.lengthFt', 'Must be a positive number.');
    if (!['top', 'bottom'].includes(rink.defend as string)) err('rink.defend', 'Must be top or bottom.');
    const p = RINK_PRESETS[rink.view as string];
    if (p && (p.widthFt !== rink.widthFt || p.lengthFt !== rink.lengthFt))
      warn('rink', `Size differs from the ${rink.view} preset (${p.widthFt} x ${p.lengthFt} ft).`);
  }

  // teams
  const roster: string[] = [];
  if (!isObj(d.teams) || !Array.isArray(d.teams.home) || !Array.isArray(d.teams.away)) err('teams', 'Needs home and away arrays.');
  else {
    for (const side of ['home', 'away'] as const)
      d.teams[side].forEach((id, i) => {
        if (!isStr(id)) err(`teams.${side}[${i}]`, 'Actor ID must be a non-empty string.');
        else if (roster.includes(id)) err(`teams.${side}[${i}]`, `Duplicate actor ID "${id}". IDs must be unique across teams.`);
        else roster.push(id);
      });
    if (roster.length > LIMITS.actors) err('teams', `${roster.length} actors; limit is ${LIMITS.actors} including goalies.`);
  }
  if (!isStr(d.role) || !roster.includes(d.role)) err('role', `Must name one actor in teams (got "${String(d.role)}").`);

  if (errors.length) return { ok: false, errors, warnings };
  const W = rink!.widthFt as number;
  const L = rink!.lengthFt as number;
  const inBox = (p: XY) => p[0] >= 0 && p[0] <= W && p[1] >= 0 && p[1] <= L;

  const checkArea = (a: unknown, path: string): a is Area => {
    if (!isObj(a)) return err(path, 'Required area.'), false;
    if ('center' in a) {
      if (!isXY(a.center)) return err(`${path}.center`, 'Must be [x, y] in feet.'), false;
      if (!(isNum(a.r) && a.r > 0)) return err(`${path}.r`, 'Must be a positive radius in feet.'), false;
      if (!inBox(a.center)) warn(`${path}.center`, 'Center is outside the rink bounding box.');
      return true;
    }
    if ('polygon' in a) {
      if (!Array.isArray(a.polygon) || a.polygon.length < 3 || !a.polygon.every(isXY))
        return err(`${path}.polygon`, 'Needs at least 3 [x, y] vertices.'), false;
      return true;
    }
    return err(path, 'Needs center and r, or polygon.'), false;
  };

  const checkFrame = (f: unknown, path: string): f is Frame => {
    if (!isObj(f)) return err(path, 'Frame must be an object.'), false;
    if (!(Number.isInteger(f.ms) && (f.ms as number) >= 0)) err(`${path}.ms`, 'Must be a non-negative integer (ms).');
    if (!isObj(f.xy)) err(`${path}.xy`, 'Required map of actor ID to [x, y].');
    else
      for (const [id, p] of Object.entries(f.xy)) {
        if (!roster.includes(id)) err(`${path}.xy.${id}`, `Unknown actor "${id}".`);
        else if (!isXY(p)) err(`${path}.xy.${id}`, 'Must be [x, y] in feet.');
        else if (!inBox(p)) err(`${path}.xy.${id}`, `Position (${p[0]}, ${p[1]}) is outside the rink.`);
      }
    if (f.puck !== undefined) {
      if (!isObj(f.puck)) err(`${path}.puck`, 'Must be an object with holder or xy.');
      else {
        const hasH = f.puck.holder !== undefined;
        const hasXY = f.puck.xy !== undefined;
        if (hasH && hasXY) err(`${path}.puck`, 'Has both holder and xy. A puck has one owner or one loose position.');
        else if (!hasH && !hasXY) err(`${path}.puck`, 'Needs holder or xy.');
        else if (hasH && !roster.includes(f.puck.holder as string))
          err(`${path}.puck.holder`, `Holder "${String(f.puck.holder)}" is not on the roster (deleted player?).`);
        else if (hasXY && !isXY(f.puck.xy)) err(`${path}.puck.xy`, 'Must be [x, y] in feet.');
      }
    }
    if (f.routes !== undefined) {
      if (!isObj(f.routes)) err(`${path}.routes`, 'Must map actor ID to a list of [x, y].');
      else
        for (const [id, pts] of Object.entries(f.routes)) {
          if (!roster.includes(id)) err(`${path}.routes.${id}`, `Unknown actor "${id}".`);
          else if (!Array.isArray(pts) || !pts.every(isXY)) err(`${path}.routes.${id}`, 'Must be a list of [x, y].');
        }
    }
    return true;
  };

  const checkOrder = (frames: Frame[], path: string) => {
    for (let i = 1; i < frames.length; i++)
      if (!(frames[i].ms > frames[i - 1].ms))
        err(path, `Times must increase strictly: ${frames[i - 1].ms} ms is followed by ${frames[i].ms} ms.`);
  };

  // shared
  if (!Array.isArray(d.shared) || !d.shared.length) err('shared', 'Needs at least one frame.');
  else {
    d.shared.forEach((f, i) => checkFrame(f, `shared[${i}]`));
    if (d.shared[0]?.ms !== 0) err('shared[0].ms', 'Shared frames start at 0.');
    checkOrder(d.shared, 'shared');
    const first = d.shared[0];
    if (first && isObj(first.xy)) for (const id of roster) if (!first.xy[id]) err(`shared[0].xy.${id}`, `No start position for "${id}".`);
  }

  // branches
  if (!Array.isArray(d.branches) || !d.branches.length) err('branches', 'Needs at least one outcome.');
  else {
    if (d.branches.length > LIMITS.branches) err('branches', `${d.branches.length} outcomes; limit is ${LIMITS.branches}.`);
    const seen = new Set<string>();
    d.branches.forEach((b, bi) => {
      const bp = `branches[${bi}]` + (isObj(b) && isStr(b.id) ? ` (${b.id})` : '');
      if (!isObj(b)) return err(bp, 'Must be an object.');
      if (!isStr(b.id)) err(`${bp}.id`, 'Required.');
      else if (seen.has(b.id)) err(`${bp}.id`, `Duplicate outcome ID "${b.id}".`);
      else seen.add(b.id);
      if (!(isNum(b.weight) && b.weight >= 0)) err(`${bp}.weight`, 'Must be a number 0 or more (0 disables).');
      if (!Array.isArray(b.frames)) return err(`${bp}.frames`, 'Required list (may be empty).');
      b.frames.forEach((f, i) => checkFrame(f, `${bp}.frames[${i}]`));
      const track = [...(d.shared as Frame[]), ...b.frames];
      checkOrder(track, `${bp}.frames`);
      const end = track[track.length - 1]?.ms ?? 0;

      const r = b.read;
      if (!isObj(r)) return err(`${bp}.read`, 'Required.');
      if (!Number.isInteger(r.ms)) err(`${bp}.read.ms`, 'Required integer (ms).');
      else if (r.ms < 0 || r.ms > end) err(`${bp}.read.ms`, `Pause at ${r.ms} ms falls outside the play (0 to ${end} ms).`);
      if (!isStr(r.prompt)) err(`${bp}.read.prompt`, 'Required.');
      if (!roster.includes(r.cue)) err(`${bp}.read.cue`, `Cue "${String(r.cue)}" is not on the roster.`);
      if (!['move', 'player', 'action'].includes(r.type)) err(`${bp}.read.type`, 'Must be move, player or action.');
      if (r.type === 'move') {
        if (!Array.isArray(r.zones) || !r.zones.length) err(`${bp}.read.zones`, 'Move needs at least one zone.');
        else {
          r.zones.forEach((z, zi) => {
            const zp = `${bp}.read.zones[${zi}]`;
            checkArea(z, zp);
            if (![0, 1, 2].includes(z.grade)) err(`${zp}.grade`, 'Must be 0, 1 or 2.');
            if (!isStr(z.text)) err(`${zp}.text`, 'Feedback text required.');
          });
          if (!r.zones.some((z) => z.grade === 2)) err(`${bp}.read.zones`, `Needs a preferred area (grade 2, "${GRADE_WORDS[2]}").`);
        }
        if (!isObj(r.fallback) || !isStr(r.fallback.text)) err(`${bp}.read.fallback`, 'Fallback message required.');
      } else {
        if (!Array.isArray(r.options) || !r.options.length) err(`${bp}.read.options`, 'Needs options with id, label, grade and text.');
        else if (r.type === 'action' && (r.options.length < 2 || r.options.length > 4))
          err(`${bp}.read.options`, 'Action questions show two to four choices.');
      }

      const rv = b.review;
      if (!isObj(rv) || !Array.isArray(rv.model) || !rv.model.length) return err(`${bp}.review.model`, 'Needs model frames after the pause.');
      rv.model.forEach((f, i) => checkFrame(f, `${bp}.review.model[${i}]`));
      if (Number.isInteger(r.ms) && rv.model[0] && !(rv.model[0].ms > r.ms))
        err(`${bp}.review.model[0].ms`, 'Model frames must come after the pause.');
      checkOrder([...track, ...rv.model], `${bp}.review.model`);
      if (rv.contrast !== undefined) {
        const c = rv.contrast;
        if (!isObj(c) || !Array.isArray(c.frames) || !c.frames.length) err(`${bp}.review.contrast`, 'Needs ifWithin and frames.');
        else {
          checkArea(c.ifWithin, `${bp}.review.contrast.ifWithin`);
          c.frames.forEach((f, i) => checkFrame(f, `${bp}.review.contrast.frames[${i}]`));
          checkOrder([...track, ...c.frames], `${bp}.review.contrast.frames`);
        }
      }

      // Model destination inside a preferred area (spec 08).
      if (!errors.length && r.type === 'move' && isStr(d.role)) {
        const full = buildTrack(d as Drill, b.id, 'model');
        const last = [...full].reverse().find((f) => f.xy[d.role as string]);
        const dest = last?.xy[d.role as string];
        if (dest && !r.zones!.some((z) => z.grade === 2 && inArea(z, dest)))
          err(`${bp}.review.model`, `Model destination (${dest[0]}, ${dest[1]}) for ${d.role} is not inside a preferred zone.`);
        const repEnd = Math.max(full[full.length - 1].ms, ...(rv.contrast?.frames.map((f) => f.ms) ?? []));
        if (repEnd > LIMITS.repMs) err(bp, `Rep runs ${repEnd} ms; limit is ${LIMITS.repMs} ms.`);
        for (const id of roster) {
          const n = full.filter((f) => f.xy[id]).length;
          if (n > LIMITS.anchorsPerObject) err(bp, `"${id}" has ${n} anchors; limit is ${LIMITS.anchorsPerObject}.`);
        }
      }
    });
    if (!d.branches.some((b) => isObj(b) && isNum(b.weight) && b.weight > 0)) err('branches', 'No outcome is enabled (all weights are 0).');
  }

  return { ok: errors.length === 0, errors, warnings };
}

/** Parse and validate file text. Never throws. */
export function parseDrillText(text: string, byteLength: number): { drill: Drill | null; result: ValidationResult } {
  if (byteLength > MAX_FILE_BYTES)
    return { drill: null, result: { ok: false, errors: [{ path: '', message: `File is ${(byteLength / 1048576).toFixed(1)} MB; limit is 2 MB.` }], warnings: [] } };
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch (e) {
    return { drill: null, result: { ok: false, errors: [{ path: '', message: `Not valid JSON: ${(e as Error).message}` }], warnings: [] } };
  }
  const result = validateDrill(raw);
  return { drill: result.ok ? (raw as Drill) : null, result };
}
