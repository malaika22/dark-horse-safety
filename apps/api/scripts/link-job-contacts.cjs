/**
 * Data step "job-contacts" (P4-S3): each client work order gets a link to the contact named on the client's form.
 *
 * The name is the client's (HandoffRecord work_order, contact_name) and stays where it is. The step only writes
 * WorkOrder.contactId, a column the client's row never had a value in:
 *  - the contact must be one of the job's customer (its primary customer, or tied to it), and not archived;
 *  - the names are compared without regard to case and repeated spaces;
 *  - a name that two contacts of that customer carry gets no link: the step never chooses between two people. The same
 *    person loaded twice (same name, email and phone numbers, at least one of them filled in) is one person; the link
 *    goes to the main contact, else to the one loaded first.
 * Only empty links are filled, 500 jobs at a time, so a second run changes nothing. The row's other columns,
 * updatedAt included, are not touched. `run(prisma)` returns counts.
 *
 *   node scripts/link-job-contacts.cjs
 */
const { runStep, BATCH } = require('./data-step.cjs');

const TWICE = Symbol('twice');
const nameKey = (name) => String(name ?? '').trim().replace(/\s+/g, ' ').toUpperCase();
const key = (customerId, name) => `${customerId}|${nameKey(name)}`;

const digits = (phone) => String(phone ?? '').replace(/\D/g, '');
/** How a person is reached. Null when nothing is on file: then two contacts can't be told to be the same person. */
function reach({ email, mobile, officePhone }) {
  const parts = [String(email ?? '').trim().toLowerCase(), digits(mobile), digits(officePhone)];
  return parts.some(Boolean) ? parts.join('|') : null;
}

/** Contacts, main and oldest first -> Map "customer|NAME" -> contact id, or TWICE when two people share the name. */
function contactIndex(contacts) {
  const index = new Map();
  for (const contact of contacts) {
    if (!contact.customerId || !nameKey(contact.name)) continue;
    const k = key(contact.customerId, contact.name);
    const have = index.get(k);
    if (have === undefined) index.set(k, contact);
    else if (have !== TWICE && have.id !== contact.id && !(reach(have) && reach(have) === reach(contact))) index.set(k, TWICE);
  }
  return index;
}

/** { id } to link, or why not: NO_NAME, TWICE, NONE. */
function pickContact(index, customerId, name) {
  if (!nameKey(name)) return { why: 'NO_NAME' };
  const found = index.get(key(customerId, name));
  if (found === undefined) return { why: 'NONE' };
  return found === TWICE ? { why: 'TWICE' } : { id: found.id };
}

async function run(prisma) {
  const index = contactIndex(await prisma.$queryRawUnsafe(`
    SELECT c.id, c."fullName" AS name, x."customerId", c.email, c.mobile, c."officePhone"
    FROM "Contact" c
    JOIN LATERAL (
      SELECT c."primaryCustomerId" AS "customerId"
      UNION SELECT l."customerId" FROM "ContactCustomer" l WHERE l."contactId" = c.id
    ) x ON x."customerId" IS NOT NULL
    WHERE c."archivedAt" IS NULL ORDER BY c."isPrimary" DESC, c."createdAt", c.id`));
  const counts = { clientJobs: 0, named: 0, linked: 0, linkedNow: 0, sameNameTwice: 0, noSuchContact: 0, noName: 0 };
  for (let after = ''; ; ) {
    const jobs = await prisma.$queryRawUnsafe(
      `SELECT w.id, w."customerId", w."contactId", h.payload->>'contact_name' AS name
       FROM "WorkOrder" w
       LEFT JOIN "HandoffRecord" h ON h.dataset = 'work_order' AND h."recordKey" = w."submissionNumber"
       WHERE w."recordKind" IS NOT NULL AND w.id > $1 ORDER BY w.id LIMIT ${BATCH}`,
      after,
    );
    if (!jobs.length) break;
    after = jobs[jobs.length - 1].id;
    const links = [];
    for (const job of jobs) {
      counts.clientJobs += 1;
      const picked = pickContact(index, job.customerId, job.name);
      if (picked.why !== 'NO_NAME') counts.named += 1;
      if (job.contactId) counts.linked += 1;
      else if (picked.id) links.push({ id: job.id, contact: picked.id });
      else if (picked.why === 'TWICE') counts.sameNameTwice += 1;
      else if (picked.why === 'NONE') counts.noSuchContact += 1;
      else counts.noName += 1;
    }
    if (links.length) {
      const written = await prisma.$executeRawUnsafe(
        `UPDATE "WorkOrder" w SET "contactId" = v.contact
         FROM jsonb_to_recordset($1::jsonb) AS v(id text, contact text)
         WHERE w.id = v.id AND w."contactId" IS NULL AND w."recordKind" IS NOT NULL`,
        JSON.stringify(links),
      );
      counts.linkedNow += written;
      counts.linked += written;
    }
  }
  return counts;
}

if (require.main === module) runStep('job-contacts', run);

module.exports = { run, contactIndex, pickContact, nameKey };
