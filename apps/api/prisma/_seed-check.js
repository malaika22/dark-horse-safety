const { PrismaClient } = require('@prisma/client');
const p = new PrismaClient();
(async () => {
  const emp = await p.employee.findUnique({ where: { code: 'EMP-4602' } });
  const user = await p.user.findUnique({ where: { email: 'sabih.sk1@gmail.com' } });
  const jobs = await p.dispatchAssignment.groupBy({ by: ['status'], where: { employeeId: emp.id }, _count: true });
  const time = await p.timeEntry.count({ where: { employeeId: emp.id } });
  const locked = await p.timeEntry.count({ where: { employeeId: emp.id, locked: true } });
  const gps = await p.timeEntry.count({ where: { employeeId: emp.id, gpsFlagged: true } });
  const edits = await p.timeEditRequest.count({ where: { employeeId: emp.id, status: 'PENDING' } });
  const cal = await p.fleetCalibration.count({ where: { parentTruck: 'TRK-42', archivedAt: null } });
  const forms = await p.safetyForm.findMany({ where: { code: { startsWith: 'SF-MOBILE' } }, select: { code: true, definition: true } });
  const notes = await p.mobileNotification.findMany({ where: { userId: user.id }, select: { type: true, requiresAction: true } });
  const oncall = await p.onCallAssignment.count({ where: { OR: [{ employeeId: emp.id }, { backupId: emp.id }] } });
  const off = await p.timeOffRequest.count({ where: { employeeId: emp.id } });
  const certs = await p.trainingCertificate.count({ where: { employeeId: emp.id } });
  const cycles = await p.payCycle.groupBy({ by: ['status'], _count: true });
  console.log(JSON.stringify({
    truck: emp.assignedTruck,
    jobs,
    time,
    locked,
    gps,
    edits,
    cal,
    forms: forms.map((f) => ({ code: f.code, sections: Array.isArray(f.definition) ? f.definition.length : 0 })),
    notes,
    oncall,
    off,
    certs,
    cycles,
  }, null, 2));
  await p.$disconnect();
})().catch(async (e) => { console.error(e); await p.$disconnect(); process.exit(1); });
