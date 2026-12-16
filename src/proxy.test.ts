import test from "node:test";
import assert from "node:assert/strict";
import { config } from "./proxy";

/** What PILOT_CODE closes (invite-only, DEC-058) and what stays open without the pilot cookie. */
const gated = (path: string) => new RegExp(`^${config.matcher[0]}$`).test(path);

test("the family link and the other secret links open without the pilot cookie", () => {
  for (const path of ["/f/abc", "/i/abc", "/p/abc", "/privacy", "/api/x"]) assert.equal(gated(path), false, path);
});

test("the site's own pages need the pilot cookie", () => {
  for (const path of ["/", "/keep", "/new", "/start", "/family"]) assert.equal(gated(path), true, path);
});

test("a story opened without the pilot cookie still has its sample pictures and voices", () => {
  for (const path of ["/looks/watercolor-1.jpg", "/moods/2093.jpg", "/samples/talking.mp4", "/voices/f01.mp3", "/icon-192.png"]) assert.equal(gated(path), false, path);
  for (const path of ["/looks", "/voices", "/samples"]) assert.equal(gated(path), true, path);
});
