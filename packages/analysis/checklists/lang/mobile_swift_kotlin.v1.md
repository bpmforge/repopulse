### Swift and Kotlin: mobile apps

- **WebView bridges** — JavaScript enabled with `addJavascriptInterface`, or
  `evaluateJavaScript`/`loadUrl("javascript:...")` built from a deep link,
  intent extra or server value.
- **Untrusted deep links and intents** — a URL scheme, universal link or
  exported activity whose parameters reach navigation, a WebView or a file
  path without being checked.
- **Secrets on the device** — tokens or passwords in `UserDefaults`,
  `SharedPreferences`, plain files or logs instead of the Keychain /
  EncryptedSharedPreferences / Keystore.
- **Transport** — `NSAllowsArbitraryLoads`, a trust-all `X509TrustManager` or
  `HostnameVerifier`, `URLSession` delegates that accept any certificate.
- **Exported components** — `android:exported="true"` services, receivers or
  providers without a permission.

A value from the app's own bundle or a constant is not untrusted input.
