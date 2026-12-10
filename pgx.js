// CYP2C19 interpretation engine (deterministic, no AI).
// Every rule below comes from a published CPIC guideline table (see EVIDENCE_* objects).
// Only drugs whose CPIC recommendation depends on CYP2C19 alone are enabled.
// Educational prototype. Not for clinical use. A pharmacist should compare the rules with the
// guideline tables before any real-world use.

const ALLELE_FUNCTION = { '*1': 'normal', '*2': 'none', '*3': 'none', '*17': 'increased' };
const SUPPORTED_ALLELES = Object.keys(ALLELE_FUNCTION);

function parseDiplotype(input) {
  if (typeof input !== 'string') return null;
  const parts = input.replace(/\s/g, '').split('/');
  if (parts.length !== 2) return null;
  if (!(parts[0] in ALLELE_FUNCTION) || !(parts[1] in ALLELE_FUNCTION)) return null;
  return parts;
}

// Genotype to phenotype: CPIC CYP2C19 translation (2022 update, also used by the guidelines below).
function phenotypeForDiplotype(input) {
  const alleles = parseDiplotype(input);
  if (!alleles) return null;
  const f = alleles.map((a) => ALLELE_FUNCTION[a]);
  const n = (x) => f.filter((v) => v === x).length;
  if (n('increased') === 2) return 'Ultrarapid Metabolizer';
  if (n('increased') === 1 && n('normal') === 1) return 'Rapid Metabolizer';
  if (n('normal') === 2) return 'Normal Metabolizer';
  if (n('none') === 2) return 'Poor Metabolizer';
  if (n('none') === 1 && n('normal') === 1) return 'Intermediate Metabolizer';
  if (n('none') === 1 && n('increased') === 1) return 'Likely Intermediate Metabolizer';
  return null;
}

const UM = 'Ultrarapid Metabolizer', RM = 'Rapid Metabolizer', NM = 'Normal Metabolizer',
  IM = 'Intermediate Metabolizer', LIM = 'Likely Intermediate Metabolizer', PM = 'Poor Metabolizer';
const withLIM = (r) => ({ ...r, [LIM]: r[IM] });
const SEE = 'See guideline table';

// ---------- Evidence ----------
const EVIDENCE_CLOPIDOGREL = {
  source: 'CPIC', guideline: 'CYP2C19 Genotype and Clopidogrel Therapy: 2022 Update', version: '2022',
  url: 'https://pmc.ncbi.nlm.nih.gov/articles/PMC9287492',
  citation: 'Lee CR et al. Clin Pharmacol Ther 2022;112(5):959-967. doi:10.1002/cpt.2526',
};
const EVIDENCE_PPI = {
  source: 'CPIC', guideline: 'CYP2C19 and Proton Pump Inhibitor Dosing', version: '2021',
  url: 'https://pmc.ncbi.nlm.nih.gov/articles/PMC7868475',
  citation: 'Lima JJ et al. Clin Pharmacol Ther 2021;109(6):1417-1423. doi:10.1002/cpt.2015',
};
const EVIDENCE_SSRI = {
  source: 'CPIC', guideline: 'CYP2D6, CYP2C19, CYP2B6, SLC6A4, and HTR2A Genotypes and Serotonin Reuptake Inhibitor Antidepressants', version: '2023',
  url: 'https://pmc.ncbi.nlm.nih.gov/articles/PMC10564324',
  citation: 'Bousman CA et al. Clin Pharmacol Ther 2023;114(1):51-68. doi:10.1002/cpt.2903',
};
const EVIDENCE_VORI = {
  source: 'CPIC', guideline: 'CYP2C19 and Voriconazole Therapy', version: '2016',
  url: 'https://pmc.ncbi.nlm.nih.gov/articles/PMC5474211',
  citation: 'Moriyama B et al. Clin Pharmacol Ther 2017;102(1):45-51. doi:10.1002/cpt.583',
};

// ---------- Rules (category: standard | adjust | alternative) ----------
const CLOPIDOGREL_RULES = withLIM({
  [UM]: { recommendation: 'If considering clopidogrel, use at standard dose (75 mg/day).', implication: 'Increased clopidogrel active metabolite formation; lower on-treatment platelet reactivity; no association with higher bleeding risk.', strength: 'Strong', category: 'standard' },
  [RM]: { recommendation: 'If considering clopidogrel, use at standard dose (75 mg/day).', implication: 'Normal or increased clopidogrel active metabolite formation; normal or lower on-treatment platelet reactivity; no association with higher bleeding risk.', strength: 'Strong', category: 'standard' },
  [NM]: { recommendation: 'If considering clopidogrel, use at standard dose (75 mg/day).', implication: 'Normal clopidogrel active metabolite formation; normal on-treatment platelet reactivity.', strength: 'Strong', category: 'standard' },
  [IM]: { recommendation: 'Avoid standard-dose (75 mg) clopidogrel if possible.', implication: 'Reduced clopidogrel active metabolite formation; increased on-treatment platelet reactivity; increased risk for adverse cardiac and cerebrovascular events.', strength: 'Strong', category: 'alternative' },
  [PM]: { recommendation: 'Avoid clopidogrel if possible. Prasugrel or ticagrelor at standard dose is the guideline alternative if there is no contraindication.', implication: 'Significantly reduced clopidogrel active metabolite formation; increased on-treatment platelet reactivity; increased risk for adverse cardiac and cerebrovascular events.', strength: 'Strong', category: 'alternative' },
});

const PPI_DIV = 'The daily dose may be given in divided doses. Monitor for efficacy.';
const PPI_LOW = 'Decreased PPI plasma concentrations compared with normal metabolizers; increased risk of therapeutic failure.';
const PPI_HIGH = 'Increased PPI plasma concentration compared with normal metabolizers; increased chance of efficacy and potentially toxicity.';
const PPI_RULES = withLIM({
  [UM]: { recommendation: `Increase the starting daily dose by 100%. ${PPI_DIV}`, implication: PPI_LOW, strength: 'Optional', category: 'adjust' },
  [RM]: { recommendation: `Consider increasing the dose by 50-100% for treatment of H. pylori infection and erosive esophagitis. ${PPI_DIV}`, implication: PPI_LOW, strength: 'Moderate', category: 'adjust' },
  [NM]: { recommendation: `Initiate the standard starting daily dose. Consider increasing the dose by 50-100% for treatment of H. pylori infection and erosive esophagitis. ${PPI_DIV}`, implication: 'Normal PPI metabolism; may be at increased risk of therapeutic failure compared with intermediate and poor metabolizers.', strength: 'Moderate', category: 'standard' },
  [IM]: { recommendation: 'Initiate the standard starting daily dose. For chronic therapy (more than 12 weeks) with efficacy achieved, consider a 50% reduction in daily dose and monitor for continued efficacy.', implication: PPI_HIGH, strength: 'Optional', category: 'standard' },
  [PM]: { recommendation: 'Initiate the standard starting daily dose. For chronic therapy (more than 12 weeks) with efficacy achieved, consider a 50% reduction in daily dose and monitor for continued efficacy.', implication: PPI_HIGH, strength: 'Moderate', category: 'standard' },
});

const SSRI_LOW = 'Increased metabolism to less active compounds compared with normal metabolizers; lower plasma concentrations decrease the probability of clinical benefit.';
const SSRI_ALT = 'Consider a clinically appropriate alternative antidepressant not predominantly metabolized by CYP2C19.';
const SSRI_RULES = withLIM({
  [UM]: { recommendation: `${SSRI_ALT} If the drug is clinically warranted and efficacy is not adequate at standard maintenance dosing, consider titrating to a higher maintenance dose.`, implication: SSRI_LOW, strength: SEE, category: 'alternative' },
  [RM]: { recommendation: 'Initiate therapy with the recommended starting dose. If response to the recommended maintenance dose is inadequate, consider titrating to a higher maintenance dose or switching to a clinically appropriate alternative antidepressant not predominantly metabolized by CYP2C19.', implication: SSRI_LOW, strength: 'Optional', category: 'standard' },
  [NM]: { recommendation: 'Initiate therapy with the recommended starting dose.', implication: 'Normal metabolism.', strength: SEE, category: 'standard' },
  [IM]: { recommendation: 'Initiate therapy with the recommended starting dose. Consider a slower titration schedule and a lower maintenance dose.', implication: 'Reduced metabolism compared with normal metabolizers; higher plasma concentrations may increase the probability of side effects.', strength: SEE, category: 'adjust' },
  [PM]: { recommendation: `${SSRI_ALT} If clinically appropriate, consider a lower starting dose, a slower titration schedule and a 50% reduction of the standard maintenance dose.`, implication: 'Greatly reduced metabolism; higher plasma concentrations increase the probability of side effects.', strength: SEE, category: 'alternative' },
});

const VORI_ALT = 'Choose an alternative agent that is not dependent on CYP2C19 metabolism as primary therapy instead of voriconazole, such as liposomal amphotericin B or posaconazole (see the guideline for the full list).';
const VORI_RULES = withLIM({
  [UM]: { recommendation: VORI_ALT, implication: 'The probability of attaining therapeutic voriconazole concentrations is small with standard dosing.', strength: 'Moderate', category: 'alternative' },
  [RM]: { recommendation: VORI_ALT, implication: 'The probability of attaining therapeutic voriconazole concentrations is modest with standard dosing.', strength: SEE, category: 'alternative' },
  [NM]: { recommendation: 'Initiate therapy with the recommended standard-of-care dosing.', implication: 'Normal voriconazole metabolism.', strength: SEE, category: 'standard' },
  [IM]: { recommendation: 'Initiate therapy with the recommended standard-of-care dosing.', implication: 'Higher dose-adjusted trough concentrations of voriconazole compared with normal metabolizers.', strength: 'Moderate', category: 'standard' },
  [PM]: { recommendation: `${VORI_ALT} If voriconazole is judged the most appropriate agent on clinical advice, the guideline says it should preferably be given at a lower than standard dose with careful therapeutic drug monitoring.`, implication: 'Higher dose-adjusted trough concentrations of voriconazole compared with normal metabolizers; may increase the probability of adverse events.', strength: SEE, category: 'alternative' },
});

const BASE_LIMITS = [
  'Educational prototype. It does not prescribe, change or stop any medication.',
  'Based on CYP2C19 only. Other genes, drug interactions and clinical factors also affect drug response.',
];
const DRUGS = {
  clopidogrel: { name: 'Clopidogrel', detail: 'Antiplatelet (post-ACS / PCI)', evidence: EVIDENCE_CLOPIDOGREL, ruleVersion: 'cpic-clopidogrel-2022-v1', rules: CLOPIDOGREL_RULES,
    context: 'Cardiovascular use (ACS/PCI)', flow: ['Prodrug', 'Active metabolite'], limits: ['Applies to cardiovascular use of clopidogrel (ACS/PCI). Discuss results with a clinician.'] },
  omeprazole: { name: 'Omeprazole', detail: 'Proton pump inhibitor', evidence: EVIDENCE_PPI, ruleVersion: 'cpic-ppi-2021-v1', rules: PPI_RULES,
    context: 'Acid-related conditions', flow: ['Active drug', 'Inactive metabolite'], limits: ['Dose suggestions come from the CPIC PPI guideline and need clinical judgement (indication, treatment length, other medicines).'] },
  pantoprazole: { name: 'Pantoprazole', detail: 'Proton pump inhibitor', evidence: EVIDENCE_PPI, ruleVersion: 'cpic-ppi-2021-v1', rules: PPI_RULES,
    context: 'Acid-related conditions', flow: ['Active drug', 'Inactive metabolite'], limits: ['Dose suggestions come from the CPIC PPI guideline and need clinical judgement (indication, treatment length, other medicines).'] },
  escitalopram: { name: 'Escitalopram', detail: 'SSRI antidepressant', evidence: EVIDENCE_SSRI, ruleVersion: 'cpic-ssri-2023-v1', rules: SSRI_RULES,
    context: 'Depression and anxiety disorders', flow: ['Active drug', 'Less active metabolites'], limits: ['Age, liver function, other medicines and the FDA label also affect dosing. Check them with a clinician.'] },
  citalopram: { name: 'Citalopram', detail: 'SSRI antidepressant', evidence: EVIDENCE_SSRI, ruleVersion: 'cpic-ssri-2023-v1', rules: SSRI_RULES,
    context: 'Depression and anxiety disorders', flow: ['Active drug', 'Less active metabolites'],
    extra: { [PM]: ' Citalopram labelling also sets a maximum of 20 mg/day in CYP2C19 poor metabolizers (QT prolongation risk).' },
    limits: ['Age, liver function, other medicines and the FDA label also affect dosing. Check them with a clinician.'] },
  voriconazole: { name: 'Voriconazole', detail: 'Triazole antifungal', evidence: EVIDENCE_VORI, ruleVersion: 'cpic-voriconazole-2016-v1', rules: VORI_RULES,
    context: 'Adult patients (invasive fungal infection)', flow: ['Active drug', 'Metabolites'], limits: ['These are the guideline\'s adult recommendations. Children are handled separately by CPIC and are not covered here.'] },
};
const UNSUPPORTED_REASON = {
  sertraline: 'CPIC\'s sertraline recommendation also uses CYP2B6, which this app does not model yet.',
  amitriptyline: 'CPIC\'s tricyclic recommendation also uses CYP2D6, which this app does not model yet.',
};

const PHENOTYPES = [
  { name: PM, short: 'PM', blurb: 'Little or no enzyme activity' },
  { name: IM, short: 'IM', blurb: 'Reduced enzyme activity' },
  { name: LIM, short: 'LIM', blurb: 'Likely reduced enzyme activity' },
  { name: NM, short: 'NM', blurb: 'Fully functional enzyme activity' },
  { name: RM, short: 'RM', blurb: 'Increased enzyme activity' },
  { name: UM, short: 'UM', blurb: 'Markedly increased enzyme activity' },
];
const GENOTYPES = ['*1/*1','*1/*17','*17/*17','*1/*2','*1/*3','*2/*17','*3/*17','*2/*2','*2/*3','*3/*3']
  .map((d) => ({ diplotype: d, phenotype: phenotypeForDiplotype(d) }));

const MEDICATIONS = ['clopidogrel','omeprazole','pantoprazole','escitalopram','citalopram','sertraline','voriconazole','amitriptyline'].map((k) => {
  if (DRUGS[k]) return { name: DRUGS[k].name, detail: DRUGS[k].detail, enabled: true };
  const n = k[0].toUpperCase() + k.slice(1);
  return { name: n, detail: k === 'sertraline' ? 'SSRI antidepressant' : 'Tricyclic antidepressant', enabled: false, reason: UNSUPPORTED_REASON[k] };
});
const SUPPORTED_DRUGS = Object.values(DRUGS).map((d) => d.name);


// Additional educational genotype-to-phenotype modules.
// These modules intentionally do NOT issue drug-specific prescribing recommendations.
// Allele-function mappings and phenotype translations are based on CPIC tables cited below.
const EXTRA_GENES = {
  CYP2D6: {
    alleleActivity: { '*1':1, '*2':1, '*3':0, '*4':0, '*5':0, '*6':0, '*9':0.5, '*10':0.25, '*17':0.5, '*29':0.5, '*41':0.5 },
    evidence: { source:'CPIC', guideline:'CPIC serotonin reuptake inhibitor antidepressants guideline', version:'2023', url:'https://pmc.ncbi.nlm.nih.gov/articles/PMC10564324', citation:'Bousman CA et al. Clin Pharmacol Ther. 2023;114(1):51-68.' },
    note:'CYP2D6 activity score translation: poor metabolizer = 0; intermediate = >0 and <1.25; normal = 1.25–2.25; ultrarapid = >2.25. Copy-number and structural-variant results require validated laboratory characterization.'
  },
  CYP2C9: {
    alleleActivity: { '*1':1, '*2':0.5, '*3':0 },
    evidence: { source:'CPIC', guideline:'CPIC CYP2C9 and NSAID guideline', version:'2020', url:'https://doi.org/10.1002/cpt.1830', citation:'Theken KN et al. Clin Pharmacol Ther. 2020.' },
    note:'CYP2C9 activity score translation in the cited guideline: poor metabolizer = 0 or 0.5; intermediate = 1 or 1.5; normal = 2.'
  }
};
function extraGenePhenotype(gene, diplotype) {
  const def = EXTRA_GENES[gene];
  if (!def || typeof diplotype !== 'string') return null;
  const raw = diplotype.replace(/\s/g, '');
  const parts = raw.split('/');
  if (parts.length !== 2) return null;
  if (gene === 'CYP2D6' && parts.some(x => /xN$/i.test(x))) return { status:'indeterminate', message:'Unknown CYP2D6 copy number cannot be translated to a phenotype.' };
  let score = 0;
  for (const part of parts) {
    const m = part.match(/^(\*\d+)(?:x(\d+))?$/i);
    if (!m) return null;
    const allele = m[1], copies = m[2] ? Number(m[2]) : 1;
    if (!(allele in def.alleleActivity) || !Number.isInteger(copies) || copies < 1 || copies > (gene === 'CYP2D6' ? 6 : 1)) return null;
    score += def.alleleActivity[allele] * copies;
  }
  let phenotype;
  if (gene === 'CYP2D6') {
    if (score === 0) phenotype = 'Poor Metabolizer';
    else if (score < 1.25) phenotype = 'Intermediate Metabolizer';
    else if (score <= 2.25) phenotype = 'Normal Metabolizer';
    else phenotype = 'Ultrarapid Metabolizer';
  } else {
    if (score <= 0.5) phenotype = 'Poor Metabolizer';
    else if (score <= 1.5) phenotype = 'Intermediate Metabolizer';
    else if (score === 2) phenotype = 'Normal Metabolizer';
    else return { status:'indeterminate', message:'This CYP2C9 activity score is outside the supported phenotype translation.' };
  }
  return { diplotype:raw, phenotype, activityScore:score };
}
function assessGene(gene, diplotype, drug) {
  const result = extraGenePhenotype(gene, diplotype);
  if (!result) return { status:'unsupported_genotype', message:`${gene} diplotype is incomplete or not in this prototype's limited validated allele set.` };
  if (result.status === 'indeterminate') return { status:'indeterminate', message:result.message };
  const evidence = EXTRA_GENES[gene].evidence;
  return {
    status:'ok', gene, diplotype:result.diplotype, phenotype:result.phenotype,
    activityScore:result.activityScore, drug:String(drug || 'Not evaluated'),
    recommendation:'No drug-specific recommendation is provided for this gene in this prototype. This result is a genotype-to-phenotype educational interpretation only.',
    strength:'Not assessed', category:'informational', context:'Genotype-to-phenotype interpretation only', flow:['Drug not evaluated','No drug-specific rule loaded'],
    implication:EXTRA_GENES[gene].note, evidence,
    ruleVersion:`${gene.toLowerCase()}-phenotype-reference-v1`,
    limitations:[
      'Educational prototype only; not a diagnosis or prescribing recommendation.',
      'Only the explicitly listed allele set is supported; unlisted alleles return unsupported results.',
      'A targeted genetic test may not detect all variants or structural changes.',
      ...(gene === 'CYP2D6' ? ['CYP2D6 hybrid alleles, complex rearrangements, phasing, and uncertain copy-number configurations are not fully modeled. Do not infer a normal result when these data are unavailable.'] : []),
      'Drug response also depends on other genes, co-medications, organ function, ancestry, and clinical context.'
    ]
  };
}

function assess(diplotype, drug, gene = 'CYP2C19') {
  if (gene === 'CYP2D6' || gene === 'CYP2C9') return assessGene(gene, diplotype, drug);
  if (!diplotype || !drug) return { status: 'missing_data', message: 'Genotype and medication are both required.' };
  const phenotype = phenotypeForDiplotype(diplotype);
  if (!phenotype) {
    return { status: 'unsupported_genotype', message: `Diplotype "${diplotype}" is not supported. Supported alleles: ${SUPPORTED_ALLELES.join(', ')}.` };
  }
  const key = String(drug).toLowerCase();
  const d = DRUGS[key];
  if (!d) {
    const why = UNSUPPORTED_REASON[key] ? ` ${UNSUPPORTED_REASON[key]}` : '';
    return { status: 'no_verified_rule', message: `No guideline-backed rule is loaded for ${drug}.${why} No recommendation is shown.` };
  }
  const rule = d.rules[phenotype];
  return {
    status: 'ok', gene: 'CYP2C19', diplotype: diplotype.replace(/\s/g, ''), phenotype,
    drug: d.name, recommendation: rule.recommendation + ((d.extra && d.extra[phenotype]) || ''),
    strength: rule.strength, implication: rule.implication, category: rule.category,
    context: d.context, flow: d.flow, evidence: d.evidence, ruleVersion: d.ruleVersion,
    limitations: [...BASE_LIMITS, ...d.limits],
  };
}

module.exports = { assess, EXTRA_GENES, extraGenePhenotype, phenotypeForDiplotype, parseDiplotype, SUPPORTED_ALLELES, SUPPORTED_DRUGS, ALLELE_FUNCTION, PHENOTYPES, GENOTYPES, MEDICATIONS, DRUGS };
