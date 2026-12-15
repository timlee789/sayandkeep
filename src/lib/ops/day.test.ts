import test from "node:test";
import assert from "node:assert/strict";
import { dayStartNY, nyClock, nyDate, previousDay } from "./day";

/** The report's day is Tim's day (Atlanta), whatever clock the machine runs on. */
test("the date is New York's, not UTC's", () => {
  assert.equal(nyDate(new Date("2027-01-05T04:59:00Z")), "2027-01-04");
  assert.equal(nyDate(new Date("2027-01-05T05:00:00Z")), "2027-01-05");
});

test("the clock runs from 00:00 to 23:59, winter and summer", () => {
  assert.equal(nyClock(new Date("2027-01-05T05:03:00Z")), "00:03");
  assert.equal(nyClock(new Date("2027-01-06T04:59:00Z")), "23:59");
  assert.equal(nyClock(new Date("2027-07-01T13:30:00Z")), "09:30");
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
