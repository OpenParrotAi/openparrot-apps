# Language, regional formats and billing currency

In **Profile → Language and region**, select English or German independently of date format, number separators, 12/24-hour time and display time zone. The preview applies immediately. These choices belong to your account, not the device. The sign-in screen has its own local language choice. On first sign-in supported system formats are saved once; unsupported interface languages use English.

The app caches preferences separately for each backend and user, so startup and offline viewing work. Changes require an online save; a failed save restores the last saved selection. Sign-in, connection recovery and window focus refresh the account selection. The latest successful save wins across devices. Language changes retain open forms and all other preferences. Calendar-only dates never shift with time zones; display settings never rewrite scheduled job time zones or cron expressions.

Administrators select **Settings → Providers → Billing currency** during setup. USD and EUR are available. A change requires confirmation that every existing numeric model price stays unchanged; no conversion occurs. Actual imported prices include their source and currency. Imported prices in a different currency remain visible for review and never overwrite manual prices. Empty prices mean unavailable, not free. Bundled reference rates are explicitly USD and are not used for EUR. External balances retain their original currency and are not added to operator costs.

Before the first model call, consumption submission or money-limit save, the server permanently locks the currency. The same database lock serializes provider edits and currency selection. Deleting providers cannot unlock it. Changing currency after setup requires a separately planned data migration.

## Deployment and API contract 2

1. Back up Settings and Session databases. Stop old Route workers before upgrading.
2. Deploy the complete backend together. Settings applies UserLocalization and ProviderCurrency; Session applies UsageCurrency. Existing schemas always receive locked USD, even if providers were deleted. Only an initially empty schema is unlocked during first startup, with concurrent startups serialized. A failed first start conservatively leaves the currency locked.
3. Deploy the app supporting API contract 2. Contract-1 apps are incompatible. Monetary payloads now use `inputPricePerMillionTokens`, `outputPricePerMillionTokens`, `estimatedCost`, `monthlyMoneyCap`, `spentMonthToDate`, `moneyLimit` and `remainingAmount`, alongside `currencyCode`. Old USD-named fields are never populated with EUR. Database columns are renamed without changing decimal amounts. Downgrading non-USD data is rejected.
4. Check language and formats in a user profile, provider prices and budgets, statistics and user limits.

`GET/PUT /api/users/me/localization` on Connect forwards to Settings' protected user-profile endpoint. The authenticated user owns the row, including for administrators. `PUT ?initializeOnly=true` atomically creates defaults without replacing an existing selection. User erasure removes the row. The payload fields are `language`, `dateFormat`, `numberLocale`, `hourCycle`, `timeZone`. Invalid or unpublished values and unknown fields are rejected. App caches contain preferences only, never credentials.

Admin `GET/PUT /api/admin/settings/billing-currency` accepts `{currencyCode, confirmAmountsUnchanged}`. The internal currency lock endpoint is limited to Route and Session service identities. Clients must preserve `currencyCode` throughout aggregation and never perform implicit exchange. Legacy static `MonthlyCapUsd` configuration is read only for USD when the neutral replacement is absent; bundled `InputUsdPer1k`/`OutputUsdPer1k` references remain USD-only.
