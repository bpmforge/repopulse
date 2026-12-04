# Rule precision, per rule (W30-29)

Every rule the rulepacks ship, with its measured precision. 195 of 1364 rules are measured; the rest say "not measured".
Benchmark: true and false positives on the labelled corpus (docs/BENCHMARKS.md). Rule Lab: hits on public
projects judged by the AI judge (docs/design/RULE_LAB.md), measured not yet. The two are never blended.
Regenerated with each rulepack release (`rule-lab:measure --render-only` after `bench`).

| Rule | Benchmark precision | Benchmark TP / FP | Lab precision | Lab real / false | Lab start |
|---|--:|--:|--:|--:|---|
| `age-secret-key` | not measured | — | not measured | — | — |
| `airtable-pat` | not measured | — | not measured | — | — |
| `alibaba-access-key-id` | not measured | — | not measured | — | — |
| `android_kotlin_aes_ecb` | not measured | — | not measured | — | — |
| `android_kotlin_aes_ecb_default` | not measured | — | not measured | — | — |
| `android_kotlin_aes_hardcoded_key` | not measured | — | not measured | — | — |
| `android_kotlin_biometric_without_crypto` | not measured | — | not measured | — | — |
| `android_kotlin_cbc_static_iv` | not measured | — | not measured | — | — |
| `android_kotlin_command_injection` | not measured | — | not measured | — | — |
| `android_kotlin_command_injection_warning` | not measured | — | not measured | — | — |
| `android_kotlin_custom_xor_crypto` | not measured | — | not measured | — | — |
| `android_kotlin_db_on_external_storage` | not measured | — | not measured | — | — |
| `android_kotlin_deeplink_to_webview` | not measured | — | not measured | — | — |
| `android_kotlin_hardcoded` | not measured | — | not measured | — | — |
| `android_kotlin_hiddenui` | not measured | — | not measured | — | — |
| `android_kotlin_insecure_random` | not measured | — | not measured | — | — |
| `android_kotlin_insecure_ssl` | not measured | — | not measured | — | — |
| `android_kotlin_insecure_sslv3` | not measured | — | not measured | — | — |
| `android_kotlin_insecure_tls_version` | not measured | — | not measured | — | — |
| `android_kotlin_intent_redirection` | not measured | — | not measured | — | — |
| `android_kotlin_jackson_deserialize` | not measured | — | not measured | — | — |
| `android_kotlin_local_server_socket` | not measured | — | not measured | — | — |
| `android_kotlin_logging` | not measured | — | not measured | — | — |
| `android_kotlin_md5` | not measured | — | not measured | — | — |
| `android_kotlin_oauth_custom_scheme_redirect` | not measured | — | not measured | — | — |
| `android_kotlin_object_deserialization` | not measured | — | not measured | — | — |
| `android_kotlin_pending_intent_not_immutable` | not measured | — | not measured | — | — |
| `android_kotlin_provider_path_traversal` | not measured | — | not measured | — | — |
| `android_kotlin_rn_exposed_react_method` | not measured | — | not measured | — | — |
| `android_kotlin_rsa_no_oaep` | not measured | — | not measured | — | — |
| `android_kotlin_sensitive_input_keyboard_cache` | not measured | — | not measured | — | — |
| `android_kotlin_sensitive_notification` | not measured | — | not measured | — | — |
| `android_kotlin_sha1` | not measured | — | not measured | — | — |
| `android_kotlin_sql_raw_query` | not measured | — | not measured | — | — |
| `android_kotlin_weak_ciphers` | not measured | — | not measured | — | — |
| `android_kotlin_weak_hash` | not measured | — | not measured | — | — |
| `android_kotlin_weak_iv` | not measured | — | not measured | — | — |
| `android_kotlin_weak_key_size` | not measured | — | not measured | — | — |
| `android_kotlin_weak_tls_cipher_suite` | not measured | — | not measured | — | — |
| `android_kotlin_webview` | not measured | — | not measured | — | — |
| `android_kotlin_webview_allow_file_from_url` | not measured | — | not measured | — | — |
| `android_kotlin_webview_debug` | not measured | — | not measured | — | — |
| `android_kotlin_webview_external` | not measured | — | not measured | — | — |
| `android_kotlin_webview_ignore_ssl` | not measured | — | not measured | — | — |
| `android_kotlin_webview_mixed_content` | not measured | — | not measured | — | — |
| `android_kotlin_webview_set_allow_file_access` | not measured | — | not measured | — | — |
| `android_kotlin_world_read_write` | not measured | — | not measured | — | — |
| `android_kotlin_world_readable` | not measured | — | not measured | — | — |
| `android_kotlin_world_writable` | not measured | — | not measured | — | — |
| `android_kotlin_xml_decoder_xxe` | not measured | — | not measured | — | — |
| `android_kotlin_xmlinputfactory_xxe` | not measured | — | not measured | — | — |
| `android_kotlin_xmlinputfactory_xxe_enabled` | not measured | — | not measured | — | — |
| `android_kotlin_zip_slip` | not measured | — | not measured | — | — |
| `anthropic-api-key` | not measured | — | not measured | — | — |
| `architecture.cycle` | not measured | — | not measured | — | — |
| `architecture.god_module` | not measured | — | not measured | — | — |
| `architecture.orphan_cluster` | not measured | — | not measured | — | — |
| `artifactory-api-key` | not measured | — | not measured | — | — |
| `aspnet-controller-entrypoint` | not measured | — | not measured | — | — |
| `atlassian-api-token` | not measured | — | not measured | — | — |
| `aws-access-key-id` | not measured | — | not measured | — | — |
| `aws-secret-access-key` | not measured | — | not measured | — | — |
| `azure-ad-client-secret` | not measured | — | not measured | — | — |
| `azure-storage-account-key` | not measured | — | not measured | — | — |
| `bitbucket-token` | not measured | — | not measured | — | — |
| `bpm-ai-agent-file-conceal` | not measured | — | not measured | — | — |
| `bpm-ai-agent-file-exfil` | not measured | — | not measured | — | — |
| `bpm-ai-agent-file-hidden-unicode` | not measured | — | not measured | — | — |
| `bpm-ai-agent-file-override` | not measured | — | not measured | — | — |
| `bpm-ai-agent-file-remote-exec` | not measured | — | not measured | — | — |
| `bpm-ai-agent-permissions-bypassed` | not measured | — | not measured | — | — |
| `bpm-ai-agent-permissions-bypassed-py` | not measured | — | not measured | — | — |
| `bpm-ai-agent-settings-bypass` | not measured | — | not measured | — | — |
| `bpm-ai-mcp-tool-poisoning` | not measured | — | not measured | — | — |
| `bpm-ai-mcp-tool-poisoning-py` | not measured | — | not measured | — | — |
| `bpm-ai-untrusted-system-prompt` | not measured | — | not measured | — | — |
| `bpm-ai-untrusted-system-prompt-py` | not measured | — | not measured | — | — |
| `bpm-c-alloc-unchecked` | not measured | — | not measured | — | — |
| `bpm-c-alloca-variable-size` | not measured | — | not measured | — | — |
| `bpm-c-command-built-string` | not measured | — | not measured | — | — |
| `bpm-c-format-string-variable` | not measured | — | not measured | — | — |
| `bpm-c-gets` | not measured | — | not measured | — | — |
| `bpm-c-memcpy-sizeof-pointer` | not measured | — | not measured | — | — |
| `bpm-c-rand-for-secret` | not measured | — | not measured | — | — |
| `bpm-c-realloc-self-assign` | not measured | — | not measured | — | — |
| `bpm-c-scanf-unbounded-string` | not measured | — | not measured | — | — |
| `bpm-c-sprintf-unbounded` | not measured | — | not measured | — | — |
| `bpm-c-strncpy-unterminated` | not measured | — | not measured | — | — |
| `bpm-c-unbounded-string-copy` | not measured | — | not measured | — | — |
| `bpm-ch-bare-except-py` | 100.0% | 1 / 0 | not measured | — | — |
| `bpm-ch-catch-all-fallback-cpp` | not measured | — | not measured | — | — |
| `bpm-ch-cs-catch-continue-in-loop` | not measured | — | not measured | — | — |
| `bpm-ch-cs-empty-catch` | not measured | — | not measured | — | — |
| `bpm-ch-cs-prose-padding` | not measured | — | not measured | — | — |
| `bpm-ch-cs-silent-fallback` | not measured | — | not measured | — | — |
| `bpm-ch-cs-step-narration` | not measured | — | not measured | — | — |
| `bpm-ch-cs-stub-as-feature` | not measured | — | not measured | — | — |
| `bpm-ch-cs-what-comment` | not measured | — | not measured | — | — |
| `bpm-ch-emoji-comment` | 100.0% | 1 / 0 | not measured | — | — |
| `bpm-ch-emoji-comment-py` | 100.0% | 1 / 0 | not measured | — | — |
| `bpm-ch-empty-catch` | 100.0% | 4 / 0 | not measured | — | — |
| `bpm-ch-empty-catch-cpp` | not measured | — | not measured | — | — |
| `bpm-ch-empty-except-py` | 100.0% | 2 / 0 | not measured | — | — |
| `bpm-ch-go-discarded-error` | not measured | — | not measured | — | — |
| `bpm-ch-go-panic-in-library` | not measured | — | not measured | — | — |
| `bpm-ch-go-stub-as-feature` | not measured | — | not measured | — | — |
| `bpm-ch-go-swallowed-error` | not measured | — | not measured | — | — |
| `bpm-ch-go-what-comment` | not measured | — | not measured | — | — |
| `bpm-ch-java-empty-catch` | not measured | — | not measured | — | — |
| `bpm-ch-java-silent-fallback-return` | not measured | — | not measured | — | — |
| `bpm-ch-java-stub-as-feature` | not measured | — | not measured | — | — |
| `bpm-ch-java-try-catch-in-loop` | not measured | — | not measured | — | — |
| `bpm-ch-jvm-prose-padding` | not measured | — | not measured | — | — |
| `bpm-ch-jvm-step-narration` | not measured | — | not measured | — | — |
| `bpm-ch-jvm-what-comment` | not measured | — | not measured | — | — |
| `bpm-ch-kt-empty-catch` | not measured | — | not measured | — | — |
| `bpm-ch-kt-global-scope` | not measured | — | not measured | — | — |
| `bpm-ch-kt-non-null-assertion` | not measured | — | not measured | — | — |
| `bpm-ch-kt-run-blocking` | not measured | — | not measured | — | — |
| `bpm-ch-kt-run-catching-swallow` | not measured | — | not measured | — | — |
| `bpm-ch-kt-silent-fallback` | not measured | — | not measured | — | — |
| `bpm-ch-kt-todo-stub` | not measured | — | not measured | — | — |
| `bpm-ch-php-empty-catch` | not measured | — | not measured | — | — |
| `bpm-ch-php-prose-padding` | not measured | — | not measured | — | — |
| `bpm-ch-php-silent-fallback` | not measured | — | not measured | — | — |
| `bpm-ch-php-step-narration` | not measured | — | not measured | — | — |
| `bpm-ch-php-stub-as-feature` | not measured | — | not measured | — | — |
| `bpm-ch-php-what-comment` | not measured | — | not measured | — | — |
| `bpm-ch-prose-padding` | 100.0% | 1 / 0 | not measured | — | — |
| `bpm-ch-prose-padding-py` | 100.0% | 1 / 0 | not measured | — | — |
| `bpm-ch-rb-empty-rescue` | not measured | — | not measured | — | — |
| `bpm-ch-rb-prose-padding` | not measured | — | not measured | — | — |
| `bpm-ch-rb-rescue-nil-modifier` | not measured | — | not measured | — | — |
| `bpm-ch-rb-silent-fallback` | not measured | — | not measured | — | — |
| `bpm-ch-rb-step-narration` | not measured | — | not measured | — | — |
| `bpm-ch-rb-stub-as-feature` | not measured | — | not measured | — | — |
| `bpm-ch-rb-what-comment` | not measured | — | not measured | — | — |
| `bpm-ch-rs-discarded-write` | not measured | — | not measured | — | — |
| `bpm-ch-rs-panic-in-lib` | not measured | — | not measured | — | — |
| `bpm-ch-rs-stub-as-feature` | not measured | — | not measured | — | — |
| `bpm-ch-rs-swallowed-err` | not measured | — | not measured | — | — |
| `bpm-ch-rs-unwrap-in-lib` | not measured | — | not measured | — | — |
| `bpm-ch-rs-what-comment` | not measured | — | not measured | — | — |
| `bpm-ch-silent-fallback-return` | 100.0% | 2 / 0 | not measured | — | — |
| `bpm-ch-silent-fallback-return-py` | 100.0% | 2 / 0 | not measured | — | — |
| `bpm-ch-step-narration` | 100.0% | 1 / 0 | not measured | — | — |
| `bpm-ch-step-narration-py` | 100.0% | 1 / 0 | not measured | — | — |
| `bpm-ch-stub-as-feature` | 100.0% | 1 / 0 | not measured | — | — |
| `bpm-ch-stub-as-feature-py` | 100.0% | 5 / 0 | not measured | — | — |
| `bpm-ch-stub-fake-success-c` | not measured | — | not measured | — | — |
| `bpm-ch-sw-empty-catch` | not measured | — | not measured | — | — |
| `bpm-ch-sw-force-cast` | not measured | — | not measured | — | — |
| `bpm-ch-sw-try-bang` | not measured | — | not measured | — | — |
| `bpm-ch-try-catch-in-loop` | 100.0% | 1 / 0 | not measured | — | — |
| `bpm-ch-try-except-in-loop-py` | 100.0% | 1 / 0 | not measured | — | — |
| `bpm-ch-what-comment` | 100.0% | 1 / 0 | not measured | — | — |
| `bpm-ch-what-comment-c` | not measured | — | not measured | — | — |
| `bpm-ch-what-comment-py` | 100.0% | 1 / 0 | not measured | — | — |
| `bpm-cs-cert-validation-disabled` | not measured | — | not measured | — | — |
| `bpm-cs-insecure-random-token` | not measured | — | not measured | — | — |
| `bpm-cs-json-type-name-handling` | not measured | — | not measured | — | — |
| `bpm-cs-jwt-unsigned-accepted` | not measured | — | not measured | — | — |
| `bpm-cs-shell-command-built` | not measured | — | not measured | — | — |
| `bpm-cs-sql-string-concat` | not measured | — | not measured | — | — |
| `bpm-cs-unsafe-deserializer` | not measured | — | not measured | — | — |
| `bpm-cs-weak-hash-password` | not measured | — | not measured | — | — |
| `bpm-cs-xml-dtd-processing` | not measured | — | not measured | — | — |
| `bpm-flow-cmd-c` | not measured | — | not measured | — | — |
| `bpm-flow-copy-c` | not measured | — | not measured | — | — |
| `bpm-flow-format-c` | not measured | — | not measured | — | — |
| `bpm-flow-path-c` | not measured | — | not measured | — | — |
| `bpm-flow-size-c` | not measured | — | not measured | — | — |
| `bpm-framework-aspnet-cookie-insecure` | not measured | — | not measured | — | — |
| `bpm-framework-aspnet-cors-allowanyorigin` | not measured | — | not measured | — | — |
| `bpm-framework-aspnet-disable-antiforgery` | not measured | — | not measured | — | — |
| `bpm-framework-aspnet-html-raw-xss` | not measured | — | not measured | — | — |
| `bpm-framework-aspnet-overposting-bind` | not measured | — | not measured | — | — |
| `bpm-framework-aspnet-sql-raw` | not measured | — | not measured | — | — |
| `bpm-framework-django-eval-exec-request-data` | not measured | — | not measured | — | — |
| `bpm-framework-django-raw-sql-injection` | not measured | — | not measured | — | — |
| `bpm-framework-drizzle-execute-string-concat` | not measured | — | not measured | — | — |
| `bpm-framework-drizzle-sql-raw-injection` | not measured | — | not measured | — | — |
| `bpm-framework-echo-sql-injection` | not measured | — | not measured | — | — |
| `bpm-framework-express-route-body-no-validation` | not measured | — | not measured | — | — |
| `bpm-framework-fastify-reply-send-unsanitized` | not measured | — | not measured | — | — |
| `bpm-framework-fastify-route-missing-schema` | not measured | — | not measured | — | — |
| `bpm-framework-fastify-route-missing-schema-3arg` | not measured | — | not measured | — | — |
| `bpm-framework-gin-cors-allow-all` | not measured | — | not measured | — | — |
| `bpm-framework-gin-path-traversal-fileserve` | not measured | — | not measured | — | — |
| `bpm-framework-gin-sql-injection` | not measured | — | not measured | — | — |
| `bpm-framework-gin-trusted-all-proxies` | not measured | — | not measured | — | — |
| `bpm-framework-laravel-blade-xss` | not measured | — | not measured | — | — |
| `bpm-framework-laravel-env-outside-config` | not measured | — | not measured | — | — |
| `bpm-framework-laravel-mass-assignment` | not measured | — | not measured | — | — |
| `bpm-framework-laravel-sql-injection-raw` | not measured | — | not measured | — | — |
| `bpm-framework-laravel-unvalidated-redirect` | not measured | — | not measured | — | — |
| `bpm-framework-rails-send-constantize-params` | not measured | — | not measured | — | — |
| `bpm-framework-react-dangerous-html` | not measured | — | not measured | — | — |
| `bpm-framework-react-target-blank-noopener` | not measured | — | not measured | — | — |
| `bpm-framework-react-unsafe-href` | not measured | — | not measured | — | — |
| `bpm-framework-spring-actuator-exposure` | not measured | — | not measured | — | — |
| `bpm-framework-spring-cors-wildcard` | not measured | — | not measured | — | — |
| `bpm-framework-spring-csrf-disabled` | not measured | — | not measured | — | — |
| `bpm-framework-spring-permitall-broad` | not measured | — | not measured | — | — |
| `bpm-framework-spring-spel-injection` | not measured | — | not measured | — | — |
| `bpm-go-http-server-no-timeout` | not measured | — | not measured | — | — |
| `bpm-go-math-rand-secret` | not measured | — | not measured | — | — |
| `bpm-go-open-redirect` | 100.0% | 1 / 0 | not measured | — | — |
| `bpm-go-shell-exec-dynamic` | 100.0% | 1 / 0 | not measured | — | — |
| `bpm-go-sql-string-build` | 100.0% | 1 / 0 | not measured | — | — |
| `bpm-go-tls-insecure-skip-verify` | not measured | — | not measured | — | — |
| `bpm-go-weak-hash-credential` | not measured | — | not measured | — | — |
| `bpm-house-control-char-in-string-literal` | not measured | — | not measured | — | — |
| `bpm-house-non-js-regex-anchor` | not measured | — | not measured | — | — |
| `bpm-idor-aspnet` | not measured | — | not measured | — | — |
| `bpm-idor-express` | not measured | — | not measured | — | — |
| `bpm-idor-gin` | not measured | — | not measured | — | — |
| `bpm-idor-python` | not measured | — | not measured | — | — |
| `bpm-idor-rails` | not measured | — | not measured | — | — |
| `bpm-idor-spring` | not measured | — | not measured | — | — |
| `bpm-inj-cmd-cs` | not measured | — | not measured | — | — |
| `bpm-inj-cmd-go` | 100.0% | 1 / 0 | not measured | — | — |
| `bpm-inj-cmd-java` | 82.1% | 78 / 17 | not measured | — | — |
| `bpm-inj-cmd-js` | 100.0% | 2 / 0 | not measured | — | — |
| `bpm-inj-cmd-kt` | not measured | — | not measured | — | — |
| `bpm-inj-cmd-py` | 100.0% | 2 / 0 | not measured | — | — |
| `bpm-inj-cmd-rs` | not measured | — | not measured | — | — |
| `bpm-inj-deserialize-cs` | not measured | — | not measured | — | — |
| `bpm-inj-deserialize-go` | 100.0% | 1 / 0 | not measured | — | — |
| `bpm-inj-deserialize-java` | 100.0% | 1 / 0 | not measured | — | — |
| `bpm-inj-deserialize-kt` | not measured | — | not measured | — | — |
| `bpm-inj-deserialize-py` | 100.0% | 2 / 0 | not measured | — | — |
| `bpm-inj-dom-xss-js` | 100.0% | 1 / 0 | not measured | — | — |
| `bpm-inj-ldap-java` | 84.1% | 37 / 7 | not measured | — | — |
| `bpm-inj-path-cs` | not measured | — | not measured | — | — |
| `bpm-inj-path-go` | 100.0% | 1 / 0 | not measured | — | — |
| `bpm-inj-path-java` | 77.6% | 152 / 44 | not measured | — | — |
| `bpm-inj-path-js` | 100.0% | 2 / 0 | not measured | — | — |
| `bpm-inj-path-kt` | not measured | — | not measured | — | — |
| `bpm-inj-path-py` | 100.0% | 2 / 0 | not measured | — | — |
| `bpm-inj-path-rs` | not measured | — | not measured | — | — |
| `bpm-inj-redirect-cs` | not measured | — | not measured | — | — |
| `bpm-inj-redirect-go` | 100.0% | 1 / 0 | not measured | — | — |
| `bpm-inj-redirect-java` | 100.0% | 17 / 0 | not measured | — | — |
| `bpm-inj-redirect-js` | 100.0% | 1 / 0 | not measured | — | — |
| `bpm-inj-redirect-kt` | not measured | — | not measured | — | — |
| `bpm-inj-redirect-py` | 100.0% | 1 / 0 | not measured | — | — |
| `bpm-inj-redirect-rs` | not measured | — | not measured | — | — |
| `bpm-inj-sql-cs` | not measured | — | not measured | — | — |
| `bpm-inj-sql-go` | 100.0% | 2 / 0 | not measured | — | — |
| `bpm-inj-sql-java` | 81.2% | 233 / 54 | not measured | — | — |
| `bpm-inj-sql-js` | 100.0% | 3 / 0 | not measured | — | — |
| `bpm-inj-sql-kt` | not measured | — | not measured | — | — |
| `bpm-inj-sql-py` | 100.0% | 2 / 0 | not measured | — | — |
| `bpm-inj-sql-rs` | not measured | — | not measured | — | — |
| `bpm-inj-ssrf-cs` | not measured | — | not measured | — | — |
| `bpm-inj-ssrf-go` | 100.0% | 1 / 0 | not measured | — | — |
| `bpm-inj-ssrf-java` | 100.0% | 1 / 0 | not measured | — | — |
| `bpm-inj-ssrf-js` | 100.0% | 1 / 0 | not measured | — | — |
| `bpm-inj-ssrf-kt` | not measured | — | not measured | — | — |
| `bpm-inj-ssrf-py` | 100.0% | 1 / 0 | not measured | — | — |
| `bpm-inj-ssrf-rs` | not measured | — | not measured | — | — |
| `bpm-inj-trust-java` | 78.3% | 72 / 20 | not measured | — | — |
| `bpm-inj-xpath-java` | 89.7% | 26 / 3 | not measured | — | — |
| `bpm-inj-xss-cs` | not measured | — | not measured | — | — |
| `bpm-inj-xss-go` | 100.0% | 1 / 0 | not measured | — | — |
| `bpm-inj-xss-java` | 75.4% | 184 / 60 | not measured | — | — |
| `bpm-inj-xss-js` | 100.0% | 1 / 0 | not measured | — | — |
| `bpm-inj-xss-py` | 100.0% | 1 / 0 | not measured | — | — |
| `bpm-inj-xss-rs` | not measured | — | not measured | — | — |
| `bpm-java-command-concat` | 22.8% | 47 / 159 | not measured | — | — |
| `bpm-java-cookie-insecure` | 100.0% | 36 / 0 | not measured | — | — |
| `bpm-java-hostname-verification-disabled` | not measured | — | not measured | — | — |
| `bpm-java-insecure-random-token` | not measured | — | not measured | — | — |
| `bpm-java-jwt-unverified` | not measured | — | not measured | — | — |
| `bpm-java-sql-string-concat` | 31.3% | 55 / 121 | not measured | — | — |
| `bpm-java-trust-all-certificates` | not measured | — | not measured | — | — |
| `bpm-java-unsafe-deserialization` | 100.0% | 1 / 0 | not measured | — | — |
| `bpm-java-weak-cipher` | 100.0% | 164 / 0 | not measured | — | — |
| `bpm-java-weak-hash` | 100.0% | 140 / 0 | not measured | — | — |
| `bpm-java-weak-hash-secret` | not measured | — | not measured | — | — |
| `bpm-java-weak-random` | 100.0% | 218 / 0 | not measured | — | — |
| `bpm-java-xxe-parser` | not measured | — | not measured | — | — |
| `bpm-js-child-process-concat` | 100.0% | 3 / 0 | not measured | — | — |
| `bpm-js-eval-dynamic` | 100.0% | 2 / 0 | not measured | — | — |
| `bpm-js-jwt-verify-disabled` | 100.0% | 2 / 0 | not measured | — | — |
| `bpm-js-math-random-token` | 100.0% | 2 / 0 | not measured | — | — |
| `bpm-js-sql-string-concat` | 100.0% | 13 / 0 | not measured | — | — |
| `bpm-js-weak-hash` | 100.0% | 2 / 0 | not measured | — | — |
| `bpm-kt-android-cleartext-traffic` | not measured | — | not measured | — | — |
| `bpm-kt-android-exported-component` | not measured | — | not measured | — | — |
| `bpm-kt-hostname-verification-disabled` | not measured | — | not measured | — | — |
| `bpm-kt-insecure-random-token` | not measured | — | not measured | — | — |
| `bpm-kt-sql-string-concat` | not measured | — | not measured | — | — |
| `bpm-kt-trust-all-certificates` | not measured | — | not measured | — | — |
| `bpm-kt-trust-manager-accepts-all` | not measured | — | not measured | — | — |
| `bpm-kt-weak-hash-secret` | not measured | — | not measured | — | — |
| `bpm-kt-webview-file-access` | not measured | — | not measured | — | — |
| `bpm-kt-webview-js-bridge` | not measured | — | not measured | — | — |
| `bpm-lab-chmod-follows-symlink-lstat-mismatch` | not measured | — | not measured | — | — |
| `bpm-lab-find-links-shared-parent-dir` | not measured | — | not measured | — | — |
| `bpm-lab-nested-quantifier-regex-redos` | not measured | — | not measured | — | — |
| `bpm-lab-pip-download-direct-to-cache` | not measured | — | not measured | — | — |
| `bpm-lab-tarfile-extract-unfiltered` | not measured | — | not measured | — | — |
| `bpm-lab-unescaped-attr-template-interpolation` | not measured | — | not measured | — | — |
| `bpm-lab-unvalidated-link-header-next-url` | not measured | — | not measured | — | — |
| `bpm-llm-output-exec` | not measured | — | not measured | — | — |
| `bpm-llm-output-exec-py` | not measured | — | not measured | — | — |
| `bpm-llm-output-injection` | not measured | — | not measured | — | — |
| `bpm-llm-output-injection-py` | not measured | — | not measured | — | — |
| `bpm-llm-output-jinja-safe` | not measured | — | not measured | — | — |
| `bpm-llm-output-json-unvalidated` | not measured | — | not measured | — | — |
| `bpm-llm-output-json-unvalidated-py` | not measured | — | not measured | — | — |
| `bpm-log-and-reraise-py` | 100.0% | 2 / 0 | not measured | — | — |
| `bpm-log-and-rethrow` | 100.0% | 2 / 0 | not measured | — | — |
| `bpm-log-c-debug-print` | not measured | — | not measured | — | — |
| `bpm-log-console-in-prod` | 66.7% | 2 / 1 | not measured | — | — |
| `bpm-log-cs-and-rethrow` | not measured | — | not measured | — | — |
| `bpm-log-cs-console-in-web` | not measured | — | not measured | — | — |
| `bpm-log-cs-secret-field` | not measured | — | not measured | — | — |
| `bpm-log-go-injection` | not measured | — | not measured | — | — |
| `bpm-log-go-log-and-return` | not measured | — | not measured | — | — |
| `bpm-log-go-print-in-prod` | not measured | — | not measured | — | — |
| `bpm-log-go-secret-field` | not measured | — | not measured | — | — |
| `bpm-log-injection` | 75.0% | 3 / 1 | not measured | — | — |
| `bpm-log-injection-py` | 100.0% | 3 / 0 | not measured | — | — |
| `bpm-log-java-and-rethrow` | not measured | — | not measured | — | — |
| `bpm-log-java-injection` | not measured | — | not measured | — | — |
| `bpm-log-java-print-stack-trace` | not measured | — | not measured | — | — |
| `bpm-log-java-secret-field` | not measured | — | not measured | — | — |
| `bpm-log-java-stdout-in-prod` | not measured | — | not measured | — | — |
| `bpm-log-kt-and-rethrow` | not measured | — | not measured | — | — |
| `bpm-log-kt-print-stack-trace` | not measured | — | not measured | — | — |
| `bpm-log-kt-println-in-lib` | not measured | — | not measured | — | — |
| `bpm-log-kt-secret-field` | not measured | — | not measured | — | — |
| `bpm-log-kt-secret-in-log` | not measured | — | not measured | — | — |
| `bpm-log-kt-stdout-in-prod` | not measured | — | not measured | — | — |
| `bpm-log-php-and-rethrow` | not measured | — | not measured | — | — |
| `bpm-log-php-debug-dump` | not measured | — | not measured | — | — |
| `bpm-log-php-secret-field` | not measured | — | not measured | — | — |
| `bpm-log-print-in-prod-py` | 100.0% | 1 / 0 | not measured | — | — |
| `bpm-log-rb-and-reraise` | not measured | — | not measured | — | — |
| `bpm-log-rb-secret-field` | not measured | — | not measured | — | — |
| `bpm-log-rb-stdout-in-app` | not measured | — | not measured | — | — |
| `bpm-log-rs-dbg-macro` | not measured | — | not measured | — | — |
| `bpm-log-rs-print-in-lib` | not measured | — | not measured | — | — |
| `bpm-log-rs-secret-field` | not measured | — | not measured | — | — |
| `bpm-log-secret-field` | 100.0% | 2 / 0 | not measured | — | — |
| `bpm-log-secret-field-py` | 100.0% | 3 / 0 | not measured | — | — |
| `bpm-log-sw-print-in-lib` | not measured | — | not measured | — | — |
| `bpm-log-sw-secret-in-log` | not measured | — | not measured | — | — |
| `bpm-owasp-a01-admin-route-missing-role-check` | not measured | — | not measured | — | — |
| `bpm-owasp-a01-client-trusted-role` | not measured | — | not measured | — | — |
| `bpm-owasp-a01-client-trusted-role-go` | not measured | — | not measured | — | — |
| `bpm-owasp-a01-client-trusted-role-php` | not measured | — | not measured | — | — |
| `bpm-owasp-a01-client-trusted-role-python` | not measured | — | not measured | — | — |
| `bpm-owasp-a01-cors-wildcard` | not measured | — | not measured | — | — |
| `bpm-owasp-a01-directory-listing` | not measured | — | not measured | — | — |
| `bpm-owasp-a02-insecure-random-c` | not measured | — | not measured | — | — |
| `bpm-owasp-a02-insecure-random-go` | not measured | — | not measured | — | — |
| `bpm-owasp-a02-insecure-random-token` | not measured | — | not measured | — | — |
| `bpm-owasp-a02-tls-verify-disabled-go` | not measured | — | not measured | — | — |
| `bpm-owasp-a02-tls-verify-disabled-ts` | not measured | — | not measured | — | — |
| `bpm-owasp-a02-weak-cipher-go` | not measured | — | not measured | — | — |
| `bpm-owasp-a02-weak-cipher-vbnet` | not measured | — | not measured | — | — |
| `bpm-owasp-a02-weak-crypto-c` | not measured | — | not measured | — | — |
| `bpm-owasp-a02-weak-hash` | not measured | — | not measured | — | — |
| `bpm-owasp-a02-weak-hash-go` | not measured | — | not measured | — | — |
| `bpm-owasp-a02-weak-hash-vbnet` | not measured | — | not measured | — | — |
| `bpm-owasp-a03-code-injection-php` | not measured | — | not measured | — | — |
| `bpm-owasp-a03-code-injection-python` | not measured | — | not measured | — | — |
| `bpm-owasp-a03-code-injection-ruby` | not measured | — | not measured | — | — |
| `bpm-owasp-a03-command-injection-c` | not measured | — | not measured | — | — |
| `bpm-owasp-a03-command-injection-csharp` | not measured | — | not measured | — | — |
| `bpm-owasp-a03-command-injection-exec` | not measured | — | not measured | — | — |
| `bpm-owasp-a03-command-injection-go` | not measured | — | not measured | — | — |
| `bpm-owasp-a03-command-injection-java` | not measured | — | not measured | — | — |
| `bpm-owasp-a03-command-injection-php` | not measured | — | not measured | — | — |
| `bpm-owasp-a03-command-injection-python` | not measured | — | not measured | — | — |
| `bpm-owasp-a03-command-injection-ruby` | not measured | — | not measured | — | — |
| `bpm-owasp-a03-command-injection-rust` | not measured | — | not measured | — | — |
| `bpm-owasp-a03-command-injection-swift` | not measured | — | not measured | — | — |
| `bpm-owasp-a03-command-injection-vbnet` | not measured | — | not measured | — | — |
| `bpm-owasp-a03-file-inclusion-php` | not measured | — | not measured | — | — |
| `bpm-owasp-a03-format-string-c` | not measured | — | not measured | — | — |
| `bpm-owasp-a03-ldap-injection-java` | not measured | — | not measured | — | — |
| `bpm-owasp-a03-nosql-injection-passthrough` | not measured | — | not measured | — | — |
| `bpm-owasp-a03-path-traversal` | not measured | — | not measured | — | — |
| `bpm-owasp-a03-path-traversal-c` | not measured | — | not measured | — | — |
| `bpm-owasp-a03-path-traversal-csharp` | not measured | — | not measured | — | — |
| `bpm-owasp-a03-path-traversal-go` | not measured | — | not measured | — | — |
| `bpm-owasp-a03-path-traversal-java` | not measured | — | not measured | — | — |
| `bpm-owasp-a03-path-traversal-kotlin` | not measured | — | not measured | — | — |
| `bpm-owasp-a03-path-traversal-php` | not measured | — | not measured | — | — |
| `bpm-owasp-a03-path-traversal-python` | not measured | — | not measured | — | — |
| `bpm-owasp-a03-path-traversal-ruby` | not measured | — | not measured | — | — |
| `bpm-owasp-a03-path-traversal-rust` | not measured | — | not measured | — | — |
| `bpm-owasp-a03-path-traversal-swift` | not measured | — | not measured | — | — |
| `bpm-owasp-a03-sql-injection-go` | not measured | — | not measured | — | — |
| `bpm-owasp-a03-sql-injection-java` | not measured | — | not measured | — | — |
| `bpm-owasp-a03-sql-injection-php` | not measured | — | not measured | — | — |
| `bpm-owasp-a03-sql-injection-python` | not measured | — | not measured | — | — |
| `bpm-owasp-a03-sql-injection-ruby` | not measured | — | not measured | — | — |
| `bpm-owasp-a03-sql-injection-rust` | not measured | — | not measured | — | — |
| `bpm-owasp-a03-sql-injection-swift` | not measured | — | not measured | — | — |
| `bpm-owasp-a03-sql-injection-vbnet` | not measured | — | not measured | — | — |
| `bpm-owasp-a03-sql-string-concat` | not measured | — | not measured | — | — |
| `bpm-owasp-a03-template-injection-go` | not measured | — | not measured | — | — |
| `bpm-owasp-a03-webconfig-validaterequest-disabled` | not measured | — | not measured | — | — |
| `bpm-owasp-a03-webview-xss-swift` | not measured | — | not measured | — | — |
| `bpm-owasp-a03-xpath-injection-java` | not measured | — | not measured | — | — |
| `bpm-owasp-a03-xss-csharp` | not measured | — | not measured | — | — |
| `bpm-owasp-a03-xss-dangerously-set-innerhtml` | not measured | — | not measured | — | — |
| `bpm-owasp-a03-xss-php` | not measured | — | not measured | — | — |
| `bpm-owasp-a04-client-supplied-price` | not measured | — | not measured | — | — |
| `bpm-owasp-a04-mass-assignment` | not measured | — | not measured | — | — |
| `bpm-owasp-a04-unrestricted-file-upload` | not measured | — | not measured | — | — |
| `bpm-owasp-a05-cors-wildcard-csharp` | not measured | — | not measured | — | — |
| `bpm-owasp-a05-cors-wildcard-go` | not measured | — | not measured | — | — |
| `bpm-owasp-a05-cors-wildcard-rust` | not measured | — | not measured | — | — |
| `bpm-owasp-a05-csp-disabled` | not measured | — | not measured | — | — |
| `bpm-owasp-a05-default-credentials` | not measured | — | not measured | — | — |
| `bpm-owasp-a05-error-display-php` | not measured | — | not measured | — | — |
| `bpm-owasp-a05-insecure-transport-php` | not measured | — | not measured | — | — |
| `bpm-owasp-a05-insecure-transport-swift` | not measured | — | not measured | — | — |
| `bpm-owasp-a05-stack-trace-exposure` | not measured | — | not measured | — | — |
| `bpm-owasp-a05-webconfig-cookies-requiressl-false` | not measured | — | not measured | — | — |
| `bpm-owasp-a05-webconfig-customerrors-off` | not measured | — | not measured | — | — |
| `bpm-owasp-a05-webconfig-debug-enabled` | not measured | — | not measured | — | — |
| `bpm-owasp-a05-xxe-java` | not measured | — | not measured | — | — |
| `bpm-owasp-a07-cookie-insecure-flag` | not measured | — | not measured | — | — |
| `bpm-owasp-a07-hardcoded-connection-string-vbnet` | not measured | — | not measured | — | — |
| `bpm-owasp-a07-hardcoded-jwt-secret` | not measured | — | not measured | — | — |
| `bpm-owasp-a07-hardcoded-secret-csharp` | not measured | — | not measured | — | — |
| `bpm-owasp-a07-hardcoded-secret-go` | not measured | — | not measured | — | — |
| `bpm-owasp-a07-hardcoded-secret-kotlin` | not measured | — | not measured | — | — |
| `bpm-owasp-a07-hardcoded-secret-php` | not measured | — | not measured | — | — |
| `bpm-owasp-a07-hardcoded-secret-rust` | not measured | — | not measured | — | — |
| `bpm-owasp-a07-jwt-alg-none` | not measured | — | not measured | — | — |
| `bpm-owasp-a07-plaintext-password-compare` | not measured | — | not measured | — | — |
| `bpm-owasp-a07-plaintext-password-compare-csharp` | not measured | — | not measured | — | — |
| `bpm-owasp-a07-webconfig-cleartext-connectionstring` | not measured | — | not measured | — | — |
| `bpm-owasp-a08-insecure-deserialization-java` | not measured | — | not measured | — | — |
| `bpm-owasp-a08-insecure-deserialization-kotlin` | not measured | — | not measured | — | — |
| `bpm-owasp-a08-insecure-deserialization-php` | not measured | — | not measured | — | — |
| `bpm-owasp-a08-insecure-deserialization-vbnet` | not measured | — | not measured | — | — |
| `bpm-owasp-a09-log-injection` | not measured | — | not measured | — | — |
| `bpm-owasp-a09-sensitive-data-logged` | not measured | — | not measured | — | — |
| `bpm-owasp-a09-sensitive-data-logged-java` | not measured | — | not measured | — | — |
| `bpm-owasp-a09-sensitive-data-logged-php` | not measured | — | not measured | — | — |
| `bpm-owasp-a09-webconfig-trace-enabled` | not measured | — | not measured | — | — |
| `bpm-owasp-a10-ssrf-go` | not measured | — | not measured | — | — |
| `bpm-owasp-a10-ssrf-rust` | not measured | — | not measured | — | — |
| `bpm-owasp-a10-ssrf-user-controlled-url` | not measured | — | not measured | — | — |
| `bpm-owasp-mem-inherently-dangerous-function` | not measured | — | not measured | — | — |
| `bpm-owasp-mem-integer-overflow-malloc` | not measured | — | not measured | — | — |
| `bpm-owasp-mem-unsafe-string-functions` | not measured | — | not measured | — | — |
| `bpm-perf-ai-call-in-loop` | not measured | — | not measured | — | — |
| `bpm-perf-ai-call-in-loop-py` | not measured | — | not measured | — | — |
| `bpm-perf-ai-constant-request` | not measured | — | not measured | — | — |
| `bpm-perf-ai-constant-request-py` | not measured | — | not measured | — | — |
| `bpm-perf-ai-large-inline-prompt` | not measured | — | not measured | — | — |
| `bpm-perf-ai-large-inline-prompt-py` | not measured | — | not measured | — | — |
| `bpm-perf-ai-top-tier-for-yes-no` | not measured | — | not measured | — | — |
| `bpm-perf-ai-top-tier-for-yes-no-py` | not measured | — | not measured | — | — |
| `bpm-perf-await-in-loop` | 100.0% | 3 / 0 | not measured | — | — |
| `bpm-perf-await-in-loop-py` | 100.0% | 1 / 0 | not measured | — | — |
| `bpm-perf-blocking-call-in-async-py` | 100.0% | 2 / 0 | not measured | — | — |
| `bpm-perf-copy-on-append` | 100.0% | 2 / 0 | not measured | — | — |
| `bpm-perf-find-by-key-in-loop` | 100.0% | 2 / 0 | not measured | — | — |
| `bpm-perf-find-by-key-in-loop-py` | 100.0% | 2 / 0 | not measured | — | — |
| `bpm-perf-go-contains-in-loop` | not measured | — | not measured | — | — |
| `bpm-perf-go-db-call-in-loop` | not measured | — | not measured | — | — |
| `bpm-perf-go-defer-in-loop` | not measured | — | not measured | — | — |
| `bpm-perf-go-nested-range-join` | not measured | — | not measured | — | — |
| `bpm-perf-go-prepend-in-loop` | not measured | — | not measured | — | — |
| `bpm-perf-go-regex-compile-in-loop` | not measured | — | not measured | — | — |
| `bpm-perf-go-string-concat-in-loop` | not measured | — | not measured | — | — |
| `bpm-perf-includes-in-loop` | 100.0% | 1 / 0 | not measured | — | — |
| `bpm-perf-java-contains-in-loop` | not measured | — | not measured | — | — |
| `bpm-perf-java-db-call-in-loop` | not measured | — | not measured | — | — |
| `bpm-perf-java-find-by-key-in-loop` | not measured | — | not measured | — | — |
| `bpm-perf-java-regex-compile-in-loop` | not measured | — | not measured | — | — |
| `bpm-perf-java-remove-front-in-loop` | not measured | — | not measured | — | — |
| `bpm-perf-java-string-concat-in-loop` | not measured | — | not measured | — | — |
| `bpm-perf-json-deep-clone` | 100.0% | 1 / 0 | not measured | — | — |
| `bpm-perf-json-deep-clone-py` | 100.0% | 1 / 0 | not measured | — | — |
| `bpm-perf-kt-blocking-in-suspend` | not measured | — | not measured | — | — |
| `bpm-perf-kt-db-call-in-loop` | not measured | — | not measured | — | — |
| `bpm-perf-kt-find-by-key-in-loop` | not measured | — | not measured | — | — |
| `bpm-perf-kt-formatter-in-loop` | not measured | — | not measured | — | — |
| `bpm-perf-kt-regex-compile-in-loop` | not measured | — | not measured | — | — |
| `bpm-perf-kt-remove-front-in-loop` | not measured | — | not measured | — | — |
| `bpm-perf-kt-string-concat-in-loop` | not measured | — | not measured | — | — |
| `bpm-perf-list-concat-in-loop-py` | 100.0% | 1 / 0 | not measured | — | — |
| `bpm-perf-membership-in-list-in-loop-py` | 100.0% | 1 / 0 | not measured | — | — |
| `bpm-perf-orm-call-in-loop` | 100.0% | 2 / 0 | not measured | — | — |
| `bpm-perf-orm-call-in-loop-py` | 100.0% | 4 / 0 | not measured | — | — |
| `bpm-perf-pop-front-in-loop-py` | 100.0% | 1 / 0 | not measured | — | — |
| `bpm-perf-regex-compile-in-loop` | 100.0% | 1 / 0 | not measured | — | — |
| `bpm-perf-regex-compile-in-loop-py` | 100.0% | 1 / 0 | not measured | — | — |
| `bpm-perf-rs-blocking-in-async` | not measured | — | not measured | — | — |
| `bpm-perf-rs-clone-loop-collection` | not measured | — | not measured | — | — |
| `bpm-perf-rs-collect-then-iterate` | not measured | — | not measured | — | — |
| `bpm-perf-rs-db-call-in-loop` | not measured | — | not measured | — | — |
| `bpm-perf-rs-find-in-loop` | not measured | — | not measured | — | — |
| `bpm-perf-rs-regex-compile-in-loop` | not measured | — | not measured | — | — |
| `bpm-perf-rs-remove-front-in-loop` | not measured | — | not measured | — | — |
| `bpm-perf-sql-call-in-loop` | 100.0% | 3 / 0 | not measured | — | — |
| `bpm-perf-string-concat-in-loop` | 100.0% | 1 / 0 | not measured | — | — |
| `bpm-perf-string-concat-in-loop-py` | 100.0% | 2 / 0 | not measured | — | — |
| `bpm-perf-sw-fetch-in-loop` | not measured | — | not measured | — | — |
| `bpm-perf-sw-find-in-loop` | not measured | — | not measured | — | — |
| `bpm-perf-sw-formatter-in-loop` | not measured | — | not measured | — | — |
| `bpm-perf-sw-regex-in-loop` | not measured | — | not measured | — | — |
| `bpm-perf-sw-remove-front-in-loop` | not measured | — | not measured | — | — |
| `bpm-perf-sync-io-in-async` | 100.0% | 2 / 0 | not measured | — | — |
| `bpm-perf-unbounded-gather-py` | 100.0% | 1 / 0 | not measured | — | — |
| `bpm-perf-unbounded-promise-all` | 100.0% | 2 / 0 | not measured | — | — |
| `bpm-php-code-from-request` | not measured | — | not measured | — | — |
| `bpm-php-command-from-request` | not measured | — | not measured | — | — |
| `bpm-php-extract-request` | not measured | — | not measured | — | — |
| `bpm-php-insecure-random-token` | not measured | — | not measured | — | — |
| `bpm-php-secret-loose-compare` | not measured | — | not measured | — | — |
| `bpm-php-sql-from-request` | not measured | — | not measured | — | — |
| `bpm-php-tls-verify-disabled` | not measured | — | not measured | — | — |
| `bpm-php-unserialize-request` | not measured | — | not measured | — | — |
| `bpm-php-weak-hash-password` | not measured | — | not measured | — | — |
| `bpm-php-xml-entity-expansion` | not measured | — | not measured | — | — |
| `bpm-py-eval-dynamic` | 100.0% | 2 / 0 | not measured | — | — |
| `bpm-py-jwt-verify-disabled` | 100.0% | 1 / 0 | not measured | — | — |
| `bpm-py-random-token` | 100.0% | 2 / 0 | not measured | — | — |
| `bpm-py-sql-string-build` | 100.0% | 4 / 0 | not measured | — | — |
| `bpm-py-subprocess-shell-concat` | 100.0% | 4 / 0 | not measured | — | — |
| `bpm-py-weak-hash` | 100.0% | 1 / 0 | not measured | — | — |
| `bpm-rb-code-from-request` | not measured | — | not measured | — | — |
| `bpm-rb-deserialize-request` | not measured | — | not measured | — | — |
| `bpm-rb-file-from-request` | not measured | — | not measured | — | — |
| `bpm-rb-html-safe-request` | not measured | — | not measured | — | — |
| `bpm-rb-insecure-random-token` | not measured | — | not measured | — | — |
| `bpm-rb-open-redirect` | not measured | — | not measured | — | — |
| `bpm-rb-permit-all-params` | not measured | — | not measured | — | — |
| `bpm-rb-shell-interpolation` | not measured | — | not measured | — | — |
| `bpm-rb-sql-from-request` | not measured | — | not measured | — | — |
| `bpm-rb-tls-verify-none` | not measured | — | not measured | — | — |
| `bpm-rb-weak-hash-password` | not measured | — | not measured | — | — |
| `bpm-reach-npm-ejs-render` | not measured | — | not measured | — | — |
| `bpm-reach-npm-ejs-renderfile` | not measured | — | not measured | — | — |
| `bpm-reach-npm-jsonwebtoken-sign` | not measured | — | not measured | — | — |
| `bpm-reach-npm-jsonwebtoken-verify` | not measured | — | not measured | — | — |
| `bpm-reach-npm-lodash-defaultsdeep` | not measured | — | not measured | — | — |
| `bpm-reach-npm-lodash-merge` | not measured | — | not measured | — | — |
| `bpm-reach-npm-lodash-mergewith` | not measured | — | not measured | — | — |
| `bpm-reach-npm-lodash-template` | not measured | — | not measured | — | — |
| `bpm-reach-npm-lodash-tonumber` | not measured | — | not measured | — | — |
| `bpm-reach-npm-lodash-trim` | not measured | — | not measured | — | — |
| `bpm-reach-npm-lodash-trimend` | not measured | — | not measured | — | — |
| `bpm-reach-npm-lodash-zipobjectdeep` | not measured | — | not measured | — | — |
| `bpm-reach-npm-minimist-default` | not measured | — | not measured | — | — |
| `bpm-reach-npm-node-serialize-unserialize` | not measured | — | not measured | — | — |
| `bpm-reach-npm-underscore-template` | not measured | — | not measured | — | — |
| `bpm-reach-pypi-pyyaml-full-load` | not measured | — | not measured | — | — |
| `bpm-reach-pypi-pyyaml-full-load-all` | not measured | — | not measured | — | — |
| `bpm-reach-pypi-pyyaml-load` | not measured | — | not measured | — | — |
| `bpm-reach-pypi-pyyaml-load-all` | not measured | — | not measured | — | — |
| `bpm-rs-predictable-rng-secret` | not measured | — | not measured | — | — |
| `bpm-rs-shell-command-format` | not measured | — | not measured | — | — |
| `bpm-rs-tls-verification-disabled` | not measured | — | not measured | — | — |
| `bpm-rs-truncating-len-cast` | not measured | — | not measured | — | — |
| `bpm-rs-unsafe-without-safety-comment` | not measured | — | not measured | — | — |
| `bpm-rs-weak-hash-password` | not measured | — | not measured | — | — |
| `bpm-sec-cors-credentials-any-origin-go` | not measured | — | not measured | — | — |
| `bpm-sec-cors-credentials-any-origin-java` | not measured | — | not measured | — | — |
| `bpm-sec-cors-credentials-any-origin-js` | not measured | — | not measured | — | — |
| `bpm-sec-cors-credentials-any-origin-py` | not measured | — | not measured | — | — |
| `bpm-sec-csrf-disabled-java` | not measured | — | not measured | — | — |
| `bpm-sec-csrf-disabled-js` | not measured | — | not measured | — | — |
| `bpm-sec-csrf-disabled-py` | not measured | — | not measured | — | — |
| `bpm-sec-shell-dynamic-command-go` | 100.0% | 1 / 0 | not measured | — | — |
| `bpm-sec-shell-dynamic-command-java` | not measured | — | not measured | — | — |
| `bpm-sec-shell-dynamic-command-js` | not measured | — | not measured | — | — |
| `bpm-sec-shell-dynamic-command-py` | 100.0% | 2 / 0 | not measured | — | — |
| `bpm-sec-tls-verify-disabled-go` | not measured | — | not measured | — | — |
| `bpm-sec-tls-verify-disabled-java` | not measured | — | not measured | — | — |
| `bpm-sec-tls-verify-disabled-js` | not measured | — | not measured | — | — |
| `bpm-sec-tls-verify-disabled-py` | not measured | — | not measured | — | — |
| `bpm-secret-aws-access-key` | not measured | — | not measured | — | — |
| `bpm-secret-generic-assignment` | not measured | — | not measured | — | — |
| `bpm-secret-github-pat` | not measured | — | not measured | — | — |
| `bpm-secret-pem-private-key` | not measured | — | not measured | — | — |
| `bpm-secret-slack-token` | not measured | — | not measured | — | — |
| `bpm-secret-stripe-live-key` | not measured | — | not measured | — | — |
| `bpm-slop-delegation-only-wrapper` | not measured | — | not measured | — | — |
| `bpm-slop-delegation-only-wrapper-cpp` | not measured | — | not measured | — | — |
| `bpm-slop-delegation-only-wrapper-csharp` | not measured | — | not measured | — | — |
| `bpm-slop-delegation-only-wrapper-go` | not measured | — | not measured | — | — |
| `bpm-slop-delegation-only-wrapper-java` | not measured | — | not measured | — | — |
| `bpm-slop-delegation-only-wrapper-kotlin` | not measured | — | not measured | — | — |
| `bpm-slop-delegation-only-wrapper-php` | not measured | — | not measured | — | — |
| `bpm-slop-delegation-only-wrapper-python` | not measured | — | not measured | — | — |
| `bpm-slop-delegation-only-wrapper-ruby` | not measured | — | not measured | — | — |
| `bpm-slop-delegation-only-wrapper-rust` | not measured | — | not measured | — | — |
| `bpm-slop-delegation-only-wrapper-swift` | not measured | — | not measured | — | — |
| `bpm-slop-emoji-in-comments-go` | not measured | — | not measured | — | — |
| `bpm-slop-emoji-in-comments-kotlin` | not measured | — | not measured | — | — |
| `bpm-slop-empty-catch` | not measured | — | not measured | — | — |
| `bpm-slop-empty-catch-cpp` | not measured | — | not measured | — | — |
| `bpm-slop-empty-catch-csharp` | not measured | — | not measured | — | — |
| `bpm-slop-empty-catch-go` | not measured | — | not measured | — | — |
| `bpm-slop-empty-catch-java` | not measured | — | not measured | — | — |
| `bpm-slop-empty-catch-kotlin` | not measured | — | not measured | — | — |
| `bpm-slop-empty-catch-php` | not measured | — | not measured | — | — |
| `bpm-slop-empty-catch-python` | not measured | — | not measured | — | — |
| `bpm-slop-empty-catch-ruby` | not measured | — | not measured | — | — |
| `bpm-slop-empty-catch-swift` | not measured | — | not measured | — | — |
| `bpm-slop-fallback-hides-failure` | not measured | — | not measured | — | — |
| `bpm-slop-fallback-hides-failure-c` | not measured | — | not measured | — | — |
| `bpm-slop-fallback-hides-failure-csharp` | not measured | — | not measured | — | — |
| `bpm-slop-fallback-hides-failure-go` | not measured | — | not measured | — | — |
| `bpm-slop-fallback-hides-failure-java` | not measured | — | not measured | — | — |
| `bpm-slop-fallback-hides-failure-kotlin` | not measured | — | not measured | — | — |
| `bpm-slop-fallback-hides-failure-php` | not measured | — | not measured | — | — |
| `bpm-slop-fallback-hides-failure-python` | not measured | — | not measured | — | — |
| `bpm-slop-fallback-hides-failure-ruby` | not measured | — | not measured | — | — |
| `bpm-slop-fallback-hides-failure-rust` | not measured | — | not measured | — | — |
| `bpm-slop-fallback-hides-failure-swift` | not measured | — | not measured | — | — |
| `bpm-slop-hardcoded-env-fallback` | not measured | — | not measured | — | — |
| `bpm-slop-hardcoded-env-fallback-c` | not measured | — | not measured | — | — |
| `bpm-slop-hardcoded-env-fallback-csharp` | not measured | — | not measured | — | — |
| `bpm-slop-hardcoded-env-fallback-go` | not measured | — | not measured | — | — |
| `bpm-slop-hardcoded-env-fallback-java` | not measured | — | not measured | — | — |
| `bpm-slop-hardcoded-env-fallback-kotlin` | not measured | — | not measured | — | — |
| `bpm-slop-hardcoded-env-fallback-php` | not measured | — | not measured | — | — |
| `bpm-slop-hardcoded-env-fallback-python` | not measured | — | not measured | — | — |
| `bpm-slop-hardcoded-env-fallback-ruby` | not measured | — | not measured | — | — |
| `bpm-slop-hardcoded-env-fallback-rust` | not measured | — | not measured | — | — |
| `bpm-slop-hardcoded-env-fallback-superglobal-php` | not measured | — | not measured | — | — |
| `bpm-slop-hardcoded-env-fallback-swift` | not measured | — | not measured | — | — |
| `bpm-slop-llm-output-unvalidated-sink` | not measured | — | not measured | — | — |
| `bpm-slop-prose-padding-c` | not measured | — | not measured | — | — |
| `bpm-slop-prose-padding-csharp` | not measured | — | not measured | — | — |
| `bpm-slop-prose-padding-fake-specificity` | not measured | — | not measured | — | — |
| `bpm-slop-prose-padding-go` | not measured | — | not measured | — | — |
| `bpm-slop-prose-padding-hedging` | not measured | — | not measured | — | — |
| `bpm-slop-prose-padding-java` | not measured | — | not measured | — | — |
| `bpm-slop-prose-padding-kotlin` | not measured | — | not measured | — | — |
| `bpm-slop-prose-padding-param-php` | not measured | — | not measured | — | — |
| `bpm-slop-prose-padding-php` | not measured | — | not measured | — | — |
| `bpm-slop-prose-padding-ruby` | not measured | — | not measured | — | — |
| `bpm-slop-prose-padding-rust` | not measured | — | not measured | — | — |
| `bpm-slop-redundant-null-undefined-check` | not measured | — | not measured | — | — |
| `bpm-slop-step-by-step-narration-csharp` | not measured | — | not measured | — | — |
| `bpm-slop-step-by-step-narration-go` | not measured | — | not measured | — | — |
| `bpm-slop-step-by-step-narration-kotlin` | not measured | — | not measured | — | — |
| `bpm-slop-try-catch-in-loop` | not measured | — | not measured | — | — |
| `bpm-slop-try-catch-in-loop-cpp` | not measured | — | not measured | — | — |
| `bpm-slop-try-catch-in-loop-csharp` | not measured | — | not measured | — | — |
| `bpm-slop-try-catch-in-loop-java` | not measured | — | not measured | — | — |
| `bpm-slop-try-catch-in-loop-kotlin` | not measured | — | not measured | — | — |
| `bpm-slop-try-catch-in-loop-php` | not measured | — | not measured | — | — |
| `bpm-slop-try-catch-in-loop-python` | not measured | — | not measured | — | — |
| `bpm-slop-try-catch-in-loop-ruby` | not measured | — | not measured | — | — |
| `bpm-slop-try-catch-in-loop-swift` | not measured | — | not measured | — | — |
| `bpm-slop-try-parse-fallback` | not measured | — | not measured | — | — |
| `bpm-slop-unimplemented-stub-throw` | not measured | — | not measured | — | — |
| `bpm-slop-unimplemented-stub-throw-c` | not measured | — | not measured | — | — |
| `bpm-slop-unimplemented-stub-throw-cpp` | not measured | — | not measured | — | — |
| `bpm-slop-unimplemented-stub-throw-csharp` | not measured | — | not measured | — | — |
| `bpm-slop-unimplemented-stub-throw-go` | not measured | — | not measured | — | — |
| `bpm-slop-unimplemented-stub-throw-java` | not measured | — | not measured | — | — |
| `bpm-slop-unimplemented-stub-throw-kotlin` | not measured | — | not measured | — | — |
| `bpm-slop-unimplemented-stub-throw-notimplementederror-kotlin` | not measured | — | not measured | — | — |
| `bpm-slop-unimplemented-stub-throw-php` | not measured | — | not measured | — | — |
| `bpm-slop-unimplemented-stub-throw-python` | not measured | — | not measured | — | — |
| `bpm-slop-unimplemented-stub-throw-runtimeexception-java` | not measured | — | not measured | — | — |
| `bpm-slop-unimplemented-stub-throw-rust` | not measured | — | not measured | — | — |
| `bpm-slop-unimplemented-stub-throw-swift` | not measured | — | not measured | — | — |
| `bpm-sw-ats-allow-arbitrary-loads` | not measured | — | not measured | — | — |
| `bpm-sw-hardcoded-key` | not measured | — | not measured | — | — |
| `bpm-sw-url-force-unwrap` | not measured | — | not measured | — | — |
| `bpm-sw-urlsession-trust-all` | not measured | — | not measured | — | — |
| `bpm-sw-weak-hash` | not measured | — | not measured | — | — |
| `bpm-sw-webview-js-interpolation` | not measured | — | not measured | — | — |
| `braintree-access-token` | not measured | — | not measured | — | — |
| `brevo-api-key` | not measured | — | not measured | — | — |
| `buildkite-agent-token` | not measured | — | not measured | — | — |
| `cbc_kotlin_padding_oracle` | not measured | — | not measured | — | — |
| `circleci-pat` | not measured | — | not measured | — | — |
| `class-extends-action-support` | not measured | — | not measured | — | — |
| `clojars-deploy-token` | not measured | — | not measured | — | — |
| `cloudflare-api-token` | not measured | — | not measured | — | — |
| `cloudflare-origin-ca-key` | not measured | — | not measured | — | — |
| `cloudinary-url` | not measured | — | not measured | — | — |
| `consumes-class-star` | not measured | — | not measured | — | — |
| `consumes-method-star` | not measured | — | not measured | — | — |
| `contentful-pat` | not measured | — | not measured | — | — |
| `convention-annotation-class` | not measured | — | not measured | — | — |
| `convention-annotation-class-method` | not measured | — | not measured | — | — |
| `convention-annotation-package-info` | not measured | — | not measured | — | — |
| `csharp_cookies_rule-CookieWithoutHttpOnlyFlag` | not measured | — | not measured | — | — |
| `csharp_cookies_rule-CookieWithoutSSLFlag` | not measured | — | not measured | — | — |
| `csharp_crypto_rule-CertificateValidationDisabled` | not measured | — | not measured | — | — |
| `csharp_crypto_rule-WeakCipherAlgorithm` | not measured | — | not measured | — | — |
| `csharp_crypto_rule-WeakCipherMode` | not measured | — | not measured | — | — |
| `csharp_crypto_rule-WeakHashingFunction` | not measured | — | not measured | — | — |
| `csharp_crypto_rule-WeakRNG` | not measured | — | not measured | — | — |
| `csharp_csrf_rule-Csrf` | not measured | — | not measured | — | — |
| `csharp_deserialization_rule-InsecureDeserialization` | not measured | — | not measured | — | — |
| `csharp_endpoint_rule-UnvalidatedRedirect` | not measured | — | not measured | — | — |
| `csharp_injection_rule-CommandInjection` | not measured | — | not measured | — | — |
| `csharp_injection_rule-LdapInjection` | not measured | — | not measured | — | — |
| `csharp_injection_rule-SQLInjection` | not measured | — | not measured | — | — |
| `csharp_injection_rule-XPathInjection` | not measured | — | not measured | — | — |
| `csharp_injection_rule-XmlDocumentXXEInjection` | not measured | — | not measured | — | — |
| `csharp_injection_rule-XmlReaderXXEInjection` | not measured | — | not measured | — | — |
| `csharp_other_rule-UnsafeXSLTSettingUsed` | not measured | — | not measured | — | — |
| `csharp_password_rule-PasswordComplexity` | not measured | — | not measured | — | — |
| `csharp_path_rule-PathTraversal` | not measured | — | not measured | — | — |
| `csharp_validation_rule-InputValidation` | not measured | — | not measured | — | — |
| `csharp_xss_rule-HtmlElementXss` | not measured | — | not measured | — | — |
| `csharp_xss_rule-ScriptXss` | not measured | — | not measured | — | — |
| `database-connection-url` | not measured | — | not measured | — | — |
| `databricks-pat` | not measured | — | not measured | — | — |
| `datadog-api-key` | not measured | — | not measured | — | — |
| `datadog-app-key` | not measured | — | not measured | — | — |
| `default-properties-devmode` | not measured | — | not measured | — | — |
| `digitalocean-oauth-token` | not measured | — | not measured | — | — |
| `digitalocean-pat` | not measured | — | not measured | — | — |
| `digitalocean-refresh-token` | not measured | — | not measured | — | — |
| `discord-bot-token` | not measured | — | not measured | — | — |
| `discord-webhook-url` | not measured | — | not measured | — | — |
| `django-filter-exposes-all-fields` | not measured | — | not measured | — | — |
| `django-orm-dynamic-lookup-kwargs` | not measured | — | not measured | — | — |
| `django-orm-dynamic-lookup-variable-key` | not measured | — | not measured | — | — |
| `django-orm-dynamic-orderby-or-values` | not measured | — | not measured | — | — |
| `dockerhub-pat` | not measured | — | not measured | — | — |
| `doppler-token` | not measured | — | not measured | — | — |
| `dropbox-short-lived-token` | not measured | — | not measured | — | — |
| `duffel-api-token` | not measured | — | not measured | — | — |
| `dynatrace-api-token` | not measured | — | not measured | — | — |
| `easypost-api-key` | not measured | — | not measured | — | — |
| `ef-ormleak-dynamic-orderby` | not measured | — | not measured | — | — |
| `ef-ormleak-dynamic-where` | not measured | — | not measured | — | — |
| `ef-ormleak-taint-dynamic-include` | not measured | — | not measured | — | — |
| `ef-ormleak-taint-property` | not measured | — | not measured | — | — |
| `exec` | not measured | — | not measured | — | — |
| `execute-method` | not measured | — | not measured | — | — |
| `express-app-router-handler` | not measured | — | not measured | — | — |
| `express-mongodb-nosqli` | not measured | — | not measured | — | — |
| `figma-pat` | not measured | — | not measured | — | — |
| `firebase-cloud-messaging-key` | not measured | — | not measured | — | — |
| `flask-app-route-handler` | not measured | — | not measured | — | — |
| `flutterwave-secret-key` | not measured | — | not measured | — | — |
| `fly-io-token` | not measured | — | not measured | — | — |
| `fromXML` | not measured | — | not measured | — | — |
| `gcp-oauth-client-secret` | not measured | — | not measured | — | — |
| `generic-secret-assignment` | 100.0% | 2 / 0 | not measured | — | — |
| `gitea-token` | not measured | — | not measured | — | — |
| `github-fine-grained-pat` | not measured | — | not measured | — | — |
| `github-pat` | not measured | — | not measured | — | — |
| `gitlab-agent-token` | not measured | — | not measured | — | — |
| `gitlab-ci-job-token` | not measured | — | not measured | — | — |
| `gitlab-deploy-token` | not measured | — | not measured | — | — |
| `gitlab-feed-token` | not measured | — | not measured | — | — |
| `gitlab-incoming-mail-token` | not measured | — | not measured | — | — |
| `gitlab-oauth-app-secret` | not measured | — | not measured | — | — |
| `gitlab-pat` | not measured | — | not measured | — | — |
| `gitlab-pipeline-trigger-token` | not measured | — | not measured | — | — |
| `gitlab-runner-token` | not measured | — | not measured | — | — |
| `go_blocklist_rule-blocklist-des` | not measured | — | not measured | — | — |
| `go_blocklist_rule-blocklist-md5` | not measured | — | not measured | — | — |
| `go_blocklist_rule-blocklist-rc4` | not measured | — | not measured | — | — |
| `go_blocklist_rule-blocklist-sha1` | not measured | — | not measured | — | — |
| `go_crypto_rule-badtlssettings` | not measured | — | not measured | — | — |
| `go_crypto_rule-insecure-ignore-host-key` | not measured | — | not measured | — | — |
| `go_crypto_rule-tlsversion` | not measured | — | not measured | — | — |
| `go_crypto_rule-weakkeystrength` | not measured | — | not measured | — | — |
| `go_crypto_rule-weakrandsource` | not measured | — | not measured | — | — |
| `go_file-permissions_rule-fileperm` | not measured | — | not measured | — | — |
| `go_file-permissions_rule-mkdir` | not measured | — | not measured | — | — |
| `go_filesystem_rule-decompression-bomb` | not measured | — | not measured | — | — |
| `go_filesystem_rule-fileread` | not measured | — | not measured | — | — |
| `go_filesystem_rule-httprootdir` | not measured | — | not measured | — | — |
| `go_filesystem_rule-poorwritepermissions` | not measured | — | not measured | — | — |
| `go_filesystem_rule-tempfiles` | not measured | — | not measured | — | — |
| `go_filesystem_rule-ziparchive` | not measured | — | not measured | — | — |
| `go_http_rule-http-serve` | not measured | — | not measured | — | — |
| `go_injection_rule-ssrf` | not measured | — | not measured | — | — |
| `go_injection_rule-template-injection` | not measured | — | not measured | — | — |
| `go_leak_rule-pprof-endpoint` | not measured | — | not measured | — | — |
| `go_memory_rule-integer-overflow` | not measured | — | not measured | — | — |
| `go_memory_rule-memoryaliasing` | not measured | — | not measured | — | — |
| `go_network_rule-bind-to-all-interfaces` | not measured | — | not measured | — | — |
| `go_sql_rule-concat-sqli` | not measured | — | not measured | — | — |
| `go_subproc_rule-subproc` | not measured | — | not measured | — | — |
| `go_unsafe_rule-unsafe` | not measured | — | not measured | — | — |
| `gocardless-token` | not measured | — | not measured | — | — |
| `google-api-key` | not measured | — | not measured | — | — |
| `google-oauth-access-token` | not measured | — | not measured | — | — |
| `gorilla-cookiestore-default-samesite-none` | not measured | — | not measured | — | — |
| `grafana-api-key` | not measured | — | not measured | — | — |
| `grafana-cloud-token` | not measured | — | not measured | — | — |
| `grafana-service-account-token` | not measured | — | not measured | — | — |
| `groq-api-key` | not measured | — | not measured | — | — |
| `heroku-api-key` | not measured | — | not measured | — | — |
| `heroku-platform-token` | not measured | — | not measured | — | — |
| `http-method.class-path` | not measured | — | not measured | — | — |
| `http-method.method-path` | not measured | — | not measured | — | — |
| `http-method.no-path` | not measured | — | not measured | — | — |
| `http-method.path-path` | not measured | — | not measured | — | — |
| `hubspot-pat` | not measured | — | not measured | — | — |
| `huggingface-token` | not measured | — | not measured | — | — |
| `ios_biometric_acl` | not measured | — | not measured | — | — |
| `ios_biometric_bool` | not measured | — | not measured | — | — |
| `ios_depr_tls_min` | not measured | — | not measured | — | — |
| `ios_dtls1_used` | not measured | — | not measured | — | — |
| `ios_file_no_special` | not measured | — | not measured | — | — |
| `ios_general_paste` | not measured | — | not measured | — | — |
| `ios_hardcoded_secret` | not measured | — | not measured | — | — |
| `ios_insecure_random_no_generator` | not measured | — | not measured | — | — |
| `ios_keychain_weak_accessibility_value` | not measured | — | not measured | — | — |
| `ios_keychain_weak_acl_device_passcode` | not measured | — | not measured | — | — |
| `ios_load_html_string` | not measured | — | not measured | — | — |
| `ios_log` | not measured | — | not measured | — | — |
| `ios_oauth_callback_custom_scheme` | not measured | — | not measured | — | — |
| `ios_sha1_collision` | not measured | — | not measured | — | — |
| `ios_ssziparchive_unzip` | not measured | — | not measured | — | — |
| `ios_tls12_used` | not measured | — | not measured | — | — |
| `ios_tls3_not_used` | not measured | — | not measured | — | — |
| `ios_uiwebview` | not measured | — | not measured | — | — |
| `ios_weak_hash` | not measured | — | not measured | — | — |
| `java.servlet.filter` | not measured | — | not measured | — | — |
| `java_cookie_rule-CookieInsecure` | not measured | — | not measured | — | — |
| `java_cookie_rule-HttpResponseSplitting` | not measured | — | not measured | — | — |
| `java_cookie_rule-RequestParamToHeader` | not measured | — | not measured | — | — |
| `java_cors_rule-PermissiveCORSInjection` | not measured | — | not measured | — | — |
| `java_crypto_rule-BlowfishKeySize` | not measured | — | not measured | — | — |
| `java_crypto_rule-CipherDESInsecure` | not measured | — | not measured | — | — |
| `java_crypto_rule-CipherDESedeInsecure` | not measured | — | not measured | — | — |
| `java_crypto_rule-CipherECBMode` | not measured | — | not measured | — | — |
| `java_crypto_rule-CipherIntegrity` | not measured | — | not measured | — | — |
| `java_crypto_rule-CipherPaddingOracle` | not measured | — | not measured | — | — |
| `java_crypto_rule-CustomMessageDigest` | not measured | — | not measured | — | — |
| `java_crypto_rule-HazelcastSymmetricEncryption` | not measured | — | not measured | — | — |
| `java_crypto_rule-InsufficientKeySizeRsa` | not measured | — | not measured | — | — |
| `java_crypto_rule-NullCipher` | not measured | — | not measured | — | — |
| `java_crypto_rule-RsaNoPadding` | not measured | — | not measured | — | — |
| `java_crypto_rule-WeakMessageDigest` | not measured | — | not measured | — | — |
| `java_crypto_rule-WeakTLSProtocol-DefaultHttpClient` | not measured | — | not measured | — | — |
| `java_crypto_rule-WeakTLSProtocol-SSLContext` | not measured | — | not measured | — | — |
| `java_crypto_rule-WeakTLSProtocolVersion` | not measured | — | not measured | — | — |
| `java_endpoint_rule-HostnameVerifier` | not measured | — | not measured | — | — |
| `java_endpoint_rule-UnvalidatedRedirect` | not measured | — | not measured | — | — |
| `java_endpoint_rule-X509TrustManager` | not measured | — | not measured | — | — |
| `java_file_rule-FileUploadFileName` | not measured | — | not measured | — | — |
| `java_file_rule-FilenameUtils` | not measured | — | not measured | — | — |
| `java_inject_rule-CommandInjection` | not measured | — | not measured | — | — |
| `java_inject_rule-ELInjection` | not measured | — | not measured | — | — |
| `java_inject_rule-FileDisclosureRequestDispatcher` | not measured | — | not measured | — | — |
| `java_inject_rule-FileDisclosureSpringFramework` | not measured | — | not measured | — | — |
| `java_inject_rule-HttpParameterPollution` | not measured | — | not measured | — | — |
| `java_inject_rule-LDAPInjection` | not measured | — | not measured | — | — |
| `java_inject_rule-OgnlInjection` | not measured | — | not measured | — | — |
| `java_inject_rule-SpotbugsPathTraversalAbsolute` | not measured | — | not measured | — | — |
| `java_ldap_rule-AnonymousLDAP` | not measured | — | not measured | — | — |
| `java_password_rule-ConstantDBPassword` | not measured | — | not measured | — | — |
| `java_password_rule-EmptyDBPassword` | not measured | — | not measured | — | — |
| `java_password_rule-HardcodePassword` | not measured | — | not measured | — | — |
| `java_perm_rule-DangerousPermissions` | not measured | — | not measured | — | — |
| `java_perm_rule-OverlyPermissiveFilePermissionInline` | not measured | — | not measured | — | — |
| `java_script_rule-ScriptInjection` | not measured | — | not measured | — | — |
| `java_script_rule-SpringSpelExpressionParser` | not measured | — | not measured | — | — |
| `java_smtp_rule-InsecureSmtp` | not measured | — | not measured | — | — |
| `java_smtp_rule-SmtpClient` | not measured | — | not measured | — | — |
| `java_ssrf_rule-SSRF` | not measured | — | not measured | — | — |
| `java_strings_rule-BadHexConversion` | not measured | — | not measured | — | — |
| `java_strings_rule-FormatStringManipulation` | not measured | — | not measured | — | — |
| `java_strings_rule-ModifyAfterValidation` | not measured | — | not measured | — | — |
| `java_strings_rule-NormalizeAfterValidation` | not measured | — | not measured | — | — |
| `java_templateinjection_rule-TemplateInjection` | not measured | — | not measured | — | — |
| `java_unsafe_rule-ExternalConfigControl` | not measured | — | not measured | — | — |
| `java_xml_rule-SAMLIgnoreComments` | not measured | — | not measured | — | — |
| `java_xml_rule-XmlDecoder` | not measured | — | not measured | — | — |
| `java_xml_rule-XsltTransform` | not measured | — | not measured | — | — |
| `java_xss_rule-WicketXSS` | not measured | — | not measured | — | — |
| `java_xss_rule-XSSReqParamToServletWriter` | not measured | — | not measured | — | — |
| `java_xxe_rule-XMLRdr` | not measured | — | not measured | — | — |
| `javascript_buf_rule-buffer-noassert-read` | not measured | — | not measured | — | — |
| `javascript_buf_rule-buffer-noassert-write` | not measured | — | not measured | — | — |
| `javascript_buf_rule-detect-new-buffer` | not measured | — | not measured | — | — |
| `javascript_dos_rule-non-literal-regexp` | not measured | — | not measured | — | — |
| `javascript_eval_rule-eval-with-expression` | not measured | — | not measured | — | — |
| `javascript_pathtraversal_rule-non-literal-fs-filename` | not measured | — | not measured | — | — |
| `javascript_random_rule-pseudo-random-bytes` | not measured | — | not measured | — | — |
| `javascript_react_rule-dangerouslysetinnerhtml` | not measured | — | not measured | — | — |
| `javascript_require_rule-non-literal-require` | not measured | — | not measured | — | — |
| `javascript_timing_rule-possible-timing-attacks` | not measured | — | not measured | — | — |
| `javascript_xss_rule-mustache-escape` | not measured | — | not measured | — | — |
| `jax-rs.httpmethod` | not measured | — | not measured | — | — |
| `jax-rs.path-class` | not measured | — | not measured | — | — |
| `jax-rs.path-expression` | not measured | — | not measured | — | — |
| `jenkins-api-token` | not measured | — | not measured | — | — |
| `json-decode-without-content-type-check` | not measured | — | not measured | — | — |
| `json-marshaler-pointer-receiver` | not measured | — | not measured | — | — |
| `jwt` | not measured | — | not measured | — | — |
| `kotlin_cookie_rule-CookieHTTPOnly` | not measured | — | not measured | — | — |
| `kotlin_cookie_rule-CookieInsecure` | not measured | — | not measured | — | — |
| `kotlin_cookie_rule-HttpResponseSplitting` | not measured | — | not measured | — | — |
| `kotlin_cookie_rule-RequestParamToHeader` | not measured | — | not measured | — | — |
| `kotlin_cors_rule-PermissiveCORSInjection` | not measured | — | not measured | — | — |
| `kotlin_crypto_rule-BlowfishKeySize` | not measured | — | not measured | — | — |
| `kotlin_crypto_rule-CipherDESInsecure` | not measured | — | not measured | — | — |
| `kotlin_crypto_rule-CipherDESedeInsecure` | not measured | — | not measured | — | — |
| `kotlin_crypto_rule-CipherECBMode` | not measured | — | not measured | — | — |
| `kotlin_crypto_rule-CipherIntegrity` | not measured | — | not measured | — | — |
| `kotlin_crypto_rule-CipherPaddingOracle` | not measured | — | not measured | — | — |
| `kotlin_crypto_rule-CustomMessageDigest` | not measured | — | not measured | — | — |
| `kotlin_crypto_rule-HazelcastSymmetricEncryption` | not measured | — | not measured | — | — |
| `kotlin_crypto_rule-InsufficientKeySizeRsa` | not measured | — | not measured | — | — |
| `kotlin_crypto_rule-NullCipher` | not measured | — | not measured | — | — |
| `kotlin_crypto_rule-RsaNoPadding` | not measured | — | not measured | — | — |
| `kotlin_crypto_rule-WeakMessageDigest` | not measured | — | not measured | — | — |
| `kotlin_crypto_rule-WeakTLSProtocol` | not measured | — | not measured | — | — |
| `kotlin_crypto_rule-WeakTLSProtocolVersion` | not measured | — | not measured | — | — |
| `kotlin_csrf_rule-SpringCSRFDisabled` | not measured | — | not measured | — | — |
| `kotlin_endpoint_rule-UnvalidatedRedirect` | not measured | — | not measured | — | — |
| `kotlin_endpoint_rule-WeakHostNameVerification` | not measured | — | not measured | — | — |
| `kotlin_file_rule-FileUploadFileName` | not measured | — | not measured | — | — |
| `kotlin_file_rule-FilenameUtils` | not measured | — | not measured | — | — |
| `kotlin_inject_rule-CommandInjection` | not measured | — | not measured | — | — |
| `kotlin_inject_rule-ELInjection` | not measured | — | not measured | — | — |
| `kotlin_inject_rule-FileDisclosure` | not measured | — | not measured | — | — |
| `kotlin_inject_rule-HttpParameterPollution` | not measured | — | not measured | — | — |
| `kotlin_inject_rule-LDAPInjection` | not measured | — | not measured | — | — |
| `kotlin_inject_rule-OgnlInjection` | not measured | — | not measured | — | — |
| `kotlin_inject_rule-SpotbugsPathTraversalAbsolute` | not measured | — | not measured | — | — |
| `kotlin_inject_rule-SqlInjection` | not measured | — | not measured | — | — |
| `kotlin_ldap_rule-AnonymousLDAP` | not measured | — | not measured | — | — |
| `kotlin_password_rule-ConstantDBPassword` | not measured | — | not measured | — | — |
| `kotlin_password_rule-EmptyDBPassword` | not measured | — | not measured | — | — |
| `kotlin_password_rule-HardcodePassword` | not measured | — | not measured | — | — |
| `kotlin_perm_rule-DangerousPermissions` | not measured | — | not measured | — | — |
| `kotlin_perm_rule-OverlyPermissiveFilePermissionInline` | not measured | — | not measured | — | — |
| `kotlin_script_rule-ScriptInjection` | not measured | — | not measured | — | — |
| `kotlin_smtp_rule-InsecureSmtp` | not measured | — | not measured | — | — |
| `kotlin_smtp_rule-SmtpClient` | not measured | — | not measured | — | — |
| `kotlin_ssrf_rule-SSRF` | not measured | — | not measured | — | — |
| `kotlin_strings_rule-BadHexConversion` | not measured | — | not measured | — | — |
| `kotlin_strings_rule-FormatStringManipulation` | not measured | — | not measured | — | — |
| `kotlin_strings_rule-ModifyAfterValidation` | not measured | — | not measured | — | — |
| `kotlin_strings_rule-NormalizeAfterValidation` | not measured | — | not measured | — | — |
| `kotlin_templateinjection_rule-TemplateInjection` | not measured | — | not measured | — | — |
| `kotlin_unsafe_rule-ExternalConfigControl` | not measured | — | not measured | — | — |
| `kotlin_xml_rule-SAMLIgnoreComments` | not measured | — | not measured | — | — |
| `kotlin_xml_rule-XmlDecoder` | not measured | — | not measured | — | — |
| `kotlin_xml_rule-XsltTransform` | not measured | — | not measured | — | — |
| `kotlin_xpathi_rule-XpathInjection` | not measured | — | not measured | — | — |
| `kotlin_xss_rule-WicketXSS` | not measured | — | not measured | — | — |
| `kotlin_xss_rule-XSSReqParamToServletWriter` | not measured | — | not measured | — | — |
| `kotlin_xxe_rule-SaxParserXXE` | not measured | — | not measured | — | — |
| `kotlin_xxe_rule-XMLRdr` | not measured | — | not measured | — | — |
| `kotlin_xxe_rule-XMLStreamRdr` | not measured | — | not measured | — | — |
| `langsmith-api-key` | not measured | — | not measured | — | — |
| `launchdarkly-api-token` | not measured | — | not measured | — | — |
| `len-cast-into-binary-length-prefix` | not measured | — | not measured | — | — |
| `len-cast-to-narrow-int-overflow` | not measured | — | not measured | — | — |
| `linear-api-key` | not measured | — | not measured | — | — |
| `linode-pat` | not measured | — | not measured | — | — |
| `mailchimp-api-key` | not measured | — | not measured | — | — |
| `mailgun-api-key` | not measured | — | not measured | — | — |
| `mapbox-secret-token` | not measured | — | not measured | — | — |
| `missing-null-byte-check-at-trust-boundary` | not measured | — | not measured | — | — |
| `neon-api-key` | not measured | — | not measured | — | — |
| `net-url-pointer-alias-mutation` | not measured | — | not measured | — | — |
| `netlify-pat` | not measured | — | not measured | — | — |
| `new-relic-ingest-key` | not measured | — | not measured | — | — |
| `new-relic-license-key` | not measured | — | not measured | — | — |
| `new-relic-user-api-key` | not measured | — | not measured | — | — |
| `ngrok-authtoken` | not measured | — | not measured | — | — |
| `notion-api-token` | not measured | — | not measured | — | — |
| `notion-integration-token` | not measured | — | not measured | — | — |
| `npm-access-token` | not measured | — | not measured | — | — |
| `nuget-api-key` | not measured | — | not measured | — | — |
| `okta-api-token` | not measured | — | not measured | — | — |
| `onepassword-service-account-token` | not measured | — | not measured | — | — |
| `openai-api-key` | not measured | — | not measured | — | — |
| `openrouter-api-key` | not measured | — | not measured | — | — |
| `path-class` | not measured | — | not measured | — | — |
| `path-class-method` | not measured | — | not measured | — | — |
| `path-method-string` | not measured | — | not measured | — | — |
| `perplexity-api-key` | not measured | — | not measured | — | — |
| `plaid-access-token` | not measured | — | not measured | — | — |
| `planetscale-token` | not measured | — | not measured | — | — |
| `polymorphic-typing` | not measured | — | not measured | — | — |
| `postman-api-key` | not measured | — | not measured | — | — |
| `prisma-orm-operator-injection` | not measured | — | not measured | — | — |
| `prisma-ormleak-taint-orderby` | not measured | — | not measured | — | — |
| `prisma-ormleak-taint-projection` | not measured | — | not measured | — | — |
| `prisma-ormleak-taint-where` | not measured | — | not measured | — | — |
| `private-key-block` | not measured | — | not measured | — | — |
| `processbuilder` | not measured | — | not measured | — | — |
| `provider-class` | not measured | — | not measured | — | — |
| `pulumi-access-token` | not measured | — | not measured | — | — |
| `pypi-upload-token` | not measured | — | not measured | — | — |
| `python_assert_rule-assert-used` | not measured | — | not measured | — | — |
| `python_bind-all-interfaces_rule-general-bindall-interfaces` | not measured | — | not measured | — | — |
| `python_crypto_rule-cipher-modes` | not measured | — | not measured | — | — |
| `python_crypto_rule-crypto-cipher-blowfish` | not measured | — | not measured | — | — |
| `python_crypto_rule-crypto-cipher-des` | not measured | — | not measured | — | — |
| `python_crypto_rule-crypto-cipher-rc2` | not measured | — | not measured | — | — |
| `python_crypto_rule-crypto-cipher-rc4` | not measured | — | not measured | — | — |
| `python_crypto_rule-crypto-cipher-xor` | not measured | — | not measured | — | — |
| `python_crypto_rule-crypto-encrypt-dsa-rsa` | not measured | — | not measured | — | — |
| `python_crypto_rule-crypto-encrypt-ec` | not measured | — | not measured | — | — |
| `python_crypto_rule-crypto-hash-md5` | not measured | — | not measured | — | — |
| `python_crypto_rule-crypto-hash-sha1` | not measured | — | not measured | — | — |
| `python_crypto_rule-crypto-hazmat-cipher-arc4` | not measured | — | not measured | — | — |
| `python_crypto_rule-crypto-hazmat-cipher-blowfish` | not measured | — | not measured | — | — |
| `python_crypto_rule-crypto-hazmat-cipher-idea` | not measured | — | not measured | — | — |
| `python_crypto_rule-crypto.hazmat-hash-md5` | not measured | — | not measured | — | — |
| `python_crypto_rule-crypto.hazmat-hash-sha1` | not measured | — | not measured | — | — |
| `python_crypto_rule-hash-md2` | not measured | — | not measured | — | — |
| `python_crypto_rule-hash-md4` | not measured | — | not measured | — | — |
| `python_crypto_rule-hash-md5` | not measured | — | not measured | — | — |
| `python_crypto_rule-hash-sha1` | not measured | — | not measured | — | — |
| `python_crypto_rule-hashlib-new-insecure-functions` | not measured | — | not measured | — | — |
| `python_crypto_rule-import-pycrypto` | not measured | — | not measured | — | — |
| `python_deserialization_rule-cpickle` | not measured | — | not measured | — | — |
| `python_deserialization_rule-dill` | not measured | — | not measured | — | — |
| `python_deserialization_rule-marshal` | not measured | — | not measured | — | — |
| `python_deserialization_rule-pickle` | not measured | — | not measured | — | — |
| `python_deserialization_rule-shelve` | not measured | — | not measured | — | — |
| `python_deserialization_rule-yaml-load` | not measured | — | not measured | — | — |
| `python_django_rule-django-extra-used` | not measured | — | not measured | — | — |
| `python_escaping_rule-jinja2-autoescape-false` | not measured | — | not measured | — | — |
| `python_escaping_rule-use-of-mako-templates` | not measured | — | not measured | — | — |
| `python_eval_rule-eval` | not measured | — | not measured | — | — |
| `python_exec_rule-exec-used` | not measured | — | not measured | — | — |
| `python_exec_rule-linux-command-wildcard-injection` | not measured | — | not measured | — | — |
| `python_exec_rule-os-path` | not measured | — | not measured | — | — |
| `python_exec_rule-os-popen2` | not measured | — | not measured | — | — |
| `python_exec_rule-start-process-with-no-shell` | not measured | — | not measured | — | — |
| `python_exec_rule-subprocess-call` | not measured | — | not measured | — | — |
| `python_exec_rule-subprocess-popen-shell-true` | not measured | — | not measured | — | — |
| `python_exec_rule-subprocess-shell-TRUE` | not measured | — | not measured | — | — |
| `python_file-permissions_rule-general-bad-permission` | not measured | — | not measured | — | — |
| `python_files_rule-tarfile-unsafe-members` | not measured | — | not measured | — | — |
| `python_flask_rule-app-debug` | not measured | — | not measured | — | — |
| `python_ftp_rule-ftplib` | not measured | — | not measured | — | — |
| `python_log_rule-logging-config-insecure-listen` | not measured | — | not measured | — | — |
| `python_random_rule-random` | not measured | — | not measured | — | — |
| `python_requests_rule-request-without-timeout` | not measured | — | not measured | — | — |
| `python_snmp_rule-insecure-snmp-version` | not measured | — | not measured | — | — |
| `python_snmp_rule-snmp-weak-cryptography` | not measured | — | not measured | — | — |
| `python_sql_rule-hardcoded-sql-expression` | not measured | — | not measured | — | — |
| `python_ssh_rule-ssh-nohost-key-verification` | not measured | — | not measured | — | — |
| `python_ssl_rule-req-no-certvalid` | not measured | — | not measured | — | — |
| `python_ssl_rule-ssl-no-version` | not measured | — | not measured | — | — |
| `python_ssl_rule-ssl-with-bad-version` | not measured | — | not measured | — | — |
| `python_ssl_rule-unverified-context` | not measured | — | not measured | — | — |
| `python_telnet_rule-import-telnib` | not measured | — | not measured | — | — |
| `python_tmpdir_rule-hardcodedtmp` | not measured | — | not measured | — | — |
| `python_tmpdir_rule-mktemp-q` | not measured | — | not measured | — | — |
| `python_urlopen_rule-urllib-urlopen` | not measured | — | not measured | — | — |
| `python_xml_rule-celement` | not measured | — | not measured | — | — |
| `python_xml_rule-element` | not measured | — | not measured | — | — |
| `python_xml_rule-etree` | not measured | — | not measured | — | — |
| `python_xml_rule-expatbuilder` | not measured | — | not measured | — | — |
| `python_xml_rule-expatreader` | not measured | — | not measured | — | — |
| `python_xml_rule-minidom` | not measured | — | not measured | — | — |
| `python_xml_rule-pulldom` | not measured | — | not measured | — | — |
| `python_xml_rule-sax` | not measured | — | not measured | — | — |
| `rand-token-insecure-rng` | not measured | — | not measured | — | — |
| `raptor-argv-envp-access` | not measured | — | not measured | — | — |
| `raptor-command-injection` | not measured | — | not measured | — | — |
| `raptor-double-free` | not measured | — | not measured | — | — |
| `raptor-format-string-bugs` | not measured | — | not measured | — | — |
| `raptor-high-entropy-assignment` | not measured | — | not measured | — | — |
| `raptor-incorrect-order-setuid-setgid` | not measured | — | not measured | — | — |
| `raptor-incorrect-unsigned-comparison` | not measured | — | not measured | — | — |
| `raptor-incorrect-use-of-free` | not measured | — | not measured | — | — |
| `raptor-incorrect-use-of-memset` | not measured | — | not measured | — | — |
| `raptor-incorrect-use-of-sizeof` | not measured | — | not measured | — | — |
| `raptor-incorrect-use-of-strncat` | not measured | — | not measured | — | — |
| `raptor-insecure-api-access-stat` | not measured | — | not measured | — | — |
| `raptor-insecure-api-alloca` | not measured | — | not measured | — | — |
| `raptor-insecure-api-ato` | not measured | — | not measured | — | — |
| `raptor-insecure-api-gets` | not measured | — | not measured | — | — |
| `raptor-insecure-api-mktemp-tmpnam-tempnam` | not measured | — | not measured | — | — |
| `raptor-insecure-api-rand-srand` | not measured | — | not measured | — | — |
| `raptor-insecure-api-scanf` | not measured | — | not measured | — | — |
| `raptor-insecure-api-signal` | not measured | — | not measured | — | — |
| `raptor-insecure-api-sprintf-vsprintf` | not measured | — | not measured | — | — |
| `raptor-insecure-api-strcpy-strcat` | not measured | — | not measured | — | — |
| `raptor-integer-truncation` | not measured | — | not measured | — | — |
| `raptor-integer-wraparound` | not measured | — | not measured | — | — |
| `raptor-interesting-api-calls` | not measured | — | not measured | — | — |
| `raptor-memory-address-exposure` | not measured | — | not measured | — | — |
| `raptor-mismatched-memory-management` | not measured | — | not measured | — | — |
| `raptor-mismatched-memory-management-cpp` | not measured | — | not measured | — | — |
| `raptor-missing-break-in-switch` | not measured | — | not measured | — | — |
| `raptor-missing-default-in-switch` | not measured | — | not measured | — | — |
| `raptor-missing-return` | not measured | — | not measured | — | — |
| `raptor-off-by-one` | not measured | — | not measured | — | — |
| `raptor-overlapping-source-destination` | not measured | — | not measured | — | — |
| `raptor-pointer-subtraction` | not measured | — | not measured | — | — |
| `raptor-putenv-stack-var` | not measured | — | not measured | — | — |
| `raptor-regex-dos` | not measured | — | not measured | — | — |
| `raptor-ret-stack-address` | not measured | — | not measured | — | — |
| `raptor-signed-unsigned-conversion` | not measured | — | not measured | — | — |
| `raptor-suspicious-assert` | not measured | — | not measured | — | — |
| `raptor-typos` | not measured | — | not measured | — | — |
| `raptor-unchecked-ret-malloc` | not measured | — | not measured | — | — |
| `raptor-unchecked-ret-scanf` | not measured | — | not measured | — | — |
| `raptor-unchecked-ret-setuid-seteuid` | not measured | — | not measured | — | — |
| `raptor-unsafe-ret-snprintf-vsnprintf` | not measured | — | not measured | — | — |
| `raptor-unsafe-ret-strlcpy-strlcat` | not measured | — | not measured | — | — |
| `raptor-unsafe-strlen` | not measured | — | not measured | — | — |
| `raptor-unterminated-string-strncpy` | not measured | — | not measured | — | — |
| `raptor-use-after-free` | not measured | — | not measured | — | — |
| `raptor-use-of-source-size-in-copy` | not measured | — | not measured | — | — |
| `raptor-write-into-stack-buffer` | not measured | — | not measured | — | — |
| `readme-api-key` | not measured | — | not measured | — | — |
| `replicate-api-token` | not measured | — | not measured | — | — |
| `rest-CrossOrigin` | not measured | — | not measured | — | — |
| `rest-DeleteMapping` | not measured | — | not measured | — | — |
| `rest-GetMapping` | not measured | — | not measured | — | — |
| `rest-Order` | not measured | — | not measured | — | — |
| `rest-PatchMapping` | not measured | — | not measured | — | — |
| `rest-PostMapping` | not measured | — | not measured | — | — |
| `rest-Priority` | not measured | — | not measured | — | — |
| `rest-PutMapping` | not measured | — | not measured | — | — |
| `rest-RequestMapping` | not measured | — | not measured | — | — |
| `rest-ResponseBody` | not measured | — | not measured | — | — |
| `rest-RestController` | not measured | — | not measured | — | — |
| `rest-servletregistrationbean` | not measured | — | not measured | — | — |
| `rubygems-api-key` | not measured | — | not measured | — | — |
| `rules_lgpl_kotlin_other_rule-android-kotlin-webview-debug` | not measured | — | not measured | — | — |
| `rules_lgpl_swift_other_rule-ios-biometric-acl` | not measured | — | not measured | — | — |
| `rules_lgpl_swift_other_rule-ios-dtls1-used` | not measured | — | not measured | — | — |
| `rules_lgpl_swift_other_rule-ios-file-no-special` | not measured | — | not measured | — | — |
| `rules_lgpl_swift_other_rule-ios-keychain-weak-accessibility-value` | not measured | — | not measured | — | — |
| `rules_lgpl_swift_other_rule-ios-tls3-not-used` | not measured | — | not measured | — | — |
| `scala_cookie_rule-CookieHTTPOnly` | not measured | — | not measured | — | — |
| `scala_cookie_rule-CookieInsecure` | not measured | — | not measured | — | — |
| `scala_cookie_rule-CookiePersistent` | not measured | — | not measured | — | — |
| `scala_cookie_rule-CookieUsage` | not measured | — | not measured | — | — |
| `scala_cookie_rule-HttpResponseSplitting` | not measured | — | not measured | — | — |
| `scala_cookie_rule-RequestParamToCookie` | not measured | — | not measured | — | — |
| `scala_cookie_rule-RequestParamToHeader` | not measured | — | not measured | — | — |
| `scala_cookie_rule-TrustBoundaryViolation` | not measured | — | not measured | — | — |
| `scala_cors_rule-PermissiveCORS` | not measured | — | not measured | — | — |
| `scala_cors_rule-PermissiveCORSInjection` | not measured | — | not measured | — | — |
| `scala_crypto_rule-BlowfishKeySize` | not measured | — | not measured | — | — |
| `scala_crypto_rule-CipherDESInsecure` | not measured | — | not measured | — | — |
| `scala_crypto_rule-CipherDESedeInsecure` | not measured | — | not measured | — | — |
| `scala_crypto_rule-CipherECBMode` | not measured | — | not measured | — | — |
| `scala_crypto_rule-CipherIntegrity` | not measured | — | not measured | — | — |
| `scala_crypto_rule-CipherPaddingOracle` | not measured | — | not measured | — | — |
| `scala_crypto_rule-CustomMessageDigest` | not measured | — | not measured | — | — |
| `scala_crypto_rule-DefaultHTTPClient` | not measured | — | not measured | — | — |
| `scala_crypto_rule-HazelcastSymmetricEncryption` | not measured | — | not measured | — | — |
| `scala_crypto_rule-InsufficientKeySizeRsa` | not measured | — | not measured | — | — |
| `scala_crypto_rule-NullCipher` | not measured | — | not measured | — | — |
| `scala_crypto_rule-RsaNoPadding` | not measured | — | not measured | — | — |
| `scala_crypto_rule-WeakMessageDigest` | not measured | — | not measured | — | — |
| `scala_crypto_rule-WeakTLSProtocol` | not measured | — | not measured | — | — |
| `scala_endpoint_rule-JaxRsEndpoint` | not measured | — | not measured | — | — |
| `scala_endpoint_rule-JaxWsEndpoint` | not measured | — | not measured | — | — |
| `scala_endpoint_rule-UnencryptedSocket` | not measured | — | not measured | — | — |
| `scala_endpoint_rule-UnvalidatedRedirect` | not measured | — | not measured | — | — |
| `scala_endpoint_rule-WeakHostNameVerification` | not measured | — | not measured | — | — |
| `scala_file_rule-FileUploadFileName` | not measured | — | not measured | — | — |
| `scala_file_rule-FilenameUtils` | not measured | — | not measured | — | — |
| `scala_form_rule-FormValidate` | not measured | — | not measured | — | — |
| `scala_inject_rule-AWSQueryInjection` | not measured | — | not measured | — | — |
| `scala_inject_rule-BeanPropertyInjection` | not measured | — | not measured | — | — |
| `scala_inject_rule-CLRFInjectionLogs` | not measured | — | not measured | — | — |
| `scala_inject_rule-CommandInjection` | not measured | — | not measured | — | — |
| `scala_inject_rule-CustomInjection` | not measured | — | not measured | — | — |
| `scala_inject_rule-CustomInjectionSQLString` | not measured | — | not measured | — | — |
| `scala_inject_rule-ELInjection` | not measured | — | not measured | — | — |
| `scala_inject_rule-FileDisclosure` | not measured | — | not measured | — | — |
| `scala_inject_rule-HttpParameterPollution` | not measured | — | not measured | — | — |
| `scala_inject_rule-LDAPInjection` | not measured | — | not measured | — | — |
| `scala_inject_rule-OgnlInjection` | not measured | — | not measured | — | — |
| `scala_inject_rule-PathTraversalIn` | not measured | — | not measured | — | — |
| `scala_inject_rule-PathTraversalOut` | not measured | — | not measured | — | — |
| `scala_inject_rule-SpotbugsPathTraversalAbsolute` | not measured | — | not measured | — | — |
| `scala_inject_rule-SpotbugsPathTraversalRelative` | not measured | — | not measured | — | — |
| `scala_inject_rule-SqlInjection` | not measured | — | not measured | — | — |
| `scala_ldap_rule-AnonymousLDAP` | not measured | — | not measured | — | — |
| `scala_ldap_rule-EntryPoisoning` | not measured | — | not measured | — | — |
| `scala_password_rule-ConstantDBPassword` | not measured | — | not measured | — | — |
| `scala_password_rule-EmptyDBPassword` | not measured | — | not measured | — | — |
| `scala_password_rule-HardcodePassword` | not measured | — | not measured | — | — |
| `scala_perm_rule-DangerousPermissions` | not measured | — | not measured | — | — |
| `scala_perm_rule-OverlyPermissiveFilePermissionInline` | not measured | — | not measured | — | — |
| `scala_perm_rule-OverlyPermissiveFilePermissionObj` | not measured | — | not measured | — | — |
| `scala_script_rule-ScriptInjection` | not measured | — | not measured | — | — |
| `scala_script_rule-SpelView` | not measured | — | not measured | — | — |
| `scala_smtp_rule-InsecureSmtp` | not measured | — | not measured | — | — |
| `scala_smtp_rule-SmtpClient` | not measured | — | not measured | — | — |
| `scala_ssrf_rule-PlaySSRF` | not measured | — | not measured | — | — |
| `scala_ssrf_rule-SSRF` | not measured | — | not measured | — | — |
| `scala_strings_rule-BadHexConversion` | not measured | — | not measured | — | — |
| `scala_strings_rule-FormatStringManipulation` | not measured | — | not measured | — | — |
| `scala_strings_rule-ImproperUnicode` | not measured | — | not measured | — | — |
| `scala_strings_rule-ModifyAfterValidation` | not measured | — | not measured | — | — |
| `scala_strings_rule-NormalizeAfterValidation` | not measured | — | not measured | — | — |
| `scala_templateinjection_rule-TemplateInjection` | not measured | — | not measured | — | — |
| `scala_unsafe_rule-ExternalConfigControl` | not measured | — | not measured | — | — |
| `scala_unsafe_rule-InformationExposure` | not measured | — | not measured | — | — |
| `scala_unsafe_rule-SensitiveDataExposure` | not measured | — | not measured | — | — |
| `scala_xml_rule-ApacheXmlRpc` | not measured | — | not measured | — | — |
| `scala_xml_rule-SAMLIgnoreComments` | not measured | — | not measured | — | — |
| `scala_xml_rule-XmlDecoder` | not measured | — | not measured | — | — |
| `scala_xml_rule-XsltTransform` | not measured | — | not measured | — | — |
| `scala_xpathi_rule-XpathInjection` | not measured | — | not measured | — | — |
| `scala_xss_rule-MVCApi` | not measured | — | not measured | — | — |
| `scala_xss_rule-RequestWrapper` | not measured | — | not measured | — | — |
| `scala_xss_rule-WicketXSS` | not measured | — | not measured | — | — |
| `scala_xss_rule-XSSReqParamToServletWriter` | not measured | — | not measured | — | — |
| `scala_xss_rule-XSSServlet` | not measured | — | not measured | — | — |
| `scala_xxe_rule-Document` | not measured | — | not measured | — | — |
| `scala_xxe_rule-SaxParserXXE` | not measured | — | not measured | — | — |
| `scala_xxe_rule-Trans` | not measured | — | not measured | — | — |
| `scala_xxe_rule-XMLRdr` | not measured | — | not measured | — | — |
| `scala_xxe_rule-XMLStreamRdr` | not measured | — | not measured | — | — |
| `scala_xxe_rule-XPathXXE` | not measured | — | not measured | — | — |
| `sendgrid-api-key` | not measured | — | not measured | — | — |
| `sentry-org-auth-token` | not measured | — | not measured | — | — |
| `sentry-user-auth-token` | not measured | — | not measured | — | — |
| `shopify-access-token` | not measured | — | not measured | — | — |
| `shopify-custom-app-token` | not measured | — | not measured | — | — |
| `shopify-private-app-token` | not measured | — | not measured | — | — |
| `shopify-shared-secret` | not measured | — | not measured | — | — |
| `slack-app-token` | not measured | — | not measured | — | — |
| `slack-token` | not measured | — | not measured | — | — |
| `slack-webhook-url` | not measured | — | not measured | — | — |
| `slop.docstring_inflation` | 100.0% | 1 / 0 | not measured | — | — |
| `slop.low_logic_density` | 100.0% | 1 / 0 | not measured | — | — |
| `slop.phantom_module` | 100.0% | 1 / 0 | not measured | — | — |
| `slop.phantom_symbol` | 100.0% | 1 / 0 | not measured | — | — |
| `slop.undeclared_package` | 100.0% | 1 / 0 | not measured | — | — |
| `slop.unused_export` | 100.0% | 1 / 0 | not measured | — | — |
| `sonarqube-token` | not measured | — | not measured | — | — |
| `sourcegraph-token` | not measured | — | not measured | — | — |
| `spark-route-handler` | not measured | — | not measured | — | — |
| `square-access-token` | not measured | — | not measured | — | — |
| `square-oauth-secret` | not measured | — | not measured | — | — |
| `stripe-restricted-key` | not measured | — | not measured | — | — |
| `stripe-secret-key` | 100.0% | 1 / 0 | not measured | — | — |
| `stripe-webhook-secret` | not measured | — | not measured | — | — |
| `struts-xml-action-dmi` | not measured | — | not measured | — | — |
| `struts-xml-always-select-full-namespace` | not measured | — | not measured | — | — |
| `struts-xml-devmode` | not measured | — | not measured | — | — |
| `struts-xml-dmi` | not measured | — | not measured | — | — |
| `taglib-action` | not measured | — | not measured | — | — |
| `taglib-action-dmi` | not measured | — | not measured | — | — |
| `taglib-directive` | not measured | — | not measured | — | — |
| `tailscale-key` | not measured | — | not measured | — | — |
| `teams-webhook-url` | not measured | — | not measured | — | — |
| `telegram-bot-token` | not measured | — | not measured | — | — |
| `terraform-cloud-token` | not measured | — | not measured | — | — |
| `tool.actionlint.action` | 100.0% | 1 / 0 | not measured | — | — |
| `tool.actionlint.credentials` | 100.0% | 1 / 0 | not measured | — | — |
| `tool.actionlint.deprecated-commands` | 100.0% | 1 / 0 | not measured | — | — |
| `tool.actionlint.events` | 100.0% | 1 / 0 | not measured | — | — |
| `tool.actionlint.expression` | 100.0% | 1 / 0 | not measured | — | — |
| `tool.actionlint.glob` | 100.0% | 1 / 0 | not measured | — | — |
| `tool.actionlint.id` | 100.0% | 1 / 0 | not measured | — | — |
| `tool.actionlint.if-cond` | 100.0% | 1 / 0 | not measured | — | — |
| `tool.actionlint.job-needs` | 100.0% | 1 / 0 | not measured | — | — |
| `tool.actionlint.permissions` | 100.0% | 1 / 0 | not measured | — | — |
| `tool.actionlint.shellcheck.SC2115` | 100.0% | 1 / 0 | not measured | — | — |
| `tool.actionlint.shellcheck.SC2155` | 100.0% | 1 / 0 | not measured | — | — |
| `tool.actionlint.syntax-check` | 100.0% | 1 / 0 | not measured | — | — |
| `tool.actionlint.untrusted-input` | 100.0% | 1 / 0 | not measured | — | — |
| `tool.actionlint.workflow-call` | not measured | — | not measured | — | — |
| `tool.checkov.CKV_AWS_103` | 100.0% | 1 / 0 | not measured | — | — |
| `tool.checkov.CKV_AWS_107` | 100.0% | 1 / 0 | not measured | — | — |
| `tool.checkov.CKV_AWS_16` | 100.0% | 2 / 0 | not measured | — | — |
| `tool.checkov.CKV_AWS_17` | 100.0% | 2 / 0 | not measured | — | — |
| `tool.checkov.CKV_AWS_2` | 100.0% | 1 / 0 | not measured | — | — |
| `tool.checkov.CKV_AWS_20` | 100.0% | 3 / 0 | not measured | — | — |
| `tool.checkov.CKV_AWS_24` | 100.0% | 3 / 0 | not measured | — | — |
| `tool.checkov.CKV_AWS_25` | 100.0% | 3 / 0 | not measured | — | — |
| `tool.checkov.CKV_AWS_260` | 100.0% | 1 / 0 | not measured | — | — |
| `tool.checkov.CKV_AWS_277` | 100.0% | 1 / 0 | not measured | — | — |
| `tool.checkov.CKV_AWS_287` | 100.0% | 1 / 0 | not measured | — | — |
| `tool.checkov.CKV_AWS_3` | 100.0% | 2 / 0 | not measured | — | — |
| `tool.checkov.CKV_AWS_41` | 100.0% | 1 / 0 | not measured | — | — |
| `tool.checkov.CKV_AWS_57` | 100.0% | 1 / 0 | not measured | — | — |
| `tool.checkov.CKV_AWS_63` | 100.0% | 2 / 0 | not measured | — | — |
| `tool.checkov.CKV_AZURE_10` | 100.0% | 1 / 0 | not measured | — | — |
| `tool.checkov.CKV_AZURE_9` | 100.0% | 1 / 0 | not measured | — | — |
| `tool.checkov.CKV_DOCKER_1` | 100.0% | 1 / 0 | not measured | — | — |
| `tool.checkov.CKV_DOCKER_10` | 100.0% | 1 / 0 | not measured | — | — |
| `tool.checkov.CKV_DOCKER_11` | not measured | — | not measured | — | — |
| `tool.checkov.CKV_DOCKER_3` | 100.0% | 1 / 0 | not measured | — | — |
| `tool.checkov.CKV_DOCKER_7` | 100.0% | 2 / 0 | not measured | — | — |
| `tool.checkov.CKV_DOCKER_8` | 100.0% | 1 / 0 | not measured | — | — |
| `tool.checkov.CKV_GCP_2` | 100.0% | 1 / 0 | not measured | — | — |
| `tool.checkov.CKV_GCP_3` | 100.0% | 1 / 0 | not measured | — | — |
| `tool.checkov.CKV_K8S_14` | 100.0% | 1 / 0 | not measured | — | — |
| `tool.checkov.CKV_K8S_155` | 100.0% | 1 / 0 | not measured | — | — |
| `tool.checkov.CKV_K8S_156` | 100.0% | 1 / 0 | not measured | — | — |
| `tool.checkov.CKV_K8S_157` | 100.0% | 1 / 0 | not measured | — | — |
| `tool.checkov.CKV_K8S_158` | 100.0% | 1 / 0 | not measured | — | — |
| `tool.checkov.CKV_K8S_16` | 100.0% | 1 / 0 | not measured | — | — |
| `tool.checkov.CKV_K8S_17` | 100.0% | 1 / 0 | not measured | — | — |
| `tool.checkov.CKV_K8S_18` | 100.0% | 1 / 0 | not measured | — | — |
| `tool.checkov.CKV_K8S_19` | 100.0% | 1 / 0 | not measured | — | — |
| `tool.checkov.CKV_K8S_20` | 100.0% | 1 / 0 | not measured | — | — |
| `tool.checkov.CKV_K8S_27` | 100.0% | 1 / 0 | not measured | — | — |
| `tool.checkov.CKV_K8S_39` | 100.0% | 1 / 0 | not measured | — | — |
| `tool.checkov.CKV_K8S_49` | 100.0% | 1 / 0 | not measured | — | — |
| `tool.hadolint.DL3000` | 100.0% | 1 / 0 | not measured | — | — |
| `tool.hadolint.DL3002` | 100.0% | 1 / 0 | not measured | — | — |
| `tool.hadolint.DL3003` | 100.0% | 2 / 0 | not measured | — | — |
| `tool.hadolint.DL3004` | 100.0% | 1 / 0 | not measured | — | — |
| `tool.hadolint.DL3006` | 100.0% | 1 / 0 | not measured | — | — |
| `tool.hadolint.DL3007` | 100.0% | 1 / 0 | not measured | — | — |
| `tool.hadolint.DL3008` | 100.0% | 1 / 0 | not measured | — | — |
| `tool.hadolint.DL3013` | 33.3% | 1 / 2 | not measured | — | — |
| `tool.hadolint.DL3016` | 100.0% | 1 / 0 | not measured | — | — |
| `tool.hadolint.DL3018` | 100.0% | 10 / 0 | not measured | — | — |
| `tool.hadolint.DL3020` | 100.0% | 1 / 0 | not measured | — | — |
| `tool.hadolint.DL3024` | 100.0% | 1 / 0 | not measured | — | — |
| `tool.hadolint.DL3025` | 20.0% | 1 / 4 | not measured | — | — |
| `tool.hadolint.DL3027` | 100.0% | 1 / 0 | not measured | — | — |
| `tool.hadolint.DL3030` | 100.0% | 1 / 0 | not measured | — | — |
| `tool.hadolint.DL3032` | 100.0% | 1 / 0 | not measured | — | — |
| `tool.hadolint.DL3033` | 100.0% | 1 / 0 | not measured | — | — |
| `tool.hadolint.DL4000` | 100.0% | 1 / 0 | not measured | — | — |
| `tool.hadolint.DL4006` | 100.0% | 8 / 0 | not measured | — | — |
| `tool.hadolint.SC2045` | 100.0% | 1 / 0 | not measured | — | — |
| `tool.shellcheck.SC1010` | 0.0% | 0 / 1 | not measured | — | — |
| `tool.shellcheck.SC2010` | 100.0% | 1 / 0 | not measured | — | — |
| `tool.shellcheck.SC2034` | 100.0% | 2 / 0 | not measured | — | — |
| `tool.shellcheck.SC2045` | 100.0% | 1 / 0 | not measured | — | — |
| `tool.shellcheck.SC2068` | 100.0% | 1 / 0 | not measured | — | — |
| `tool.shellcheck.SC2069` | 100.0% | 1 / 0 | not measured | — | — |
| `tool.shellcheck.SC2115` | 100.0% | 1 / 0 | not measured | — | — |
| `tool.shellcheck.SC2124` | 100.0% | 1 / 0 | not measured | — | — |
| `tool.shellcheck.SC2128` | 100.0% | 1 / 0 | not measured | — | — |
| `tool.shellcheck.SC2145` | 100.0% | 1 / 0 | not measured | — | — |
| `tool.shellcheck.SC2148` | 100.0% | 1 / 0 | not measured | — | — |
| `tool.shellcheck.SC2155` | 100.0% | 2 / 0 | not measured | — | — |
| `tool.shellcheck.SC2164` | 100.0% | 2 / 0 | not measured | — | — |
| `tool.shellcheck.SC3010` | 100.0% | 1 / 0 | not measured | — | — |
| `twilio-api-key` | not measured | — | not measured | — | — |
| `twilio-auth-token` | not measured | — | not measured | — | — |
| `type-resolver-override` | not measured | — | not measured | — | — |
| `typeform-pat` | not measured | — | not measured | — | — |
| `vault-batch-token` | not measured | — | not measured | — | — |
| `vault-service-token` | not measured | — | not measured | — | — |
| `vercel-token` | not measured | — | not measured | — | — |
| `web-xml` | not measured | — | not measured | — | — |
| `web-xml-devmode` | not measured | — | not measured | — | — |
| `web-xml-filter-url-pattern` | not measured | — | not measured | — | — |
| `web-xml-listener` | not measured | — | not measured | — | — |
| `xai-api-key` | not measured | — | not measured | — | — |
