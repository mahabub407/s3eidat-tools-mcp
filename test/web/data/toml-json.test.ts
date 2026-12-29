import { describe, expect, it } from 'vitest';
import tools, { jsonToToml, tomlToJson } from '../../../src/tools/web/data/toml-json.js';
import { call } from '../../helpers.js';

const [t2j, j2t] = tools;
type Out = { result: string };

describe('toml_to_json', () => {
  // Known answer from the issue.
  it('converts the example from the issue', async () => {
    const r = await call<Out>(t2j, { text: 'title = "Demo"\n[server]\nport = 8080\n' });
    expect(JSON.parse(r.result)).toEqual({ title: 'Demo', server: { port: 8080 } });
    expect(JSON.stringify(JSON.parse(r.result))).toBe('{"title":"Demo","server":{"port":8080}}');
  });

  it('turns the four TOML date and time kinds into RFC 3339 strings', () => {
    // Values from the TOML 1.0 spec.
    const v = tomlToJson('odt = 1979-05-27T07:32:00-08:00\nutc = 1979-05-27T07:32:00Z\nldt = 1979-05-27T07:32:00.999\nld = 1979-05-27\nlt = 07:32:00\n', 2).value;
    expect(v).toEqual({
      odt: '1979-05-27T07:32:00-08:00', utc: '1979-05-27T07:32:00Z', ldt: '1979-05-27T07:32:00.999', ld: '1979-05-27', lt: '07:32:00',
    });
  });

  it('reads arrays of tables, inline tables and strings', () => {
    const v = tomlToJson('[[fruit]]\nname = "apple"\n[[fruit]]\nname = "banana"\ncolor = { r = 1, g = 2 }\ns = """\nline"""\n', 2).value;
    expect(v).toEqual({ fruit: [{ name: 'apple' }, { name: 'banana', color: { r: 1, g: 2 }, s: 'line' }] });
  });

  it('refuses inf and nan, which JSON has no form for', () => {
    expect(() => tomlToJson('[a]\nx = inf\n', 2)).toThrow(/a\.x is inf/);
    expect(() => tomlToJson('y = nan\n', 2)).toThrow(/y is nan/);
  });

  it('gives line and column for bad TOML', () => {
    expect(() => tomlToJson('a = 1\nb = \n', 2)).toThrow(/TOML error at line 2, column \d+/);
    expect(() => tomlToJson('a = 1\na = 2\n', 2)).toThrow(/TOML error at line 2/);
  });
});

describe('json_to_toml', () => {
  it('converts the issue example back', async () => {
    const r = await call<Out>(j2t, { text: '{"title":"Demo","server":{"port":8080}}' });
    expect(r.result).toBe('title = "Demo"\n\n[server]\nport = 8080\n');
    expect(tomlToJson(r.result, 2).value).toEqual({ title: 'Demo', server: { port: 8080 } });
  });

  it('gives a clear error for null, naming the key', () => {
    expect(() => jsonToToml('{"a":{"b":[1,null]}}', false)).toThrow(/a\.b\.1 is null, and TOML has no null/);
    expect(() => jsonToToml('{"a":null}', false)).toThrow(/at a is null/);
  });

  it('needs an object at the top', () => {
    expect(() => jsonToToml('[1, 2]', false)).toThrow(/JSON object at the top level/);
    expect(() => jsonToToml('"x"', false)).toThrow(/JSON object at the top level/);
    expect(() => jsonToToml('{"a": 1,}', false)).toThrow(/Invalid JSON/);
  });

  it('keeps date strings as strings unless dates is true', async () => {
    const json = '{"ld":"1979-05-27","odt":"1979-05-27T07:32:00-08:00","lt":"07:32:00","word":"2024-13-45"}';
    expect(jsonToToml(json, false).text).toContain('ld = "1979-05-27"');
    const r = await call<Out>(j2t, { text: json, dates: true });
    expect(r.result).toContain('ld = 1979-05-27\n');
    expect(r.result).toContain('word = "2024-13-45"');
    expect(tomlToJson(r.result, 2).value).toEqual({ ld: '1979-05-27', odt: '1979-05-27T07:32:00-08:00', lt: '07:32:00', word: '2024-13-45' });
  });

  it('writes arrays of objects as arrays of tables and round-trips', () => {
    const data = { name: 'pkg', deps: [{ name: 'a', v: 1.5 }, { name: 'b', on: true }], tags: ['x', 'y'], 'odd key': 'ok' };
    expect(tomlToJson(jsonToToml(JSON.stringify(data), false).text, 2).value).toEqual(data);
  });
});
