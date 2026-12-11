# Artifact provenance

The live release SHA is authoritative in `/version.json`:

```json
{
  "commit": "<live release commit>",
  "releaseCommit": "<live release commit>",
  "version": "<release version>"
}
```

A commit cannot contain its own SHA. The artifacts therefore make two
different, explicit claims:

| Artifact | Field | Claim |
|---|---|---|
| `game/docs/spec-coverage.json` | `evidenceCommit` | The commit whose source tree produced this audit. This is not the live release. |
| `game/docs/spec-coverage.js` | `evidenceCommit` | The same evidence commit. This is the committed source module. |
| `/js/generated/spec-coverage.js` | `evidenceCommit` | The same evidence commit that produced the audit. |
| `/js/generated/spec-coverage.js` | `releaseCommit` | The live release commit serving this file. This field is added by the runtime build. |
| `/version.json` | `commit` and `releaseCommit` | The live release commit. |

The committed JSON and the packaged module must agree on `evidenceCommit`,
`sourceState`, `sourceHash` and `totals`. They must not be read as claims about
the same SHA: the JSON says where the audit came from; the packaged module also
says which release serves it.

The runtime build fails when:

- the packaged commit is not `git rev-parse HEAD`;
- any audited source path is dirty;
- the committed audit is not `committed-tree`;
- the committed JSON and module disagree on a shared field;
- the packaged `releaseCommit` is not the commit being built.

The live release commit is published by `/version.json` as `commit` and
`releaseCommit`. The evidence commit is recorded in
`artifacts/player-session-final/summary.json` as `evidenceCommit` and
`auditRecordCommit`. When those differ, the difference is intentional.
