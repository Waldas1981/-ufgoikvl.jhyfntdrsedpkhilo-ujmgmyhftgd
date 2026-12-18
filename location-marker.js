(function (root, factory) {
  "use strict";

  const api = factory(root);

  // Export the pure helpers for the Node test suite without requiring a browser.
  if (typeof module === "object" && module.exports && typeof window === "undefined") {
    module.exports = api;
  }

  // Running the file in DevTools opens the manual marker dialog immediately.
  if (root && root.document) {
    root.LocationMarker = api;
    if (root.document.body) {
      api.show();
    } else {
      root.document.addEventListener("DOMContentLoaded", function () {
        api.show();
      }, { once: true });
    }
  }
})(typeof window !== "undefined" ? window : null, function (root) {
  "use strict";

  const DEFAULT_ZOOM = 16;
  const NUMBER_PATTERN = String.raw`[+-]?(?:\d+(?:\.\d*)?|\.\d+)`;
  const PAIR_PATTERN = new RegExp(
    "^\\s*(" + NUMBER_PATTERN + ")(?:\\s*,\\s*|\\s+)(" + NUMBER_PATTERN + ")" +
      "(?:(?:\\s*,\\s*|\\s+)(" + NUMBER_PATTERN + "))?\\s*$",
    "i"
  );

  let activeHost = null;
  let escapeHandler = null;
  let previousFocus = null;

  function toFiniteNumber(value, label) {
    if (value === undefined || value === null || String(value).trim() === "") {
      throw new Error(label + " is missing.");
    }

    const number = Number(value);
    if (!Number.isFinite(number)) {
      throw new Error(label + " must be a valid number.");
    }
    return number;
  }

  function makeLocation(latValue, lonValue, zoomValue) {
    const lat = toFiniteNumber(latValue, "Latitude");
    const lon = toFiniteNumber(lonValue, "Longitude");

    if (lat < -90 || lat > 90) {
      throw new Error("Latitude must be between -90 and 90.");
    }
    if (lon < -180 || lon > 180) {
      throw new Error("Longitude must be between -180 and 180.");
    }

    let zoom = DEFAULT_ZOOM;
    if (zoomValue !== undefined && zoomValue !== null && String(zoomValue).trim() !== "") {
      zoom = Math.round(toFiniteNumber(zoomValue, "Zoom"));
      if (zoom < 1 || zoom > 19) {
        throw new Error("Zoom must be between 1 and 19.");
      }
    }

    return { lat: lat, lon: lon, zoom: zoom };
  }

  function matchPair(value) {
    if (typeof value !== "string") {
      return null;
    }
    return value.trim().replace(/−/g, "-").match(PAIR_PATTERN);
  }

  function hashDetails(url) {
    const match = url.hash.match(
      new RegExp(
        "^#map=(" + NUMBER_PATTERN + ")/(" + NUMBER_PATTERN + ")/(" + NUMBER_PATTERN + ")(?:&|$)",
        "i"
      )
    );
    return match ? { zoom: match[1], lat: match[2], lon: match[3] } : null;
  }

  function parseUrl(text) {
    let url;
    try {
      url = new URL(text);
    } catch (error) {
      throw new Error("Enter latitude/longitude or a complete http(s) map URL.");
    }

    if (url.protocol !== "https:" && url.protocol !== "http:") {
      throw new Error("Only complete http(s) map URLs are supported.");
    }

    if (/(^|\.)maps\.app\.goo\.gl$/i.test(url.hostname) || /(^|\.)goo\.gl$/i.test(url.hostname)) {
      throw new Error("Short links are not resolved. Open the link first, then paste the full map URL.");
    }

    const hash = hashDetails(url);
    const params = url.searchParams;
    const queryZoom = params.get("z") || (hash && hash.zoom) || undefined;

    const latParam = params.get("mlat") || params.get("lat") || params.get("latitude");
    const lonParam = params.get("mlon") || params.get("lon") || params.get("lng") || params.get("longitude");
    if (latParam !== null && lonParam !== null) {
      return makeLocation(latParam, lonParam, queryZoom);
    }

    const pairKeys = ["ll", "q", "query", "center", "destination"];
    for (const key of pairKeys) {
      const pair = matchPair(params.get(key));
      if (pair) {
        return makeLocation(pair[1], pair[2], pair[3] || queryZoom);
      }
    }

    // Google Maps places the coordinates in a path segment such as
    // /@51.5007,-0.1246,16z after the place name.
    const atMatch = url.pathname.match(
      new RegExp(
        "/@(" + NUMBER_PATTERN + "),(" + NUMBER_PATTERN + ")(?:,(" + NUMBER_PATTERN + "))?z?",
        "i"
      )
    );
    if (atMatch) {
      return makeLocation(atMatch[1], atMatch[2], atMatch[3] || queryZoom);
    }

    if (hash) {
      return makeLocation(hash.lat, hash.lon, hash.zoom);
    }

    throw new Error("No coordinates were found in that URL. Paste a full Google Maps or OpenStreetMap link.");
  }

  /**
   * Parse a coordinate pair, a location object, or a supported map URL.
   * Supported string forms include "51.5007, -0.1246", "51.5007 -0.1246 15",
   * Google Maps URLs, and OpenStreetMap URLs.
   */
  function parseLocation(input) {
    if (input && typeof input === "object") {
      return makeLocation(
        input.lat !== undefined ? input.lat : input.latitude,
        input.lon !== undefined ? input.lon : (input.lng !== undefined ? input.lng : input.longitude),
        input.zoom
      );
    }

    if (typeof input !== "string" || input.trim() === "") {
      throw new Error("Enter latitude/longitude or a complete map URL.");
    }

    const text = input.trim().replace(/−/g, "-");
    const pair = matchPair(text);
    if (pair) {
      return makeLocation(pair[1], pair[2], pair[3]);
    }

    // Preserve useful field-specific errors for malformed comma-separated input
    // instead of mistaking it for a URL. URL schemes are explicitly excluded.
    if (!/^[a-z][a-z\d+.-]*:/i.test(text)) {
      const parts = text.split(",");
      if (parts.length === 2 || parts.length === 3) {
        return makeLocation(parts[0], parts[1], parts[2]);
      }
    }

    return parseUrl(text);
  }

  /** Build a fixed-origin OpenStreetMap URL containing a marker. */
  function buildMapUrl(input) {
    const location = parseLocation(input);
    const lat = String(location.lat);
    const lon = String(location.lon);
    const params = new URLSearchParams({ mlat: lat, mlon: lon });
    return "https://www.openstreetmap.org/?" + params.toString() +
      "#map=" + location.zoom + "/" + lat + "/" + lon;
  }

  /** Open a marked map in a new tab and return its URL. */
  function openMap(input) {
    if (!root || typeof root.open !== "function") {
      throw new Error("openMap() is only available in a browser tab.");
    }
    const url = buildMapUrl(input);
    root.open(url, "_blank", "noopener,noreferrer");
    return url;
  }

  function close() {
    const doc = root && root.document;
    if (doc && escapeHandler) {
      doc.removeEventListener("keydown", escapeHandler, true);
    }
    if (activeHost) {
      activeHost.remove();
    }
    if (previousFocus && previousFocus.isConnected && typeof previousFocus.focus === "function") {
      previousFocus.focus();
    }
    activeHost = null;
    escapeHandler = null;
    previousFocus = null;
  }

  /** Display the manual coordinate dialog in the current browser tab. */
  function show() {
    if (!root || !root.document || !root.document.body) {
      throw new Error("Open this script in a loaded browser tab's Inspect console.");
    }

    close();
    const doc = root.document;
    previousFocus = doc.activeElement;

    const host = doc.createElement("div");
    host.setAttribute("data-manual-location-marker", "true");
    host.style.position = "fixed";
    host.style.inset = "0";
    host.style.zIndex = "2147483647";

    const shadow = host.attachShadow({ mode: "open" });
    // All markup below is static. User input is only ever assigned with textContent
    // or used after validation to construct a fixed-origin OpenStreetMap URL.
    shadow.innerHTML = `
      <style>
        :host { all: initial; }
        * { box-sizing: border-box; }
        [hidden] { display: none !important; }
        .backdrop {
          position: fixed; inset: 0; background: rgba(4, 12, 24, 0.72);
          backdrop-filter: blur(4px); font-family: system-ui, sans-serif;
        }
        .panel {
          position: fixed; top: 50%; left: 50%; transform: translate(-50%, -50%);
          width: min(92vw, 480px); padding: 26px; border: 1px solid #314158;
          border-radius: 18px; background: #111c2e; color: #edf4ff;
          box-shadow: 0 24px 80px rgba(0, 0, 0, 0.45);
          font-family: system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
        }
        h1 { margin: 0 36px 8px 0; font-size: 22px; line-height: 1.25; }
        p { margin: 0 0 18px; color: #b7c5d8; font-size: 14px; line-height: 1.5; }
        label { display: block; margin-bottom: 7px; font-size: 13px; font-weight: 650; }
        input {
          width: 100%; padding: 12px 13px; border: 1px solid #40516b; border-radius: 10px;
          outline: none; background: #0a1322; color: #ffffff; font: 14px/1.4 ui-monospace, monospace;
        }
        input:focus { border-color: #65d6ad; box-shadow: 0 0 0 3px rgba(101, 214, 173, 0.16); }
        button, a.button {
          display: inline-block; border: 0; border-radius: 10px; padding: 11px 16px;
          background: #65d6ad; color: #08251c; cursor: pointer; text-decoration: none;
          font: 700 14px/1.2 system-ui, sans-serif;
        }
        button:hover, a.button:hover { background: #83e5c2; }
        .submit { width: 100%; margin-top: 14px; }
        .close {
          position: absolute; top: 14px; right: 14px; width: 32px; height: 32px; padding: 0;
          border-radius: 50%; background: transparent; color: #b7c5d8; font-size: 22px;
        }
        .close:hover { background: #23334a; color: #ffffff; }
        .error { margin: 10px 0 0; color: #ff9d9d; font-size: 13px; }
        .result { margin-top: 18px; padding-top: 16px; border-top: 1px solid #314158; }
        .coordinates { color: #edf4ff; font-family: ui-monospace, monospace; overflow-wrap: anywhere; }
        .note { margin: 18px 0 0; color: #8498b2; font-size: 12px; }
      </style>
      <div class="backdrop"></div>
      <section class="panel" role="dialog" aria-modal="true" aria-labelledby="marker-title">
        <button class="close" type="button" aria-label="Close">×</button>
        <h1 id="marker-title">Manual location marker</h1>
        <p>Enter coordinates or paste a full Google Maps / OpenStreetMap link.</p>
        <form>
          <label for="marker-input">Location</label>
          <input id="marker-input" type="text" autocomplete="off" spellcheck="false"
            placeholder="51.5007, -0.1246 or https://…">
          <p class="error" role="alert" hidden></p>
          <button class="submit" type="submit">Mark location</button>
        </form>
        <div class="result" hidden>
          <p class="coordinates"></p>
          <a class="button" target="_blank" rel="noopener noreferrer">Open marked map</a>
        </div>
        <p class="note">Manual practice only. This tool does not read GeoGuessr round data or submit guesses. If a new tab is blocked, use “Open marked map”.</p>
      </section>
    `;

    const backdrop = shadow.querySelector(".backdrop");
    const closeButton = shadow.querySelector(".close");
    const form = shadow.querySelector("form");
    const input = shadow.querySelector("input");
    const error = shadow.querySelector(".error");
    const result = shadow.querySelector(".result");
    const coordinates = shadow.querySelector(".coordinates");
    const mapLink = shadow.querySelector("a.button");

    backdrop.addEventListener("click", close);
    closeButton.addEventListener("click", close);
    input.addEventListener("input", function () {
      error.hidden = true;
    });

    form.addEventListener("submit", function (event) {
      event.preventDefault();
      error.hidden = true;
      result.hidden = true;

      try {
        const location = parseLocation(input.value);
        const url = buildMapUrl(location);
        coordinates.textContent = "Marker: " + location.lat + ", " + location.lon +
          " · zoom " + location.zoom;
        mapLink.href = url;
        result.hidden = false;
        root.open(url, "_blank", "noopener,noreferrer");
      } catch (caught) {
        error.textContent = caught instanceof Error ? caught.message : String(caught);
        error.hidden = false;
        input.focus();
      }
    });

    escapeHandler = function (event) {
      if (event.key === "Escape") {
        event.preventDefault();
        close();
      }
    };
    doc.addEventListener("keydown", escapeHandler, true);

    activeHost = host;
    doc.body.appendChild(host);
    input.focus();
  }

  return {
    parseLocation: parseLocation,
    buildMapUrl: buildMapUrl,
    openMap: openMap,
    show: show,
    close: close
  };
});
