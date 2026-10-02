# Testing (vitest, no Homey runtime)

Config: `test/**/*.test.ts`, `environment: 'node'`, `globals: false` (import `describe/it/expect/vi` explicitly). `test/` and `vitest.config.ts` are excluded from `tsc` and eslint.

## Mock
`templates/test/helpers/mockHomey.ts` provides `createMockHomey(initialSettings, language)` with `settings.get/set` (backed by `_store`), `i18n.getLanguage`, and real timer functions (which `vi.useFakeTimers()` intercepts). Extend it (clock.getTimezone, notifications.createNotification, flow.getTriggerCard → `{trigger: vi.fn()}`) as modules need it — keep it a single shared file. Cast at call sites: `new Mod(homey as never, …)`.

## Pattern
```ts
beforeEach(() => { vi.useFakeTimers(); homey = createMockHomey(); });
afterEach(() => vi.useRealTimers());
it('applies exit delay', async () => {
  await sm.setMode('armed', 30);
  expect(sm.getMode()).toBe('disarmed');
  vi.advanceTimersByTime(30_000);
  expect(sm.getMode()).toBe('armed');
});
```
Use `vi.setSystemTime(new Date('2025-06-01T12:00:00Z'))` for timestamps; use `await vi.advanceTimersByTimeAsync()` when callbacks are async.

## What to cover per module
start state · persistence/restore from settings · every valid + invalid transition · timers (delay, cancel, expiry) · boundaries/bad input · reaction to events from other modules · dedup windows · i18n fallback to `en` for unknown language · regression test for every bug fixed (e.g. dual-capability sensor registers one listener).

## Keep logic testable
Extract pure functions (`classify(device)`, `sensorType`, `FalseAlarmFilter`, schedule-window math with injected clock). Anything needing real devices is verified with `homey app run` on hardware.

## Gate
`npx tsc --noEmit && npm run lint && npx vitest run` (CI runs lint + test, then Athom validate).
