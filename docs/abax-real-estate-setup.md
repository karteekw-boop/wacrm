# ABAX Connect real estate setup

Settings → Custom Fields provides an additive setup for 12 text contact fields and three pipelines (Off-plan Sales, Secondary Sales, Leasing), each with seven stages. Existing names are respected case-insensitively; existing pipelines/stages and contact values are not modified. Admin+ only, with an account-scoped transactional RPC. No creation occurs at migration time. The preset does not change the account currency or create deals.

Settings → AI allows adding editable qualification guidance without overwriting existing prompts, plus a draft knowledge document. Saving and activation remain separate administrator actions. The guide contains no invented project availability, prices or guaranteed returns. No outbound messages are triggered by installing these presets.

The existing public API has contact and messaging endpoints and webhook subscriptions. Integration with the separate ABAX ERP/website requires a confirmed target environment, scoped credentials and explicit consent/lead-source rules. Do not connect private REIP owner data or transfer customer data automatically. This release does not establish a live ERP connection.

Testing: migration replay, tenant isolation, repeated preset installation, application typecheck and build. Live AI and website/ERP integration require authorized test data and credentials.
