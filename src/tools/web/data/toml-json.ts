import { parse, stringify, TomlDate, TomlError } from 'smol-toml';
import { z } from 'zod';
import { defineTool, ToolError } from '../../../registry.js';
import { deliver, failAt, outputField, pathField, READ_ONLY, readText, resultShape, textField } from './_io.js';
import { parseJson } from './json-studio.js';

// TOML 1.0 with smol-toml (BSD-3-Clause, no dependencies). TOML has no null, and JSON has no dates, inf or nan,
// so those are reported clearly instead of being dropped or changed without a word.

const indent = z.union([z.literal(2), z.literal(4), z.enum(['2', '4'])]).optional().default(2).describe('Indentation: 2 or 4 spaces.');

// RFC 3339 forms TOML has: offset date-time, local date-time, local date, local time.
const DATE_LIKE = /^(?:\d{4}-\d{2}-\d{2}(?:[T ]\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})?)?|\d{2}:\d{2}:\d{2}(?:\.\d+)?)$/i;

const where = (path: string[]) => (path.length ? path.join('.') : 'the top level');

/** A TOML value as JSON data: dates become RFC 3339 strings; inf and nan are refused. */
function toJsonValue(v: unknown, path: string[]): unknown {
  if (v instanceof TomlDate) return v.toISOString().replace(/\.000(?=$|Z|[+-]\d{2}:\d{2}$)/, '');
  if (typeof v === 'number' && !Number.isFinite(v)) {
    throw new ToolError(`The TOML value at ${where(path)} is ${Number.isNaN(v) ? 'nan' : v > 0 ? 'inf' : '-inf'}, which JSON can't represent.`);
  }
  if (Array.isArray(v)) return v.map((x, i) => toJsonValue(x, [...path, String(i)]));
  if (v && typeof v === 'object') {
    const o: Record<string, unknown> = {};
    for (const [k, x] of Object.entries(v)) o[k] = toJsonValue(x, [...path, k]);
    return o;
  }
  return v;
}

/** JSON data ready for TOML: null is refused; with `dates`, RFC 3339 strings become TOML dates. */
function toTomlValue(v: unknown, path: string[], dates: boolean): unknown {
  if (v === null) throw new ToolError(`The JSON value at ${where(path)} is null, and TOML has no null. Remove the key or give it a value.`);
  if (typeof v === 'string' && dates && DATE_LIKE.test(v)) {
    const d = new TomlDate(v);
    if (!Number.isNaN(d.getTime())) return d;
  }
  if (Array.isArray(v)) return v.map((x, i) => toTomlValue(x, [...path, String(i)], dates));
  if (v && typeof v === 'object') {
    const o: Record<string, unknown> = {};
    for (const [k, x] of Object.entries(v)) o[k] = toTomlValue(x, [...path, k], dates);
    return o;
  }
  return v;
}

export function tomlToJson(text: string, indentBy: number): { text: string; value: unknown } {
  let data: unknown;
  try {
    data = parse(text);
  } catch (e) {
    if (e instanceof TomlError) {
      const msg = e.message.replace(/^Invalid TOML document: /, '').split('\n')[0];
      failAt('TOML error', msg, text, { line: e.line, col: e.column });
    }
    throw e;
  }
  const value = toJsonValue(data, []);
  return { text: JSON.stringify(value, null, indentBy) + '\n', value };
}

export function jsonToToml(text: string, dates: boolean): { text: string; value: unknown } {
  const r = parseJson(text);
  if (!r.ok) failAt('Invalid JSON', r.error, text, r.at);
  if (!r.data || typeof r.data !== 'object' || Array.isArray(r.data)) {
    throw new ToolError('TOML needs a JSON object at the top level, like {"title": "Demo"}.');
  }
  const value = toTomlValue(r.data, [], dates);
  return { text: stringify(value), value };
}

const tomlToJsonTool = defineTool({
  name: 'toml_to_json',
  title: 'TOML to JSON',
  description:
    'Convert TOML 1.0 (Cargo.toml, pyproject.toml, config files) to JSON. Dates and times become RFC 3339 strings, such as ' +
    '"1979-05-27T07:32:00-08:00", "1979-05-27" or "07:32:00". inf and nan have no JSON form, so they are an error, and so ' +
    'are integers too big to keep exactly. Errors give line and column. Give "text" or a file "path".',
  inputSchema: z.object({
    text: textField('TOML'),
    path: pathField('TOML'),
    indent,
    output: outputField(),
  }),
  outputSchema: z.object(resultShape),
  annotations: READ_ONLY,
  examples: [{ input: { text: 'title = "Demo"\n[server]\nport = 8080\n' }, output: { result: '{\n  "title": "Demo",\n  "server": {\n    "port": 8080\n  }\n}\n' } }],
  async run(input, ctx) {
    const text = await readText(input, ctx);
    if (!text.trim()) throw new ToolError('The TOML is empty.');
    const r = tomlToJson(text, +input.indent);
    return deliver(r.text, { output: input.output, defaultName: 'data.json', mimeType: 'application/json' }, ctx);
  },
});

const jsonToTomlTool = defineTool({
  name: 'json_to_toml',
  title: 'JSON to TOML',
  description:
    'Convert a JSON object to TOML 1.0. Nested objects become [tables] and arrays of objects become [[arrays of tables]]. ' +
    'TOML has no null, so a null value is an error that names its key. Strings stay strings, unless "dates" is true: then ' +
    'RFC 3339 dates and times ("1979-05-27", "07:32:00", "1979-05-27T07:32:00Z") become TOML dates. Give "text" or a file "path".',
  inputSchema: z.object({
    text: textField('JSON'),
    path: pathField('JSON'),
    dates: z.boolean().optional().default(false).describe('Write strings that are RFC 3339 dates or times as TOML dates. Default false.'),
    output: outputField(),
  }),
  outputSchema: z.object(resultShape),
  annotations: READ_ONLY,
  examples: [{ input: { text: '{"title":"Demo","server":{"port":8080}}' }, output: { result: 'title = "Demo"\n\n[server]\nport = 8080\n' } }],
  async run(input, ctx) {
    const text = await readText(input, ctx);
    if (!text.trim()) throw new ToolError('The JSON is empty.');
    const r = jsonToToml(text, input.dates);
    return deliver(r.text, { output: input.output, defaultName: 'data.toml', mimeType: 'application/toml' }, ctx);
  },
});

export default [tomlToJsonTool, jsonToTomlTool];
