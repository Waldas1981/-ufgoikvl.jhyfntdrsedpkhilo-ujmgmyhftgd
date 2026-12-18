# Inspect Location Marker

A dependency-free browser-console helper that turns **manually supplied** coordinates or a map link into an OpenStreetMap marker.

> **Fair-play and privacy:** this is a manual practice tool. It does not read GeoGuessr game state, detect hidden round answers, automate guesses, submit scores, or request device-location permission. Only use it where you have permission.

## Use it from Inspect / DevTools

1. Open [`location-marker.js`](location-marker.js) and copy the entire file. Review the code before running it; never paste unfamiliar code into a browser console.
2. In the browser tab where you want the dialog, open DevTools with **F12** or **Ctrl+Shift+I** ( **Cmd+Option+I** on macOS), then select **Console**.
3. Paste the file contents into the Console and press **Enter**. If your browser blocks console pasting, use its normal DevTools snippet workflow rather than disabling browser security warnings.
4. Enter any supported location below and select **Mark location**.
5. A new OpenStreetMap tab should open with a marker. If the browser blocks the tab, select **Open marked map** in the dialog.

Press **Escape** or select **×** to close the dialog.

## Supported input

```text
51.5007, -0.1246
40.7128 -74.0060 12
https://www.google.com/maps/place/London/@51.5007,-0.1246,15z
https://maps.google.com/?q=35.6762,139.6503&z=14
https://www.openstreetmap.org/?mlat=48.8584&mlon=2.2945#map=17/48.8584/2.2945
```

The optional third number is zoom, from 1 to 19; the default is 16. Latitude must be between -90 and 90, and longitude between -180 and 180. Short URL redirects are not followed—open a short link first and paste the resulting full URL.

## Console API

After running the file, these commands are also available:

```js
// Open a marked map directly (a pop-up blocker may require using the dialog instead).
LocationMarker.openMap("51.5007, -0.1246");

// Get a URL without opening a tab.
LocationMarker.buildMapUrl("51.5007, -0.1246");

// Parse and validate input.
LocationMarker.parseLocation("https://maps.google.com/?q=35.6762,139.6503&z=14");

// Reopen or close the dialog.
LocationMarker.show();
LocationMarker.close();
```

## Privacy and implementation

- No packages, trackers, geolocation, or background requests.
- No network request is made until you open the generated OpenStreetMap URL.
- The dialog uses a shadow root and treats input as text, not HTML.
- Generated map URLs always use the fixed HTTPS origin `www.openstreetmap.org`.

## Tests

Node.js 18 or newer is required for the tests; the browser script itself has no runtime dependencies.

```sh
npm test
```
