## Player result

What changes for the player? One or two sentences.

## Scope

- Files or systems changed:
- Runtime code changed: yes / no
- Save format changed: yes / no

## Proof

- [ ] `cd game && npm test` passes
- [ ] `cd game && npm run verify:evidence` passes (when evidence is touched)
- [ ] Screenshots or a browser proof are attached for player-facing changes
- [ ] 600×900 DPR 2, 4× CPU was checked for layout or input changes
- [ ] p95 stays at or below **55 ms** and long tasks at or below **50**
- [ ] No clipping, faded text, disabled proof control or footer overlap
- [ ] Every cited evidence path resolves from the repository root

Commands and results:

```text
paste exact commands and the key numbers
```

## Deploy

- Measured app commit:
- Evidence commit:
- Served `/version.json` on both hosts:
- CI, browser E2E and both deploys green: yes / no

## Limits

What is still open? Name the player-visible gap, the residual size and the phase that causes it. Write "none known" only when that is true.
