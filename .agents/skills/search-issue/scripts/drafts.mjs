const unique = (values) => [...new Set(values)];
const canonical = (value) => JSON.stringify(value, (_key, item) =>
  item && typeof item === 'object' && !Array.isArray(item)
    ? Object.fromEntries(Object.keys(item).sort().map((key) => [key, item[key]]))
    : item);

export const collectRecords = (invocations, type, preserveRoute = false) => {
  const records = invocations.flatMap((invocation) =>
    invocation.result.result_type === type
      ? invocation.result.records.map((record) => ({
          ...record, package: invocation.package, invocation_id: invocation.invocation_id,
        }))
      : []);
  const deduplicated = new Map();
  for (const record of records) {
    const key = canonical({
      package: record.package,
      ...(preserveRoute ? { safety_route: record.safety_route } : {}),
      evidence: [...(record.evidence ?? record.evidence_basis ?? [])].sort(),
      theme: record.problem_theme ?? record.problem ?? record.user_problem,
      contract_impact: record.contract_impact,
      affected_surfaces: [...(record.affected_surfaces ?? [])].sort(),
    });
    const previous = deduplicated.get(key);
    if (!previous || (record.severity && record.severity < previous.severity)) {
      deduplicated.set(key, record);
    }
  }
  return [...deduplicated.values()];
};

export const buildDrafts = ({ packages, findings, rdBriefs, domain, bundle = false }) =>
  packages.flatMap((packageName) => {
    const packageFindings = findings.filter((finding) => finding.package === packageName);
    const briefs = rdBriefs.filter((brief) =>
      brief.package === packageName && brief.issue_eligibility === 'register');
    if (packageFindings.length + briefs.length === 0) return [];
    if (!bundle) {
      return [
        ...packageFindings.map((finding) => makeDraft(packageName, [finding], [], domain)),
        ...briefs.map((brief) => makeDraft(packageName, [], [brief], domain)),
      ];
    }
    return [makeDraft(packageName, packageFindings, briefs, domain)];
  }).map((draft, index) => ({ ...draft, draft_id: `D${index + 1}` }));

const makeDraft = (packageName, packageFindings, briefs, domain) => {
  const severity = ['P0', 'P1', 'P2'].find((level) =>
    packageFindings.some((finding) => finding.severity === level)) ?? 'P2';
  return {
    draft_id: '', package: packageName, packages: [packageName],
    title: `[${packageName}] ${packageFindings[0]?.problem ?? briefs[0].user_problem}`,
    findings: packageFindings, rd_briefs: briefs,
    labels: unique([
      'source:package-audit', `priority:${severity.toLowerCase()}`,
      domain.package_area[packageName], `pkg:${packageName}`,
      packageFindings.length === 0 ? 'enhancement' :
        packageFindings.some((finding) => finding.contract_impact !== 'none') ? 'bug' : 'tech-debt',
    ]),
  };
};

// The default stays package-local. Cross-package bundling is deliberately not inferred.
export const draftState = (ledger, domain) => {
  const findings = collectRecords(ledger.invocations, 'audit_finding', ledger.version === 2);
  const rdBriefs = collectRecords(ledger.invocations, 'rd_brief', ledger.version === 2);
  if (ledger.version === 2) {
    const candidates = new Map();
    const remaining = ledger.invocations.map((invocation) => {
      if (invocation.result.result_type !== 'audit_finding') return invocation;
      const records = invocation.result.records.filter((record, index) => {
        if (!['documentation', 'maintenance'].includes(record.synthesis_kind) ||
            record.safety_route !== 'public-issue') return true;
        const id = `${invocation.invocation_id}#${index + 1}`;
        candidates.set(id, { ...record, package: invocation.package,
          invocation_id: invocation.invocation_id, finding_id: id });
        return false;
      });
      return { ...invocation, result: { ...invocation.result, records } };
    });
    const residual = collectRecords(remaining, 'audit_finding', true);
    const packages = ledger.intake.packages;
    // Reconstruct already stored package bundles without changing their receipt markers.
    const bundle = ledger.drafts.some((draft) =>
      !draft.root_cause && draft.findings.length + draft.rd_briefs.length > 1);
    const drafts = buildDrafts({ packages, findings: residual, rdBriefs, domain, bundle });
    const assigned = new Set();
    const order = new Map([...candidates.keys()].map((id, index) => [id, index]));
    for (const group of ledger.synthesis) {
      const members = group.finding_ids.map((id) => {
        if (!candidates.has(id) || assigned.has(id)) throw new TypeError(`Invalid synthesis reference: ${id}`);
        assigned.add(id);
        return candidates.get(id);
      }).sort((a, b) => order.get(a.finding_id) - order.get(b.finding_id));
      const owner = members[0].package;
      if (members.some((member) => member.package !== owner)) throw new TypeError('Cross-package synthesis.');
      const draft = makeDraft(owner, members, [], domain);
      drafts.push({ ...draft, title: `[${owner}] ${group.title}`, root_cause: group.root_cause,
        ...(group.preserve ? { preserve: group.preserve } : {}),
        acceptance_criteria: group.acceptance_criteria });
    }
    if (assigned.size !== candidates.size) throw new TypeError('Missing synthesis references.');
    const firstSource = (draft) => order.get(draft.findings[0]?.finding_id) ?? -1;
    drafts.sort((a, b) => packages.indexOf(a.package) - packages.indexOf(b.package) ||
      firstSource(a) - firstSource(b));
    return { findings, rd_briefs: rdBriefs,
      drafts: drafts.map((draft, index) => ({ ...draft, draft_id: `D${index + 1}` })) };
  }
  return {
    findings, rd_briefs: rdBriefs,
    drafts: buildDrafts({ packages: ledger.intake.packages, findings, rdBriefs, domain, bundle: true }),
  };
};
