import { ConflictException } from '@nestjs/common';
import {
  auditAnswerStatus,
  correctiveActions,
  mapAudit,
} from './safety-live.sync';
import { applyLiveSafetyOps, SafetyOpsService } from './safety-ops.service';

const handoffAudit = {
  audit_id: '2023 1-HES',
  date: '2023-06-28',
  status: null,
  auditor: 'Jane Q Doe',
  audit_scope: 'customer_site',
  source_form: 'SITE AUDIT',
  wo_number: '46001134',
  comments: 'Crew did well',
  findings: [
    { answer: 'YES', question: 'IS STATE REGISTRATION CURRENT?' },
    { answer: 'NO', question: 'ARE ALL SDS LABELS PRESENT AND VISIBLE?' },
    {
      answer: 'NOT APPLICABLE',
      question: 'IS THERE A POWERED TRUCK ON LOCATION?',
    },
    {
      answer: 'NO',
      question: 'IS THERE ANY ADDITIONAL EQUIPMENT REQUIRING INSPECTION?',
    },
  ],
  form_fields: {
    supervisor_name: 'Sam Roe',
    spervisor_signature: 'https://example.test/sig.png',
    was_there_any_discrepencies_or_findings_please_explain: 'Broken mirror',
  },
  equipment_checks: [
    {
      check: 'HARNESS INSPECTION',
      brand_and_or_serial_number: '#12',
      overall_condition: 'GOOD',
      visible_tears: 'NO',
    },
  ],
};

describe('audit answers', () => {
  it('counts only failed answers as findings; NO passes where NO is the good answer', () => {
    expect(auditAnswerStatus('Are all SDS labels present?', 'NO')).toBe('OPEN');
    expect(auditAnswerStatus('Are all SDS labels present?', 'YES')).toBe(
      'PASS',
    );
    expect(
      auditAnswerStatus('Is there a powered truck?', 'NOT APPLICABLE'),
    ).toBe('N/A');
    expect(
      auditAnswerStatus(
        'Is there any additional equipment requiring inspection?',
        'NO',
      ),
    ).toBe('PASS');
    expect(
      auditAnswerStatus(
        'Is there any additional equipment requiring inspection?',
        'YES',
      ),
    ).toBe('OPEN');
  });

  it("maps the client's audit with its own fields and no invented owner, due date or severity", () => {
    const audit = mapAudit(handoffAudit);
    expect([
      audit.findings,
      audit.questions,
      audit.open,
      audit.status,
      audit.formStatus,
      audit.client,
    ]).toEqual([1, 4, 1, 'OPEN', '', true]);
    expect(audit.items.map((item) => item.status)).toEqual([
      'PASS',
      'OPEN',
      'N/A',
      'PASS',
    ]);
    expect(audit.items[1]).toEqual({
      id: 'F-2',
      text: 'ARE ALL SDS LABELS PRESENT AND VISIBLE?',
      answer: 'NO',
      status: 'OPEN',
    });
    expect(audit.detail?.signers).toEqual([
      { role: 'AUDITOR', name: 'J. DOE' },
      { role: 'SUPERVISOR', name: 'S. ROE' },
    ]);
    // Signature links stay out of the text fields (the images come through the media controller).
    expect(audit.detail?.fields).toEqual([
      {
        label: 'WAS THERE ANY DISCREPENCIES OR FINDINGS PLEASE EXPLAIN',
        value: 'Broken mirror',
      },
    ]);
    expect(audit.detail?.checks).toEqual([
      {
        check: 'HARNESS INSPECTION',
        serial: '#12',
        condition: 'GOOD',
        answers: [{ label: 'VISIBLE TEARS', value: 'NO' }],
      },
    ]);
    expect(correctiveActions([], [audit]).map((row) => row.id)).toEqual([
      'CA-2023 1-HES-F-2',
    ]);
  });
});

describe('corrective actions and audit writes', () => {
  const ops = new SafetyOpsService();
  const alice = { id: 'u-alice', name: 'A. ALICE' };
  const bob = { id: 'u-bob', name: 'B. BOB' };

  beforeEach(() => {
    const audit = mapAudit(handoffAudit);
    applyLiveSafetyOps({
      audits: [audit],
      actions: correctiveActions([], [audit]),
    });
  });

  it('refuses changes to client records', () => {
    expect(() => ops.complete('CA-2023 1-HES-F-2', alice, 'done')).toThrow(
      ConflictException,
    );
    expect(() => ops.addEvidence('2023 1-HES', 'F-2', alice, 'photo')).toThrow(
      ConflictException,
    );
  });

  it('needs a second person, by user id, to verify', () => {
    const row = ops.createAction({ description: 'Fix mirror' }, alice);
    expect(() => ops.verify(row.id, bob)).toThrow(/nothing to verify/);
    ops.complete(row.id, alice, 'Mirror replaced');
    expect(() => ops.verify(row.id, alice)).toThrow(/second person/);
    const done = ops.verify(row.id, bob, 'Checked on site');
    expect([
      done.status,
      done.verifiedBy,
      done.evidence[0].name,
      done.evidence[0].by,
    ]).toEqual(['CLOSED', 'B. BOB', 'Mirror replaced', 'A. ALICE']);
    expect(() => ops.verify(row.id, bob)).toThrow(ConflictException);
  });

  it('closes an app finding only with evidence, and the audit only when no finding is open', () => {
    const audit = ops.createAudit({ name: 'Yard audit' }, alice);
    ops.addFinding(audit.id, alice, 'Eyewash blocked');
    expect(() => ops.closeAudit(audit.id, alice)).toThrow(/open finding/);
    expect(() => ops.closeFinding(audit.id, 'F-1', alice)).toThrow(/evidence/);
    ops.addEvidence(audit.id, 'F-1', bob, 'Cleared the path');
    const closed = ops.closeAudit(
      ops.closeFinding(audit.id, 'F-1', bob).id,
      bob,
    );
    expect([
      closed.status,
      closed.items[0].closedBy,
      closed.auditor,
      closed.history?.length,
    ]).toEqual(['CLOSED', 'B. BOB', 'A. ALICE', 5]);
  });

  it('shows injury text to admins only', () => {
    applyLiveSafetyOps({
      actions: [
        { ...ops.createAction({ description: 'x' }), restricted: true },
      ],
    });
    const [row] = ops.actions({ view: 'open' }).items;
    expect(row.description).toBe('Only admins can see this');
    expect(ops.action(row.id, true).description).toBe('X');
  });
});
