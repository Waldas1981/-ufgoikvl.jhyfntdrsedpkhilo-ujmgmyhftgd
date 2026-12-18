"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const {
  parseLocation,
  buildMapUrl
} = require("../location-marker.js");

test("parses a comma-separated coordinate pair with the default zoom", () => {
  assert.deepEqual(parseLocation("51.5007, -0.1246"), {
    lat: 51.5007,
    lon: -0.1246,
    zoom: 16
  });
});

test("parses whitespace-separated coordinates and an optional zoom", () => {
  assert.deepEqual(parseLocation("40.7128 -74.0060 12"), {
    lat: 40.7128,
    lon: -74.006,
    zoom: 12
  });
});

test("accepts a unicode minus sign", () => {
  assert.deepEqual(parseLocation("48.8584, −2.2945"), {
    lat: 48.8584,
    lon: -2.2945,
    zoom: 16
  });
});

test("accepts latitude/longitude location objects", () => {
  assert.deepEqual(parseLocation({ latitude: "35.6762", longitude: "139.6503", zoom: 14 }), {
    lat: 35.6762,
    lon: 139.6503,
    zoom: 14
  });
});

test("extracts coordinates and zoom from a Google Maps place URL", () => {
  const input = "https://www.google.com/maps/place/London/@51.5007,-0.1246,15z/data=!4m2!3m1!1s0x0:0x0";
  assert.deepEqual(parseLocation(input), {
    lat: 51.5007,
    lon: -0.1246,
    zoom: 15
  });
});

test("extracts a coordinate query from a Google Maps URL", () => {
  assert.deepEqual(parseLocation("https://maps.google.com/?q=35.6762,139.6503&z=14"), {
    lat: 35.6762,
    lon: 139.6503,
    zoom: 14
  });
});

test("extracts marker parameters and hash zoom from OpenStreetMap", () => {
  const input = "https://www.openstreetmap.org/?mlat=48.8584&mlon=2.2945#map=17/48.8584/2.2945";
  assert.deepEqual(parseLocation(input), {
    lat: 48.8584,
    lon: 2.2945,
    zoom: 17
  });
});

test("extracts coordinates from an OpenStreetMap hash alone", () => {
  assert.deepEqual(parseLocation("https://www.openstreetmap.org/#map=13/41.9028/12.4964"), {
    lat: 41.9028,
    lon: 12.4964,
    zoom: 13
  });
});

test("accepts named latitude and longitude query parameters", () => {
  assert.deepEqual(parseLocation("https://example.com/map?lat=52.52&lng=13.405&z=11"), {
    lat: 52.52,
    lon: 13.405,
    zoom: 11
  });
});

test("builds a fixed-origin OpenStreetMap marker URL", () => {
  assert.equal(
    buildMapUrl("51.5007, -0.1246"),
    "https://www.openstreetmap.org/?mlat=51.5007&mlon=-0.1246#map=16/51.5007/-0.1246"
  );
});

test("buildMapUrl also accepts an already parsed location", () => {
  const location = parseLocation("40.7128, -74.006, 12");
  assert.equal(
    buildMapUrl(location),
    "https://www.openstreetmap.org/?mlat=40.7128&mlon=-74.006#map=12/40.7128/-74.006"
  );
});

test("rejects empty and malformed input", () => {
  assert.throws(() => parseLocation(""), /Enter latitude\/longitude/);
  assert.throws(() => parseLocation("London"), /complete http\(s\) map URL/);
  assert.throws(() => parseLocation(null), /Enter latitude\/longitude/);
});

test("rejects out-of-range coordinates", () => {
  assert.throws(() => parseLocation("91, 0"), /Latitude must be between/);
  assert.throws(() => parseLocation("0, 181"), /Longitude must be between/);
  assert.throws(() => parseLocation({ lat: "north", lon: 0 }), /Latitude must be a valid number/);
});

test("rejects invalid zoom values", () => {
  assert.throws(() => parseLocation("51.5, -0.12, 0"), /Zoom must be between 1 and 19/);
  assert.throws(() => parseLocation("51.5, -0.12, 20"), /Zoom must be between 1 and 19/);
  assert.throws(() => parseLocation("51.5, -0.12, nope"), /Zoom must be a valid number/);
});

test("rejects unsafe protocols and unresolved short links", () => {
  assert.throws(() => parseLocation("javascript:alert(1)"), /Only complete http\(s\) map URLs/);
  assert.throws(() => parseLocation("https://maps.app.goo.gl/example"), /Short links are not resolved/);
});

test("rejects map URLs that do not contain coordinates", () => {
  assert.throws(
    () => parseLocation("https://www.google.com/maps/place/London"),
    /No coordinates were found/
  );
});
