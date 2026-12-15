import type { Prisma } from "@/generated/prisma/client";
import { adminBoard } from "../adminBoard";
import { ACTIVE } from "../aiGen";
import { jobUsd } from "../cost";
import { db } from "../db";
import { KEEP } from "../keep/rules";
import { READY } from "../texts";
import { macState } from "../workerBeat";
import { dayStartNY, nyDate, previousDay } from "./day";

/**
 * AI 운영실 (design 5-2): the numbers the morning report is written from. The Mac worker writes them to a file that an AI
 * reads, so NOTHING personal may be in here: no name, phone, topic, words, link or database id. Stories go by code.
 * Customers are the accounts not marked as a test (Account.isTest); what a test account does is only under `tests` and,
 * marked, under `open`.
 */
export type OpsStory = {
  code: string;
  service: "keep" | "story" | "talk" | "clips" | "other";
  label: string;
  next: "tim" | "customer" | "ai";
  todo: string | null;
  stuck: boolean;
  hours: number; // since it last moved, rounded down
  dueInHours: number | null; // until the scene pictures are due (PICTURES_DUE_HOURS after paying, or after their reading); negative = late
  aiUsd: number;
  test: boolean;
};

export type OpsDaily = {
  v: 1;
  date: string; // the New York day it was made on; "yesterday" is the day before
  madeAt: string;
  /** entered: people who came in for the first time. The rest are stories (a title in parts is one); videoStarted and delivered: every kind of video. */
  yesterday: { entered: number; keepStarted: number; kept: number; videoStarted: number; delivered: number; erased: number; aiUsd: number };
  /** People so far, not stories. videoStarted, delivered and watched: 이야기 영상 only; 영상·사진 편집 is under clips*. */
  beta: {
    invited: number;
    entered: number;
    opened: number;
    recorded: number;
    kept: number;
    videoStarted: number;
    delivered: number;
    watched: number;
    keptOnly: number;
    clipsStarted: number;
    clipsDelivered: number;
  };
  open: OpsStory[]; // the nearest promised time first, then the longest waiting
  textsDue: { count: number; oldestHours: number | null };
  queue: { aiJobs: number };
  relayOk: boolean;
  payments: null; // real payments have not started
  tests: { accounts: number; stories: number };
};

const HOUR = 3600 * 1000;
/** MakingWait.tsx (timGate): "24시간 안에 장면 그림을 먼저 보여 드려요", told only to a picture story whose pictures Tim looks at first. */
const PICTURES_DUE_HOURS = 24;

const serviceOf = (p: { service: string | null; videoKind: string }): OpsStory["service"] =>
  p.service === KEEP ? "keep" : p.videoKind === "clips" ? "clips" : p.videoKind === "talking" ? "talk" : p.videoKind === "pictures" ? "story" : "other";

const cents = (usd: number) => Math.round(usd * 100) / 100;

/** `only` is for the tests: count these accounts and nothing else. */
export async function opsDaily(now: Date, only?: { accountIds: string[] }): Promise<OpsDaily> {
  const date = nyDate(now);
  const from = dayStartNY(previousDay(date));
  const to = dayStartNY(date);
  const yesterday = (d: Date | null) => !!d && d >= from && d < to;
  const ofCustomers: Prisma.ProjectWhereInput = { account: { isTest: false, ...(only ? { id: { in: only.accountIds } } : {}) } };

  const [accounts, board, jobs, finished, texts, aiJobs, mac] = await Promise.all([
    db.account.findMany({
      where: only ? { id: { in: only.accountIds } } : {},
      select: {
        id: true,
        isTest: true,
        firstLoginAt: true,
        invites: { select: { id: true }, take: 1 },
        projects: {
          select: {
            id: true, service: true, videoKind: true, gatePictures: true, keepSeriesId: true, createdAt: true, keptAt: true, paidAt: true, picturesAt: true,
            deliveredAt: true, erasedAt: true, stoppedAt: true, hiddenAt: true,
            tellings: { where: { kind: "voice" }, select: { id: true }, take: 1 },
            events: { where: { type: { in: ["video_opened", "video_downloaded"] } }, select: { id: true }, take: 1 },
          },
        },
      },
    }),
    adminBoard(),
    db.job.findMany({
      where: { createdAt: { gte: from, lt: to }, project: ofCustomers },
      select: { model: true, inputTokens: true, outputTokens: true, audioSeconds: true },
    }),
    // the first "your video is ready" text: deliveredAt moves again when Tim marks that text as sent
    db.textTodo.groupBy({ by: ["projectId"], where: { kind: { in: READY }, project: ofCustomers }, _min: { createdAt: true } }),
    db.textTodo.findMany({ where: { status: "due", project: ofCustomers }, select: { createdAt: true } }),
    db.aiJob.count({ where: { step: { in: ACTIVE } } }),
    macState(),
  ]);

  const people = accounts
    .filter((a) => !a.isTest)
    .map((a) => {
      const here = a.projects.filter((p) => !p.erasedAt).map((p) => ({ ...p, is: serviceOf(p) }));
      return { ...a, keeps: here.filter((p) => p.is === "keep"), videos: here.filter((p) => p.is === "story" || p.is === "talk"), clips: here.filter((p) => p.is === "clips") };
    });
  const count = (test: (a: (typeof people)[number]) => boolean) => people.filter(test).length;
  const kept = (a: (typeof people)[number]) => a.keeps.some((p) => p.keptAt);
  const started = (a: (typeof people)[number]) => a.videos.some((p) => p.paidAt);

  const keeps = people.flatMap((a) => a.keeps).filter((p) => !p.keepSeriesId);
  const videos = people.flatMap((a) => [...a.videos, ...a.clips]);
  const oldestText = Math.min(...texts.map((t) => t.createdAt.getTime()));
  const testers = accounts.filter((a) => a.isTest);

  return {
    v: 1,
    date,
    madeAt: now.toISOString(),
    yesterday: {
      entered: count((a) => yesterday(a.firstLoginAt)),
      keepStarted: keeps.filter((p) => yesterday(p.createdAt)).length,
      kept: keeps.filter((p) => yesterday(p.keptAt)).length,
      videoStarted: videos.filter((p) => yesterday(p.paidAt)).length,
      delivered: finished.filter((t) => yesterday(t._min.createdAt)).length,
      erased: people.flatMap((a) => a.projects).filter((p) => yesterday(p.erasedAt)).length,
      aiUsd: cents(jobs.reduce((n, j) => n + jobUsd(j), 0)),
    },
    beta: {
      invited: count((a) => a.invites.length > 0),
      entered: count((a) => !!a.firstLoginAt),
      opened: count((a) => a.keeps.length > 0),
      recorded: count((a) => a.keeps.some((p) => p.keptAt || p.tellings.length)),
      kept: count(kept),
      videoStarted: count(started),
      delivered: count((a) => a.videos.some((p) => p.deliveredAt)),
      watched: count((a) => a.videos.some((p) => p.events.length)),
      keptOnly: count((a) => kept(a) && !started(a)),
      clipsStarted: count((a) => a.clips.some((p) => p.paidAt)),
      clipsDelivered: count((a) => a.clips.some((p) => p.deliveredAt)),
    },
    open: await openStories(now, board.rows, accounts, !only),
    textsDue: { count: texts.length, oldestHours: texts.length ? Math.floor((now.getTime() - oldestText) / HOUR) : null },
    queue: { aiJobs },
    relayOk: mac.relay,
    payments: null,
    tests: { accounts: testers.length, stories: testers.flatMap((a) => a.projects).filter((p) => !p.erasedAt).length },
  };
}

type Account = { isTest: boolean; projects: { id: string; service: string | null; videoKind: string; gatePictures: boolean; paidAt: Date | null; picturesAt: Date | null; stoppedAt: Date | null; hiddenAt: Date | null }[] };

/**
 * The stories someone still has to act on, from the admin home's own list. Only the fields named here are copied: a row
 * also holds the name, the phone, the topic and the customer's words.
 */
async function openStories(now: Date, rows: Awaited<ReturnType<typeof adminBoard>>["rows"], accounts: Account[], withLinks: boolean): Promise<OpsStory[]> {
  const known = new Map(accounts.flatMap((a) => a.projects.map((p) => [p.id, { ...p, test: a.isTest }] as const)));
  if (withLinks) {
    // links Tim made himself have no account: never a customer
    const links = await db.project.findMany({ where: { accountId: null }, select: { id: true, service: true, videoKind: true, gatePictures: true, paidAt: true, picturesAt: true, stoppedAt: true, hiddenAt: true } });
    for (const p of links) known.set(p.id, { ...p, test: true });
  }
  const open = rows.flatMap((r) => {
    const p = known.get(r.id);
    return p && !p.stoppedAt && !p.hiddenAt && r.kind === "now" && r.next !== "end" && r.status !== "delivered" ? [{ r, p, next: r.next }] : [];
  });
  const ids = open.map((x) => x.p.id);
  const [jobs, readings] = await Promise.all([
    db.job.findMany({ where: { projectId: { in: ids } }, select: { projectId: true, model: true, inputTokens: true, outputTokens: true, audioSeconds: true } }),
    db.event.groupBy({ by: ["projectId"], where: { projectId: { in: ids }, type: "reading_done" }, _max: { createdAt: true } }),
  ]);
  const readAt = new Map(readings.map((e) => [e.projectId, e._max.createdAt!]));
  const usd = new Map<string, number>();
  for (const j of jobs) usd.set(j.projectId, (usd.get(j.projectId) ?? 0) + jobUsd(j));

  return open
    .map(({ r, p, next }): OpsStory => {
      const service = serviceOf(p);
      // a reading of over a day is Tim's turn on the board (a call), but the customer is the one it waits for
      const promised = service === "story" && p.gatePictures && next !== "customer" && r.status !== "reading" && p.paidAt && !p.picturesAt;
      const from = Math.max(p.paidAt?.getTime() ?? 0, readAt.get(p.id)?.getTime() ?? 0);
      return {
        code: r.code,
        service,
        label: r.label,
        next,
        todo: r.todo,
        stuck: r.stuck,
        hours: Math.max(0, Math.floor((now.getTime() - r.since.getTime()) / HOUR)),
        dueInHours: promised ? Math.floor((from + PICTURES_DUE_HOURS * HOUR - now.getTime()) / HOUR) : null,
        aiUsd: cents(usd.get(p.id) ?? 0),
        test: p.test,
      };
    })
    .sort((a, b) => (a.dueInHours ?? Infinity) - (b.dueInHours ?? Infinity) || b.hours - a.hours);
}
