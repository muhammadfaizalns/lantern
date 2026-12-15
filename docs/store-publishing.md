# Publishing to the browser stores

Every new release is sent to the stores by `.github/workflows/store.yml`: the Chrome Web Store,
Microsoft Edge Add-ons and Firefox Add-ons. It uploads the zips attached to the GitHub release and
submits them for review. A store with no secrets set is skipped, so each one can be set up on its own.

To send an existing release again, open Actions, choose **Stores**, then **Run workflow** and enter
the tag (for example `v1.0.2`).

Secrets go in **Settings, Secrets and variables, Actions, Secrets**. IDs that are not secret go in
the **Variables** tab of the same page.

## Chrome Web Store

The first version has to be uploaded once by hand in the
[Developer Dashboard](https://chrome.google.com/webstore/devconsole/), with the listing text from
`store/listing.md`, the screenshots in `store/` and the privacy answers from `PRIVACY.md`. After that:

1. In the [Google Cloud Console](https://console.cloud.google.com/), create a project, enable the
   **Chrome Web Store API**, set up the OAuth consent screen (External, add yourself as a test user)
   and create an OAuth client of type **Web application** with
   `https://developers.google.com/oauthplayground` as an authorized redirect URI.
2. In the [OAuth Playground](https://developers.google.com/oauthplayground), open the settings,
   choose **Use your own OAuth credentials**, enter the client ID and secret, authorize the scope
   `https://www.googleapis.com/auth/chromewebstore` and exchange the code for tokens.
3. Add the secrets `CWS_CLIENT_ID`, `CWS_CLIENT_SECRET` and `CWS_REFRESH_TOKEN`.
4. Add the variables `CWS_PUBLISHER_ID` (Developer Dashboard, Publisher, Settings) and
   `CWS_EXTENSION_ID` (the 32 letter item ID on the item's Package tab).

Refresh tokens of an OAuth app left in **Testing** expire after 7 days. Publish the consent screen
(no review is needed for your own use) so the token keeps working.

## Microsoft Edge Add-ons

The first version has to be submitted once by hand in
[Partner Center](https://partner.microsoft.com/dashboard/microsoftedge/overview) with the Chrome zip.
After that, open **Publish API** in Partner Center, create API credentials and add:

* Secrets `EDGE_CLIENT_ID` and `EDGE_API_KEY`.
* Variable `EDGE_PRODUCT_ID` (the product ID shown on the extension's overview page).

API keys expire after 72 days; create a new one in Partner Center and update the secret when that happens.

## Firefox Add-ons

No manual first upload is needed: the first submission creates the listing from
`store/amo-metadata.json`.

1. Sign in to the [Developer Hub](https://addons.mozilla.org/developers/addon/api/key/) and generate
   API credentials.
2. Add the secrets `AMO_API_KEY` (the JWT issuer) and `AMO_API_SECRET` (the JWT secret).

Add screenshots and the full description from `store/listing.md` in the Developer Hub after the first
submission.
