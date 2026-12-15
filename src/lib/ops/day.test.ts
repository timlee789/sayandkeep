import test from "node:test";
import assert from "node:assert/strict";
import { dayStartNY, nyDate, nyHour, previousDay } from "./day";

/** The report's day is Tim's day (Atlanta), whatever clock the machine runs on. */
test("the date is New York's, not UTC's", () => {
  assert.equal(nyDate(new Date("2027-01-05T04:59:00Z")), "2027-01-04");
  assert.equal(nyDate(new Date("2027-01-05T05:00:00Z")), "2027-01-05");
});

test("the hour runs from 0 to 23", () => {
  assert.equal(nyHour(new Date("2027-01-05T05:30:00Z")), 0);
  assert.equal(nyHour(new Date("2027-01-06T04:59:00Z")), 23);
  assert.equal(nyHour(new Date("2027-07-01T13:00:00Z")), 9);
});

test("the day starts at New York midnight, winter and summer", () => {
  assert.equal(dayStartNY("2027-01-05").toISOString(), "2027-01-05T05:00:00.000Z");
  assert.equal(dayStartNY("2027-07-01").toISOString(), "2027-07-01T04:00:00.000Z");
});

test("the day before, over a month and over the hour change", () => {
  assert.equal(previousDay("2027-03-01"), "2027-02-28");
  assert.equal(previousDay("2027-03-15"), "2027-03-14");
  assert.equal(previousDay("2027-01-01"), "2026-12-31");
});
