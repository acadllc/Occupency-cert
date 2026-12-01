import type { CompanyConfig, FieldDef, FieldRegistry, FieldValue, MappingItem, ProjectFields, TableRow } from './types';

/**
 * Value expressions used in template mappings:
 *   "owner_name_ar"          project field (dates are printed DD/MM/YYYY)
 *   "city|ar" / "city|en"    localized option label of a select field
 *   "$consultant_name_en"    fixed company value (templates/company.json)
 *   "@project_location_ar"   derived value
 *   "{area_ar} - {sector_ar}" template string combining any of the above
 *   "has_lifts=yes ? \"يحتوي\" : \"لا يحتوي\""  conditional; quoted text is printed as is
 *   "buildings|numbered|done|lines:1-7"  one item per line of a textarea: "1. VILLA 100%" …,
 *                            only lines 1-7 (numbers kept, so a second column can start at 8);
 *                            "buildings|number|lines:3-3" the item's number alone (a "No." column);
 *                            "buildings|count" how many items
 *   "table|col:usage|lines:3-3"  a table field's cell (column "usage", row 3);
 *                            "table|col:usage|join" the column's filled cells side by side
 */
export interface ValueContext {
  fields: ProjectFields;
  registry: FieldRegistry;
  company: CompanyConfig;
}

const fieldIndex = new WeakMap<FieldRegistry, Map<string, FieldDef>>();

export function getField(registry: FieldRegistry, key: string): FieldDef | undefined {
  let idx = fieldIndex.get(registry);
  if (!idx) {
    idx = new Map(registry.fields.map((f) => [f.key, f]));
    fieldIndex.set(registry, idx);
  }
  return idx.get(key);
}

export function optionsOf(def: FieldDef, company: CompanyConfig) {
  if (def.options) return def.options;
  if (def.optionsFrom === 'company.cities') return company.cities;
  return [];
}

/** ISO yyyy-mm-dd -> dd/mm/yyyy (UAE convention). Anything else is returned unchanged. */
export function formatDate(value: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value.trim());
  return m ? `${m[3]}/${m[2]}/${m[1]}` : value.trim();
}

export function asText(v: FieldValue): string {
  if (v == null) return '';
  if (typeof v === 'string') return v.trim();
  return '';
}

function join(sep: string, parts: string[]): string {
  return parts.map((p) => p.trim()).filter(Boolean).join(sep);
}

function cityLabel(ctx: ValueContext, lang: 'ar' | 'en'): string {
  const v = asText(ctx.fields.city);
  const opt = ctx.company.cities.find((c) => c.value === v);
  return opt ? opt[lang] : v;
}

/**
 * A plot number such as 18-4-118-124 inside Arabic text: after Arabic letters the digits count as
 * Arabic numbers and the hyphens do not bind them, so the groups come out reversed (124-118-4-18).
 * A left-to-right mark in front keeps the number in its typed order (PDF and Word alike).
 */
function ltrNumber(v: string): string {
  return v ? `\u200e${noBreak(v)}` : '';
}

/** Non-breaking hyphens: a plot number is never split over two lines in a narrow cell (Word). */
function noBreak(v: string): string {
  return v.replace(/-/g, '\u2011');
}

export function derivedValue(key: string, ctx: ValueContext): string {
  const f = (k: string) => asText(ctx.fields[k]);
  switch (key) {
    case 'city_ar':
      return cityLabel(ctx, 'ar');
    case 'city_en':
      return cityLabel(ctx, 'en');
    // plot address (e.g. 18-7-116-137) is the municipality reference number, so it is printed once
    case 'project_location_ar':
      return join(' / ', [cityLabel(ctx, 'ar'), f('area_ar'), join(' - ', [f('sector_ar'), ltrNumber(f('plot_number'))])]);
    case 'project_location_en':
      return join(' / ', [cityLabel(ctx, 'en'), f('area_en'), join(' - ', [f('sector_en'), f('plot_number') && `Plot ${noBreak(f('plot_number'))}`])]);
    case 'occupant_load_text_ar':
      return occupantLoad(f);
    default:
      throw new Error(`Unknown derived value: ${key}`);
  }
}

/** Occupant load letter: per part (floors / use, group, area, factor) the area and persons = area / factor (rounded down). */
function occupantLoad(f: (k: string) => string): string {
  const num = (v: string) => Number(v.replace(/,/g, '').trim());
  const parts: string[] = [];
  for (const n of [1, 2, 3]) {
    const label = f(`occ${n}_label`);
    const group = f(`occ${n}_group`);
    const area = f(`occ${n}_area`);
    const factor = f(`occ${n}_factor`);
    if (!area) continue;
    const lines = [join('   ', [label && `${label}`, group && `(${group})`]), `بمساحه اجماليه ${area}`];
    const a = num(area);
    const k = num(factor);
    if (Number.isFinite(a) && Number.isFinite(k) && k > 0) lines.push(`${area}/${factor} = ${Math.floor(a / k)} شخص`);
    parts.push(lines.filter(Boolean).join('\n'));
  }
  return parts.join('\n\n');
}

function atom(expr: string, ctx: ValueContext): string {
  const e = expr.trim();
  const literal = /^"(.*)"$/.exec(e);
  if (literal) return literal[1];
  if (e.startsWith('$')) {
    const v = (ctx.company as unknown as Record<string, unknown>)[e.slice(1)];
    if (typeof v !== 'string') throw new Error(`Unknown company value: ${e}`);
    return v;
  }
  if (e.startsWith('@')) return derivedValue(e.slice(1), ctx);
  const [key, mod, ...more] = e.split('|');
  const def = getField(ctx.registry, key);
  if (!def) throw new Error(`Unknown field in mapping: ${key}`);
  const raw = ctx.fields[key];
  if (def.type === 'table') return tableValue(raw, [mod, ...more].filter(Boolean));
  if (LIST_MODS.test(mod ?? '')) return listValue(asText(raw), [mod, ...more]);
  if (mod === 'day' || mod === 'month' || mod === 'year') {
    // separate day / month / year boxes on printed forms
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(asText(raw));
    if (!m) return '';
    return mod === 'day' ? m[3] : mod === 'month' ? m[2] : m[1];
  }
  if (def.type === 'date' || mod === 'date') return formatDate(asText(raw));
  if (mod === 'ar' || mod === 'en') {
    const opts = optionsOf(def, ctx.company);
    const values = Array.isArray(raw) ? (raw as string[]) : [asText(raw)];
    return values
      .map((v) => opts.find((o) => o.value === v)?.[mod] ?? v)
      .filter(Boolean)
      .join('، ');
  }
  if (Array.isArray(raw)) return '';
  return asText(raw);
}

const LIST_MODS = /^(numbered|number|count|done|lines:\d+-\d*)$/;

/** A textarea as a list, one item per non-empty line. */
function listValue(text: string, mods: string[]): string {
  let items = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  if (mods.includes('count')) return items.length ? String(items.length) : '';
  if (mods.includes('number')) items = items.map((_, i) => String(i + 1));
  if (mods.includes('numbered')) items = items.map((l, i) => `${i + 1}. ${l}`);
  if (mods.includes('done')) items = items.map((l) => `${l} 100%`);
  const range = mods.map((m) => /^lines:(\d+)-(\d*)$/.exec(m)).find(Boolean);
  if (range) items = items.slice(Number(range[1]) - 1, range[2] ? Number(range[2]) : undefined);
  return items.join('\n');
}

/** A table field's column: one cell per row (row positions kept), or the filled cells joined. */
function tableValue(raw: FieldValue, mods: string[]): string {
  const col = mods.map((m) => /^col:([a-z0-9_]+)$/.exec(m)?.[1]).find(Boolean);
  if (!col || !Array.isArray(raw)) return '';
  let cells = (raw as TableRow[]).map((row) => (row && typeof row === 'object' ? String(row[col] ?? '').trim() : ''));
  const range = mods.map((m) => /^lines:(\d+)-(\d*)$/.exec(m)).find(Boolean);
  if (range) cells = cells.slice(Number(range[1]) - 1, range[2] ? Number(range[2]) : undefined);
  if (mods.includes('join')) return cells.filter(Boolean).join(' - ');
  return cells.join('\n').trim();
}

// "field=value ? exprIfTrue : exprIfFalse"
const CONDITIONAL = /^\s*([a-z0-9_]+)=([a-z0-9_]*)\s*\?\s*(.+?)\s*:\s*(.+?)\s*$/;

export function resolveValue(expr: string, ctx: ValueContext): string {
  const cond = CONDITIONAL.exec(expr);
  if (cond) {
    const [, field, value, yes, no] = cond;
    return resolveValue(asText(ctx.fields[field]) === value ? yes : no, ctx);
  }
  if (!expr.includes('{')) return atom(expr, ctx);
  let anyFilled = false;
  const out = expr.replace(/\{([^}]+)\}/g, (_, inner: string) => {
    const v = atom(inner, ctx);
    if (v) anyFilled = true;
    return v;
  });
  return anyFilled ? out.replace(/\s+/g, ' ').trim() : '';
}

/** Project field keys an expression depends on (company constants excluded). */
export function referencedFields(expr: string, registry: FieldRegistry): string[] {
  const cond = CONDITIONAL.exec(expr);
  if (cond) return [cond[1], ...referencedFields(cond[3], registry), ...referencedFields(cond[4], registry)];
  const atoms = expr.includes('{') ? [...expr.matchAll(/\{([^}]+)\}/g)].map((m) => m[1]) : [expr];
  const keys: string[] = [];
  for (const a of atoms) {
    const e = a.trim();
    if (e.startsWith('$') || /^".*"$/.test(e)) continue;
    if (e.startsWith('@')) {
      keys.push(...(registry.derived[e.slice(1)]?.from ?? []));
      continue;
    }
    keys.push(e.split('|')[0]);
  }
  return keys;
}

/** Field keys a mapping item reads. */
export function itemFields(item: MappingItem, registry: FieldRegistry): string[] {
  if ('value' in item) return referencedFields(item.value, registry);
  if ('en' in item && 'ar' in item) return [...referencedFields(item.en, registry), ...referencedFields(item.ar, registry)];
  if ('check' in item) return [item.check.field];
  if ('photo' in item) return [item.photo.field];
  if ('photoText' in item) return [item.photoText.field];
  return []; // stamp
}

export function isChecked(item: { check: { field: string; option?: string; equals?: string } }, fields: ProjectFields): boolean {
  const raw = fields[item.check.field];
  if (item.check.option !== undefined) {
    if (Array.isArray(raw)) return (raw as string[]).includes(item.check.option);
    return asText(raw) === item.check.option;
  }
  if (item.check.equals !== undefined) return asText(raw) === item.check.equals;
  return Boolean(asText(raw));
}

export function isEmptyValue(v: FieldValue): boolean {
  if (v == null) return true;
  if (typeof v === 'string') return v.trim() === '';
  // a table whose rows are all blank counts as empty
  if (Array.isArray(v)) return (v as unknown[]).every((x) => x && typeof x === 'object' && Object.values(x).every((c) => typeof c === 'string' && !c.trim()));
  return false;
}
