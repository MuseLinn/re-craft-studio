# Mobile Cross-Platform Analysis Manual (HarmonyOS / Android / Apple)

Use this playbook when analyzing or reproducing features from HarmonyOS (`.hap`/`.app`), Android (`.apk`/`.aab`), or Apple (`.ipa`/`.app`) packages by combining Craft Anything's architecture graph builders with REA's deep bytecode/binary inspection.

## 1. HarmonyOS (`.hap` / `.app` / ArkTS / ArkUI)

1. **Application Graph First**: Run `harmony_app_graph_build` via `craft-bridge` on the `.hap`/`.app` package or extracted tree to map modules (`entry`, `feature`, `har`, `hsp`), abilities (`UIAbility`, `ExtensionAbility`), pages, and route entries.
2. **Manifest & Resources**: Open the archive with REA `open_binary` to inspect `module.json`, `app.json`, `main_pages.json`, `resources/base/element/*.json` (colors, strings, dimensions), and `resources/rawfile/`.
3. **ArkTS / Bytecode Layer**: Inspect `ets/modules.abc` presence, native N-API bridges (`libs/<abi>/lib*.so`), and Web/H5 hybrid assets inside `rawfile/`.
   - Native `.so` libraries follow [native-binary-algorithm.md](native-binary-algorithm.md).
   - Map ArkUI state decorators (`@State`, `@Prop`, `@Link`, `@Provide`/`@Consume`, `@ObservedV2`) cleanly into target framework equivalents during `Spec & Stack Mapping`.
4. **Permissions & System Kits**: Record declared `requestPermissions` and Kit usages (Camera, Location, Distributed KVStore, Pasteboard, Notification) — note platform-specific fallbacks required when rebuilding on another OS.

## 2. Android (`.apk` / `.aab` / DEX / JNI)

1. **Component Graph First**: Run `android_app_graph_build` via `craft-bridge` to chart `Activity`, `Service`, `BroadcastReceiver`, `ContentProvider`, deep links, and module boundaries.
2. **Deep Code Inspection (REA)**: Call `inspect_android_package` (requires local Java/JADX; if missing, surface the minimal install command via `bootstrap-deps.mjs --install-optional jadx --json` and ask consent).
3. **Key Artifacts to Audit**:
   - `AndroidManifest.xml` (exported components, intent filters, queries, min/target SDK)
   - `classes*.dex` entry points, ViewModel/Repository layers, Retrofit/OkHttp/gRPC API contracts, Room/SQLite schemas
   - `res/values/` (colors, dimens, styles, themes) and `assets/` (JSON configs, Lottie animations, embedded web bundles)
   - `lib/<abi>/*.so` JNI native libs (`Java_<pkg>_<cls>_<method>` exports or `JNI_OnLoad` dynamic registration) -> route to REA native analysis.
4. **Dynamic Analysis (Consent Required)**: Only when static code is packed/obfuscated or runtime crypto keys are dynamic, ask explicit consent before using ADB/Frida (`bootstrap-deps.mjs --install-optional frida` / `adb`).

## 3. Apple (`.ipa` / macOS `.app` / Swift / Obj-C)

1. **Bundle Graph First**: Run `apple_app_graph_build` via `craft-bridge` to inventory frameworks, extensions (Widgets, Share, NotificationService), Info.plist scenes, URL schemes, and embedded assets.
2. **Deep Binary Inspection (REA)**: Use `open_binary` on the Mach-O main executable and key frameworks inside `Frameworks/` (note universal fat binaries: specify target slice if needed).
3. **Key Metadata & UI Resources**:
   - `Info.plist` (LSApplicationQueriesSchemes, NS*UsageDescription, UIApplicationSceneManifest)
   - Entitlements (`com.apple.developer.*`, App Groups, Keychain access groups)
   - Storyboards / nibs / `Assets.xcassets` metadata and `.lproj` localization keys
   - Swift type metadata, Objective-C selector/class tables, and XPC / App Intent contracts.
4. **Cross-Platform Reproduction Notes**:
   - Never assume Apple private frameworks, Keychain groups, or iOS system blur APIs exist identically on web/Android/Windows — explicitly document equivalent abstractions (e.g., `backdrop-filter`, WebAuthn, OS keychain) in `spec.md`.

## 4. Packaging & Clean-Room Rules

- Store all extracted package inventories, graphs, and manifests under `.agents/re-craft/<target-slug>/`.
- Never embed extracted third-party icons, signing certs, `google-services.json`, API keys, or proprietary media into the target workspace.
- Redact secrets, tokens, and PII found in configs/traffic from every markdown report.
