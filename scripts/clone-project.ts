import "dotenv/config";
import { db } from "../src/lib/db";
import { hashToken, newToken } from "../src/lib/tokens";

/**
 * Test helper: copy a project (customer, consent, guide, stories, photos,
 * scope, the confirmed plan) into a new code, so a later stage can be tried
 * without using up the original. Files are shared, not copied.
 *   npm run clone -- C01
 */

async function main() {
  const code = process.argv[2];
  if (!code) throw new Error("usage: npm run clone -- C01");
  const src = await db.project.findUniqueOrThrow({
    where: { code },
    include: {
      participants: { include: { consents: true } },
      guide: true,
      tellings: { orderBy: { createdAt: "asc" } },
      showings: { orderBy: { createdAt: "asc" } },
      scope: true,
      plans: { where: { status: "confirmed" }, orderBy: { version: "desc" }, take: 1, include: { items: true } },
    },
  });
  const count = await db.project.count();
  const newCode = `C${String(count + 1).padStart(2, "0")}`;
  const project = await db.project.create({
    data: {
      code: newCode,
      stage: src.stage,
      status: src.status,
      gatePlan: src.gatePlan,
      gateDraft: src.gateDraft,
    },
  });
  const pMap = new Map<string, string>();
  for (const p of src.participants) {
    const np = await db.participant.create({
      data: { projectId: project.id, role: p.role, name: `${p.name} (복사본)` },
    });
    pMap.set(p.id, np.id);
    for (const c of p.consents) {
      await db.consent.create({ data: { participantId: np.id, kind: c.kind, value: c.value, docVersion: c.docVersion } });
    }
  }
  if (src.guide) {
    const { id: _id, projectId: _p, updatedAt: _u, ...g } = src.guide;
    await db.projectGuide.create({
      data: { ...g, scopePrompts: g.scopePrompts as object, cards: g.cards as object, projectId: project.id },
    });
  }
  for (const s of src.scope) {
    await db.scopeItem.create({
      data: { projectId: project.id, key: s.key, value: s.value, source: s.source, confirmed: s.confirmed, deferred: s.deferred },
    });
  }
  const plan = src.plans[0];
  const itemMap = new Map<string, string>();
  const tMap = new Map<string, string>();
  const sMap = new Map<string, string>();
  for (const t of src.tellings) {
    const { id, projectId: _p, participantId, planItemId: _pi, words, ...rest } = t;
    const nt = await db.telling.create({
      data: { ...rest, ...(words ? { words } : {}), projectId: project.id, participantId: pMap.get(participantId)! },
    });
    tMap.set(id, nt.id);
  }
  for (const s of src.showings) {
    const { id, projectId: _p, participantId, planItemId: _pi, ...rest } = s;
    const ns = await db.showing.create({
      data: { ...rest, projectId: project.id, participantId: pMap.get(participantId)! },
    });
    sMap.set(id, ns.id);
  }
  if (plan) {
    const np = await db.plan.create({
      data: {
        projectId: project.id,
        version: 1,
        status: "confirmed",
        titles: plan.titles as object,
        chosenTitle: plan.chosenTitle,
        oneLine: plan.oneLine,
        audience: plan.audience,
        form: plan.form,
        createdBy: plan.createdBy,
      },
    });
    for (const i of plan.items) {
      const ni = await db.planItem.create({
        data: {
          planId: np.id,
          order: i.order,
          title: i.title,
          summary: i.summary,
          excluded: i.excluded,
          moreToHear: i.moreToHear as object,
          niceToShow: i.niceToShow as object,
          sourceTellings: (i.sourceTellings as string[]).map((x) => tMap.get(x)).filter(Boolean) as string[],
          sourceShowings: (i.sourceShowings as string[]).map((x) => sMap.get(x)).filter(Boolean) as string[],
        },
      });
      itemMap.set(i.id, ni.id);
    }
  }
  // Re-link stories and photos to the copied groups.
  for (const t of src.tellings) {
    if (t.planItemId && itemMap.has(t.planItemId)) {
      await db.telling.update({ where: { id: tMap.get(t.id)! }, data: { planItemId: itemMap.get(t.planItemId) } });
    }
  }
  for (const s of src.showings) {
    if (s.planItemId && itemMap.has(s.planItemId)) {
      await db.showing.update({ where: { id: sMap.get(s.id)! }, data: { planItemId: itemMap.get(s.planItemId) } });
    }
  }
  const subject = [...pMap.values()][0];
  const token = newToken();
  await db.accessLink.create({ data: { participantId: subject, tokenHash: hashToken(token) } });
  await db.event.create({ data: { projectId: project.id, type: "cloned", detail: { from: code } } });
  console.log(`${newCode} 만듦 (${code} 복사본). 고객 화면: /p/${token}`);
}

main().finally(() => db.$disconnect());
