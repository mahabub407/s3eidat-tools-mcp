# Contributing

Thanks for helping! Bug reports, docs fixes, tests and new tools are all welcome, and so are first-time contributors.

## Set up

You need Node.js 22 or newer for development (users only need 20.19+).

```bash
git clone https://github.com/<you>/s3eidat-tools-mcp.git   # your fork
cd s3eidat-tools-mcp
npm ci
npm test
```

`npm test` builds the project and runs every test. To run one file: `npx vitest run test/web/text/slugify.test.ts`.

## Add a tool

One file is one tool, and it registers itself.

1. Create `src/tools/web/<group>/<name>.ts` with a default export of `defineTool({ ... })`.
   [`slugify.ts`](src/tools/web/text/slugify.ts) is a complete example.
2. Add a test in the matching folder, for example `test/web/text/<name>.test.ts`. Use answers you know are right from
   a trusted source, not answers copied from the tool's own output.
3. Mention the tool in `skills/s3eidat-tools/SKILL.md`. A test checks this.
4. Run `npm run docs` to update the generated reference, then `npm test`.

## Ground rules

- **Private by default.** Tools run on the user's machine: no uploads, accounts, API keys or telemetry.
- **Clear descriptions.** Say what the tool does, its limits, and describe every input, because an AI reads them.
- **Few dependencies.** Only permissive licenses (MIT, BSD, Apache, ISC). Please ask in an issue before adding one.
- **One change per pull request.** For anything large, open an issue first so nobody's time is wasted.
- AI-assisted code is fine if you understand it, tested it and can answer questions about it.

## Ideas to start with

These don't exist yet:

- `color_contrast`: WCAG contrast ratio between two colours, with AA/AAA results.
- `color_convert`: convert between HEX, RGB, HSL and OKLCH.
- `toml_to_json` and `json_to_toml`.
- `qr_vcard`: a QR code that saves a contact.
- `calendar_event`: make an `.ics` file for one event.

Comment on an issue, or open one, before you start so two people don't build the same thing.

## License

By contributing, you agree that your work is released under this project's [MIT license](LICENSE).
