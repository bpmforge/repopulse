# Rule Lab draft batch (haiku (Claude Code CLI), rule-lab-fix-draft.v1)

Pairs tried: 19. Rules kept: 11. Thrown out: 8.
Kept rules were appended to the Lab pack as shadow candidates.

| Pair | Advisory | Rule | Kept | Why |
|---|---|---|---|---|
| cve-2026-77318-1 | CVE-2026-77318 | — | no | the model wrote no rule: The weakness is that the /api/connect, /api/stop and /api/healthz handlers accept requests without authentication or Host/Origin checks. The fix does not touch those handlers; it adds a global ManagementRouteSecurityMiddleware in streamable_http_app(). The handler bodies are identical in both files, |
| cve-2026-77318-2 | CVE-2026-77318 | bpm-lab-unauthenticated-mutating-httpx-request | yes | fires on the vulnerable file and is silent on the fixed one |
| cve-2026-86046-1 | CVE-2026-86046 | bpm-lab-tarfile-extract-unfiltered | yes | fires on the vulnerable file and is silent on the fixed one |
| cve-2026-86046-2 | CVE-2026-86046 | — | no | the model wrote no rule: The AFTER file still contains the vulnerable shape: in the `else:` branch taken when `tarfile` lacks `data_filter`, it calls `tf.extract(member, dest_path, set_attrs=True)` with no `filter=` and no path check. That line is textually identical to the BEFORE sink. The only distinguishing context is th |
| cve-2026-77315-1 | CVE-2026-77315 | bpm-lab-unconfined-name-path-open | no | silent on the vulnerable file |
| cve-2026-77315-2 | CVE-2026-77315 | bpm-lab-unvalidated-link-header-next-url | yes | fires on the vulnerable file and is silent on the fixed one |
| cve-2026-77315-3 | CVE-2026-77315 | bpm-lab-unvalidated-param-path-to-open | yes | fires on the vulnerable file and is silent on the fixed one |
| cve-2026-134010-1 | CVE-2026-134010 | bpm-lab-unescaped-attr-template-interpolation | yes | fires on the vulnerable file and is silent on the fixed one |
| cve-2026-134010-2 | CVE-2026-134010 | — | no | the model wrote no rule: The BEFORE and AFTER files are identical in code. The only change is an added comment line, and Opengrep matches on code structure, so comments don't affect matching. The only rule that separates them would key on the absence of a comment (for example, an export of `escapeAttr` with no nearby 'inter |
| cve-2026-114496 | CVE-2026-114496 | — | no | the model wrote no rule: The visible BEFORE and AFTER text is identical, and the only difference (the CWE-88 fix) is in the truncated '… (cut)' section, which I cannot see. The visible code has no command-execution or argument-building sink, so I cannot identify the weakness's source-to-sink shape. Any rule written from the |
| cve-2026-113718 | CVE-2026-113718 | — | no | the model wrote no rule: The only change is repr() to ascii() inside quote(). Both return a Python string literal in the same shape, and the flaw only appears when the emitted script's encoding differs from the one xonsh uses to read it, which this file doesn't show. A pattern on repr() used as a quoting helper would also m |
| cve-2026-129224 | CVE-2026-129224 | bpm-lab-unbounded-recursion-no-depth-guard | yes | fires on the vulnerable file and is silent on the fixed one |
| cve-2026-140095 | CVE-2026-140095 | bpm-lab-nested-quantifier-regex-redos | yes | fires on the vulnerable file and is silent on the fixed one |
| cve-2026-77332 | CVE-2026-77332 | bpm-lab-unsanitized-memory-content-in-markdown-output | yes | fires on the vulnerable file and is silent on the fixed one |
| cve-2026-113724-1 | CVE-2026-113724 | — | no | the model wrote no rule: The BEFORE file has no CWE-59 weakness. It contains no link-following or reparse-point handling, and no file-attribute change. The fix added `clear_readonly`, which refuses reparse points, but that function is absent from BEFORE. The only differences between the files are unconditional versus `os.na |
| cve-2026-113724-2 | CVE-2026-113724 | bpm-lab-chmod-follows-symlink-lstat-mismatch | yes | fires on the vulnerable file and is silent on the fixed one |
| cve-2026-113714-1 | CVE-2026-113714 | bpm-lab-pip-download-direct-to-cache | yes | fires on the vulnerable file and is silent on the fixed one |
| cve-2026-113714-2 | CVE-2026-113714 | bpm-lab-find-links-shared-parent-dir | yes | fires on the vulnerable file and is silent on the fixed one |
| cve-2026-113713 | CVE-2026-113713 | — | no | the model wrote no rule: The fix is a single logic change: the symlink flag is now ANDed with `not self.app_data.transient`, so symlinks are skipped for temporary app-data that gets deleted. Any generic shape for that bug (a boolean flag assigned straight from a user option, with no transient-directory check) is ordinary co |

## Review before the pack was committed (2026-12-03)

Eleven rules passed the pair test. Four of them were taken out of
`bpm-lab.v1.yaml` by hand review before commit, because passing on one pair
does not make a rule general. The other seven went in as shadow candidates;
W30-29 measures them wide before any can start live.

| Rule | Why it was taken out |
|---|---|
| bpm-lab-unauthenticated-mutating-httpx-request | Keys on that project's own helper name (`_mcp_auth_headers`); on other code it fires on every outbound POST. |
| bpm-lab-unvalidated-param-path-to-open | Sanitizer is that project's own function (`validate_path_with_env_config`), and the rule finds path traversal but carries the advisory's SSRF CWE (918). |
| bpm-lab-unsanitized-memory-content-in-markdown-output | Source, sink and sanitizer are that project's own names (`.content`, `.append`, `self._sanitize`); it would fire on most list building. |
| bpm-lab-unbounded-recursion-no-depth-guard | Fires on almost every recursive Python function that does not pass `_depth + 1`. |

Known limits of the seven kept:

- `bpm-lab-tarfile-extract-unfiltered` skips any extract inside an if/else, so it misses a vulnerable extract in a branch.
- `bpm-lab-pip-download-direct-to-cache` and `bpm-lab-find-links-shared-parent-dir` match virtualenv's code shape closely and may never fire elsewhere; measurement will say.
- The model's output varies between runs: cve-2026-86046-1 and -2 are the same file at two paths, yet one got a rule and the other did not.
