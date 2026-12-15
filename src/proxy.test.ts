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
