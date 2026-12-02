# Rule Lab draft batch (haiku (Claude Code CLI), rule-lab-fix-draft.v1)

Pairs tried: 7. Rules kept: 7. Thrown out: 0.
Dry run: nothing was written to the Lab pack.

| Pair | Advisory | Rule | Kept | Why |
|---|---|---|---|---|
| sast-sql-template | change-suite:sast-sql-template | bpm-lab-sql-query-template-interpolation | yes | fires on the vulnerable file and is silent on the fixed one |
| sast-sql-built-variable | change-suite:sast-sql-built-variable | bpm-lab-knex-raw-tainted-sql | yes | fires on the vulnerable file and is silent on the fixed one |
| sast-exec-destructured | change-suite:sast-exec-destructured | bpm-lab-shell-string-interpolation-exec | yes | fires on the vulnerable file and is silent on the fixed one |
| sast-eval-formula | change-suite:sast-eval-formula | bpm-lab-eval-of-request-input | yes | fires on the vulnerable file and is silent on the fixed one |
| sast-jwt-decode | change-suite:sast-jwt-decode | bpm-lab-jwt-decode-without-verify | yes | fires on the vulnerable file and is silent on the fixed one |
| sast-weak-hash | change-suite:sast-weak-hash | bpm-lab-weak-hash-sha1-md5 | yes | fires on the vulnerable file and is silent on the fixed one |
| sast-random-reset-token | change-suite:sast-random-reset-token | bpm-lab-insecure-random-security-token | yes | fires on the vulnerable file and is silent on the fixed one |
