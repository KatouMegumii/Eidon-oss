## What this PR does

<!-- One paragraph about the behavior you changed, not the files you touched. -->

## Definition of done (all four, or it does not merge)

- [ ] `pnpm verify` passes (type-check / lint / format / test / build)
- [ ] **No new debt**: nothing added to the `structure` / `functionSize` / `testFileSize` baselines;
      if you had to, explain why here and when it will be paid back
- [ ] **Visual values use tokens, controls use primitives**: no new literal colors, shadows or durations;
      a new primitive is listed in `docs/ENGINEERING.md` §5.3, and any new guard is in §9 and was seen to fail when broken
- [ ] **Docs updated**: `docs/ENGINEERING.md` and `docs/ENGINEERING.zh-CN.md` change together when a rule or contract changes

## Checks (run locally; CI runs the frontend ones again)

```bash
pnpm guards    # style and architecture guards
pnpm verify    # types, lint, format, unit tests, build
pnpm size      # first-screen budget (if it grows, move code to a lazy chunk or explain the new budget)
pnpm e2e       # browser smoke tests (required when you touch main-path pages)
```

## Impact

- Route pages / shell: ___
- Style sheets: ___
- IPC commands: ___
- Needs a check on a real machine: ___
