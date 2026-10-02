# Flow cards (.homeycompose/flow/{triggers,conditions,actions}/<id>.json)

File name = card id. Never put `"id"` conflicts between file name and content.

## Rules the validator enforces (learned the hard way)
- **`titleFormatted` must contain every arg as `[[argName]]`** (missing `[[comment]]` in an action failed validation; missing `titleFormatted` on a trigger with args also fails publish-level validation).
- **`[[x]]` resolves *args*, never *tokens*.** Using an output-token name in `titleFormatted` renders literally. Use plain text for token-only parts.
- Conditions use `!{{is|is not}}` / `!{{was|was not}}` for negation; provide it in every language: `!{{ble|ble ikke}}`.
- `en` is required everywhere; add other languages in the same object. Keep arg `placeholder`, `hint`, dropdown `label`s and token `title`/`example` localized too.
- Tokens: `{name, type: string|number|boolean|image, title, example}`. Always give `example`.
- Arg types: `dropdown` (static values with `id` + `label`), `autocomplete` (needs `registerArgumentAutocompleteListener`), `text`, `number`, `range`, `device` (with `filter`), `time`, `color`.

## Registering (app.ts)
```ts
try {
  const card = this.homey.flow.getTriggerCard('alarm_triggered');
  card.registerRunListener(async (args, state) =>
    (!args.zone || args.zone.id === state.zoneId) &&
    (!args.sensor_type || args.sensor_type === '*' || args.sensor_type === state.sensorType));
  card.registerArgumentAutocompleteListener('zone', zoneAutocomplete);
} catch (err) { this.log(`[warn] alarm_triggered registration failed: ${(err as Error).message}`); }
```
- Fire: `await this.homey.flow.getTriggerCard(id).trigger(tokens, state)` — `tokens` are what flows can read; `state` is only for the run-listener filter.
- Action with output tokens: return an object from `registerRunListener`.
- Condition: return boolean.
- Dropdown wildcard convention: value `'*'` = any.

## Filters done right
- Include/exclude: add a `zone_filter` dropdown (`include`/`exclude`) next to the autocomplete arg; run-listener: `const match = args.zone.id === state.zoneId; return args.zone_filter === 'exclude' ? !match : match;`.
- Adding an arg to an existing card is **backwards-compatible only if** the run-listener treats missing args as wildcard.

## Autocomplete
Return `[{ id, name, description? }]`, filter by `query.toLowerCase()`; share one `zoneAutocomplete` function across cards. Source data from your cache, not a fresh `getZones()` per keystroke.

## Limits of flows from apps
- No API to start a flow by id from a third-party app, nor to create flows (`homey:manager:api` is read-only for flows). Provide triggers + document example flows in README.
- Flow cards of other apps (Chromecast, Pushover…) are not callable from code → expose **global tokens/image tokens** users can plug into those cards.

## Checklist when touching a card
`titleFormatted` has all args · all languages · example on tokens · run-listener null-safe · regenerated `app.json` committed · README flow example updated.
