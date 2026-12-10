# Yellow Hat Resale 3.0.128

Compatibility bridge for everyday orders, expenses, receipts, and eBay financial imports. Android build 236. Retain 3.0.127 as the previous published build.

- Reads both supported eBay financial refund ID formats with matching source evidence; re-imports do not duplicate the refund. New shared refund IDs remain disabled in this bridge.
- Recognizes specific newer tax records without applying them to ordinary books. It does not add .133's tax workflows.
- No live database, sync configuration, or Dropbox changes.

## Known Schedule C limitations

This is a sync release, not a filing update. Use a separately verified workflow for filing. Existing issues carried forward from .127 are not changed in this release:

- Direct or custom-channel customer refunds may be netted on line 1 instead of shown on line 2.
- Part V may group different operating expenses into one row instead of listing the expense types separately.
- A paid TCGplayer order after the imported summary cutoff may produce a warning without blocking close.
- A seller-fee credit from an earlier year may offset line 10 without the prior-year tax-benefit determination.

## Verification

The verified .127 base was reconstructed from the original signed APK sources. A fresh simulated compatibility run passed 60 bridge checks plus 7 cross-version and refund checks, including mixed-version ordinary sync and pending-order preservation. These checks do not validate a signed install or make the bridge's tax output filing-ready.

Release verification: the signed package uses the original Android signing
certificate, and the reconstructed upload matches the signed candidate.
Full offline source verification is not a clean pass: the reconstructed
3.0.127 baseline shares the same outstanding failures. The only new
failure was in test registration, fixed and verified separately. No
production database changes. 3.0.127 remains available as rollback.

APK SHA-256: `141a7a3682146274d9a10957d57b248e8798aa4d811210a19424deaae7fc6820`.
