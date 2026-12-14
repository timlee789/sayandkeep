import test from "node:test";
import assert from "node:assert/strict";

// Local DB only (same guard as scripts/clips-e2e.ts)
if (/neon|vercel/i.test(process.env.DATABASE_URL ?? "")) {
  console.error("family.test: production DATABASE_URL found — refusing to run.");
  process.exit(1);
}

import { db } from "../db";
import { familyLinkFor, renewFamilyLink, resolveFamily } from "./family";

async function newAccount(name = "가족 시험") {
  const phone = `+1555018${String(Math.floor(Math.random() * 1e4)).padStart(4, "0")}${String(Date.now() % 1000).padStart(3, "0")}`;
  return db.account.create({ data: { phone, name } });
}

test("familyLinkFor: the same code twice, long and URL-safe", async () => {
  const a = await newAccount();
  const one = await familyLinkFor(a.id);
  const two = await familyLinkFor(a.id);
  assert.equal(one, two);
  assert.ok(one.length >= 22);
  assert.match(one, /^[A-Za-z0-9_-]+$/);
  assert.equal(await db.familyLink.count({ where: { accountId: a.id } }), 1);
});

test("familyLinkFor: two first renders at once give a code that works, and the next ask is stable", async () => {
  const a = await newAccount();
  const [x, y] = await Promise.all([familyLinkFor(a.id), familyLinkFor(a.id)]);
  assert.ok((await resolveFamily(x)) && (await resolveFamily(y)));
  const next = await familyLinkFor(a.id);
  assert.equal(next, await familyLinkFor(a.id));
  assert.ok([x, y].includes(next));
});

test("renewFamilyLink: the old code stops, the new one gives the account and name", async () => {
  const a = await newAccount("김순자");
  const old = await familyLinkFor(a.id);
  assert.deepEqual(await resolveFamily(old), { accountId: a.id, owner: "김순자" });
  const fresh = await renewFamilyLink(a.id);
  assert.notEqual(fresh, old);
  assert.equal(await resolveFamily(old), null);
  assert.deepEqual(await resolveFamily(fresh), { accountId: a.id, owner: "김순자" });
  assert.equal(await familyLinkFor(a.id), fresh);
});

test("resolveFamily: unknown code is null; no name gives an empty owner", async () => {
  assert.equal(await resolveFamily("no-such-code-no-such-code-x"), null);
  assert.equal(await resolveFamily(""), null);
  const a = await newAccount("");
  assert.equal((await resolveFamily(await familyLinkFor(a.id)))?.owner, "");
});
